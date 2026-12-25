/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the department routes for the departments.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();

/*
 * This function is used to define the DepartmentStatus type.
*/
type DepartmentStatus = 'Active' | 'Inactive';

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the numOrNull type.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback: DepartmentStatus = 'Active'): DepartmentStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the mapDepartment type.
*/
const mapDepartment = (row: RowDataPacket) => ({
  departmentId: Number(row.department_id),
  departmentCode: row.department_code,
  departmentName: row.department_name,
  shortName: row.short_name,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  departmentHeadId: row.department_head_id ? Number(row.department_head_id) : null,
  departmentHeadName: row.department_head_name
    ? String(row.department_head_name)
    : row.department_head_first || row.department_head_last
      ? `${row.department_head_first ?? ''} ${row.department_head_last ?? ''}`.trim()
      : null,
  description: row.description,
  status: row.status as DepartmentStatus,
  employeeCount: Number(row.employee_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

/*
 * This function is used to define the assertNameAvailable type.
*/
async function assertNameAvailable(name: string, branchId: number, excludeId?: number) {
  const params: Array<string | number> = [name, branchId];
  let sql = `SELECT department_id FROM tblDepartment WHERE LOWER(department_name) = LOWER(?) AND branch_id = ?`;
  if (excludeId) {
    sql += ` AND department_id <> ?`;
    params.push(excludeId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT 1`, params);
  if (rows[0]) {
    throw AppError.exists('A department with this name already exists in the selected branch.');
  }
}

router.use(requireAuthentication);

router.get(
  '/next-code',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT department_code FROM tblDepartment WHERE department_code REGEXP '^DEP-[0-9]+$'`
    );
    const highest = rows.reduce(
      (max, row) => Math.max(max, Number(String(row.department_code).slice(4)) || 0),
      0
    );
    sendSuccess(response, { code: `DEP-${String(highest + 1).padStart(3, '0')}` });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const statusFilter =
      typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(d.department_code LIKE ? OR d.department_name LIKE ? OR d.short_name LIKE ? OR b.branchName LIKE ? OR b.branchCode LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    if (statusFilter === 'Active' || statusFilter === 'Inactive') {
      filters.push('d.status = ?');
      params.push(statusFilter);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblDepartment d
       LEFT JOIN tblBranch b ON b.branchID = d.branch_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         d.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         u.FullName AS department_head_name,
         u.firstName AS department_head_first,
         u.lastName AS department_head_last,
         (
           SELECT COUNT(*)
           FROM tblUserOfficialDetails o
           WHERE o.department = d.department_name
         ) AS employee_count
       FROM tblDepartment d
       LEFT JOIN tblBranch b ON b.branchID = d.branch_id
       LEFT JOIN tblUser u ON u.UserId = d.department_head_id
       WHERE ${where}
       ORDER BY d.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapDepartment),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No departments found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:departmentId',
  asyncHandler(async (request, response) => {
    const departmentId = Number(request.params.departmentId);
    if (!Number.isInteger(departmentId) || departmentId < 1) {
      throw AppError.invalid('Invalid departmentId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         d.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         u.FullName AS department_head_name,
         u.firstName AS department_head_first,
         u.lastName AS department_head_last,
         (
           SELECT COUNT(*)
           FROM tblUserOfficialDetails o
           WHERE o.department = d.department_name
         ) AS employee_count
       FROM tblDepartment d
       LEFT JOIN tblBranch b ON b.branchID = d.branch_id
       LEFT JOIN tblUser u ON u.UserId = d.department_head_id
       WHERE d.department_id = ?
       LIMIT 1`,
      [departmentId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Department not found.');
    }

    sendSuccess(response, mapDepartment(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const departmentCode = emptyToNull(body.departmentCode) ?? (await allocateUniqueCode('department'));
    const departmentName = emptyToNull(body.departmentName);
    const branchId = numOrNull(body.branchId);

    if (!departmentName || !branchId) {
      throw AppError.validation('Department name and branch are required.');
    }

    if (departmentCode.length > 30) {
      throw AppError.validation('Department code must be 30 characters or less.');
    }
    if (departmentName.length > 100) {
      throw AppError.validation('Department name must be 100 characters or less.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.validation('Selected branch was not found.');
    }

    await assertNameAvailable(departmentName, branchId);
    const departmentHeadId = numOrNull(body.departmentHeadId);
    const status = parseStatus(body.status, 'Active');

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblDepartment (
           department_code, department_name, short_name, branch_id,
           department_head_id, description, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          departmentCode,
          departmentName,
          emptyToNull(body.shortName),
          branchId,
          departmentHeadId,
          emptyToNull(body.description),
          status,
          request.user?.userId ?? null,
        ]
      );

      sendSuccess(
        response,
        { departmentId: Number(result.insertId) },
        'Department created successfully'
      );
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Department code already exists.');
      }
      throw error;
    }
  })
);

router.put(
  '/:departmentId',
  asyncHandler(async (request, response) => {
    const departmentId = Number(request.params.departmentId);
    if (!Number.isInteger(departmentId) || departmentId < 1) {
      throw AppError.invalid('Invalid departmentId.');
    }

    const body = request.body ?? {};
    const departmentCode = emptyToNull(body.departmentCode);
    const departmentName = emptyToNull(body.departmentName);
    const branchId = numOrNull(body.branchId);

    if (!departmentCode || !departmentName || !branchId) {
      throw AppError.validation('Department code, name, and branch are required.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.validation('Selected branch was not found.');
    }
    if (departmentCode.length > 30 || departmentName.length > 100) {
      throw AppError.validation('Department code (30) or name (100) is too long.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT department_name FROM tblDepartment WHERE department_id = ? LIMIT 1`,
      [departmentId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Department not found.');
    }
    await assertNameAvailable(departmentName, branchId, departmentId);
    const previousName = String(existingRows[0].department_name);

    try {
      if (previousName !== departmentName) {
        await pool.query(
          `UPDATE tblUserOfficialDetails SET department = ? WHERE department = ?`,
          [departmentName, previousName]
        );
      }
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblDepartment
         SET department_code = ?, department_name = ?, short_name = ?, branch_id = ?,
             department_head_id = ?, description = ?, status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE department_id = ?`,
        [
          departmentCode,
          departmentName,
          emptyToNull(body.shortName),
          branchId,
          numOrNull(body.departmentHeadId),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          departmentId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Department not found.');
      }

      sendSuccess(response, { departmentId }, 'Department updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Department code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:departmentId/deactivate',
  asyncHandler(async (request, response) => {
    const departmentId = Number(request.params.departmentId);
    if (!Number.isInteger(departmentId) || departmentId < 1) {
      throw AppError.invalid('Invalid departmentId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblDepartment
       SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP
       WHERE department_id = ?`,
      [departmentId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Department not found.');
    }

    sendSuccess(response, { departmentId, status: 'Inactive' }, 'Department deactivated');
  })
);

router.delete(
  '/:departmentId',
  asyncHandler(async (request, response) => {
    const departmentId = Number(request.params.departmentId);
    if (!Number.isInteger(departmentId) || departmentId < 1) {
      throw AppError.invalid('Invalid departmentId.');
    }

    const [usage] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblUserOfficialDetails o
       JOIN tblDepartment d ON d.department_name = o.department
       WHERE d.department_id = ?`,
      [departmentId]
    );
    if (Number(usage[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Employees are assigned to this department. Move them or deactivate the department instead.'
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `DELETE FROM tblDepartment WHERE department_id = ?`,
      [departmentId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Department not found.');
    }

    sendSuccess(response, { departmentId }, 'Department deleted successfully');
  })
);

export default router;
