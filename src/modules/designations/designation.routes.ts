/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the designation routes for the designations.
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
 * This function is used to define the DesignationStatus type.
*/
type DesignationStatus = 'Active' | 'Inactive';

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
const parseStatus = (value: unknown, fallback: DesignationStatus = 'Active'): DesignationStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the mapDesignation type.
*/
const mapDesignation = (row: RowDataPacket) => ({
  designationId: Number(row.designation_id),
  designationCode: row.designation_code,
  designationName: row.designation_name,
  shortName: row.short_name,
  departmentId: Number(row.department_id),
  departmentName: row.department_name ?? null,
  departmentCode: row.department_code ?? null,
  reportingDesignationId: row.reporting_designation_id
    ? Number(row.reporting_designation_id)
    : null,
  reportingDesignationName: row.reporting_designation_name ?? null,
  reportingDesignationCode: row.reporting_designation_code ?? null,
  jobLevel: row.job_level,
  description: row.description,
  status: row.status as DesignationStatus,
  employeeCount: Number(row.employee_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

router.use(requireAuthentication);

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
        `(dg.designation_code LIKE ? OR dg.designation_name LIKE ? OR dg.short_name LIKE ? OR dg.job_level LIKE ? OR dp.department_name LIKE ? OR dp.department_code LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like);
    }

    if (statusFilter === 'Active' || statusFilter === 'Inactive') {
      filters.push('dg.status = ?');
      params.push(statusFilter);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblDesignation dg
       LEFT JOIN tblDepartment dp ON dp.department_id = dg.department_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         dg.*,
         dp.department_name,
         dp.department_code,
         rd.designation_name AS reporting_designation_name,
         rd.designation_code AS reporting_designation_code,
         (
           SELECT COUNT(*)
           FROM tblUserOfficialDetails o
           WHERE o.designation = dg.designation_name
         ) AS employee_count
       FROM tblDesignation dg
       LEFT JOIN tblDepartment dp ON dp.department_id = dg.department_id
       LEFT JOIN tblDesignation rd ON rd.designation_id = dg.reporting_designation_id
       WHERE ${where}
       ORDER BY dg.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapDesignation),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No designations found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:designationId',
  asyncHandler(async (request, response) => {
    const designationId = Number(request.params.designationId);
    if (!Number.isInteger(designationId) || designationId < 1) {
      throw AppError.invalid('Invalid designationId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         dg.*,
         dp.department_name,
         dp.department_code,
         rd.designation_name AS reporting_designation_name,
         rd.designation_code AS reporting_designation_code,
         (
           SELECT COUNT(*)
           FROM tblUserOfficialDetails o
           WHERE o.designation = dg.designation_name
         ) AS employee_count
       FROM tblDesignation dg
       LEFT JOIN tblDepartment dp ON dp.department_id = dg.department_id
       LEFT JOIN tblDesignation rd ON rd.designation_id = dg.reporting_designation_id
       WHERE dg.designation_id = ?
       LIMIT 1`,
      [designationId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Designation not found.');
    }

    sendSuccess(response, mapDesignation(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const designationCode = emptyToNull(body.designationCode) ?? (await allocateUniqueCode('designation'));
    const designationName = emptyToNull(body.designationName);
    const departmentId = numOrNull(body.departmentId);

    if (!designationName || !departmentId) {
      throw AppError.validation('Designation name and department are required.');
    }

    if (designationCode.length > 30) {
      throw AppError.validation('Designation code must be 30 characters or less.');
    }
    if (designationName.length > 100) {
      throw AppError.validation('Designation name must be 100 characters or less.');
    }

    const [departmentRows] = await pool.query<RowDataPacket[]>(
      `SELECT department_id FROM tblDepartment WHERE department_id = ? LIMIT 1`,
      [departmentId]
    );
    if (!departmentRows[0]) {
      throw AppError.validation('Selected department was not found.');
    }

    const reportingDesignationId = numOrNull(body.reportingDesignationId);
    if (reportingDesignationId) {
      const [reportingRows] = await pool.query<RowDataPacket[]>(
        `SELECT designation_id FROM tblDesignation WHERE designation_id = ? LIMIT 1`,
        [reportingDesignationId]
      );
      if (!reportingRows[0]) {
        throw AppError.validation('Selected reporting designation was not found.');
      }
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblDesignation (
           designation_code, designation_name, short_name, department_id,
           reporting_designation_id, job_level, description, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          designationCode,
          designationName,
          emptyToNull(body.shortName),
          departmentId,
          reportingDesignationId,
          emptyToNull(body.jobLevel),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );

      sendSuccess(
        response,
        { designationId: Number(result.insertId) },
        'Designation created successfully'
      );
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Designation code already exists.');
      }
      throw error;
    }
  })
);

router.put(
  '/:designationId',
  asyncHandler(async (request, response) => {
    const designationId = Number(request.params.designationId);
    if (!Number.isInteger(designationId) || designationId < 1) {
      throw AppError.invalid('Invalid designationId.');
    }

    const body = request.body ?? {};
    const designationCode = emptyToNull(body.designationCode);
    const designationName = emptyToNull(body.designationName);
    const departmentId = numOrNull(body.departmentId);

    if (!designationCode || !designationName || !departmentId) {
      throw AppError.validation('Designation code, name, and department are required.');
    }

    const [departmentRows] = await pool.query<RowDataPacket[]>(
      `SELECT department_id FROM tblDepartment WHERE department_id = ? LIMIT 1`,
      [departmentId]
    );
    if (!departmentRows[0]) {
      throw AppError.validation('Selected department was not found.');
    }

    const reportingDesignationId = numOrNull(body.reportingDesignationId);
    if (reportingDesignationId === designationId) {
      throw AppError.validation('A designation cannot report to itself.');
    }
    if (reportingDesignationId) {
      const [reportingRows] = await pool.query<RowDataPacket[]>(
        `SELECT designation_id FROM tblDesignation WHERE designation_id = ? LIMIT 1`,
        [reportingDesignationId]
      );
      if (!reportingRows[0]) {
        throw AppError.validation('Selected reporting designation was not found.');
      }
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblDesignation
         SET designation_code = ?, designation_name = ?, short_name = ?, department_id = ?,
             reporting_designation_id = ?, job_level = ?, description = ?, status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE designation_id = ?`,
        [
          designationCode,
          designationName,
          emptyToNull(body.shortName),
          departmentId,
          reportingDesignationId,
          emptyToNull(body.jobLevel),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          designationId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Designation not found.');
      }

      sendSuccess(response, { designationId }, 'Designation updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Designation code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:designationId/deactivate',
  asyncHandler(async (request, response) => {
    const designationId = Number(request.params.designationId);
    if (!Number.isInteger(designationId) || designationId < 1) {
      throw AppError.invalid('Invalid designationId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblDesignation
       SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP
       WHERE designation_id = ?`,
      [designationId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Designation not found.');
    }

    sendSuccess(response, { designationId, status: 'Inactive' }, 'Designation deactivated');
  })
);

router.delete(
  '/:designationId',
  asyncHandler(async (request, response) => {
    const designationId = Number(request.params.designationId);
    if (!Number.isInteger(designationId) || designationId < 1) {
      throw AppError.invalid('Invalid designationId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `DELETE FROM tblDesignation WHERE designation_id = ?`,
      [designationId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Designation not found.');
    }

    sendSuccess(response, { designationId }, 'Designation deleted successfully');
  })
);

export default router;
