/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the role routes for the roles.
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
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the displayName type.
*/
const displayName = (
  fullName: unknown,
  firstName: unknown,
  lastName: unknown
) =>
  String(fullName || '').trim() ||
  `${String(firstName || '').trim()} ${String(lastName || '').trim()}`.trim() ||
  '';

/*
 * This function is used to define the mapRole type.
*/
const mapRole = (row: RowDataPacket) => ({
  roleID: Number(row.roleID),
  roleCode: row.roleCode,
  roleName: row.roleName,
  description: row.description ?? '',
  isActive: Boolean(row.isActive),
  createdAt: row.createdAt ?? null,
  updatedAt: row.updatedAt ?? null,
  createdBy: row.createdBy ? Number(row.createdBy) : null,
  updatedBy: row.updatedBy ? Number(row.updatedBy) : null,
  createdByName: displayName(row.createdByName, row.createdByFirstName, row.createdByLastName) || null,
  updatedByName: displayName(row.updatedByName, row.updatedByFirstName, row.updatedByLastName) || null,
});

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(r.roleCode LIKE ? OR r.roleName LIKE ? OR r.description LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblRole r WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.*,
         cu.FullName AS createdByName,
         cu.firstName AS createdByFirstName,
         cu.lastName AS createdByLastName,
         uu.FullName AS updatedByName,
         uu.firstName AS updatedByFirstName,
         uu.lastName AS updatedByLastName
       FROM tblRole r
       LEFT JOIN tblUser cu ON cu.UserId = r.createdBy
       LEFT JOIN tblUser uu ON uu.UserId = r.updatedBy
       WHERE ${where}
       ORDER BY r.roleName ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRole),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No roles found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const roleCode = emptyToNull(body.roleCode) ?? (await allocateUniqueCode('role'));
    const roleName = emptyToNull(body.roleName);
    const description = emptyToNull(body.description);
    const isActive = body.isActive === false || body.isActive === 0 ? 0 : 1;
    const actorId = request.user?.userId ?? null;

    if (!roleName) {
      throw AppError.validation('Role name is required.');
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblRole (roleCode, roleName, level, description, isActive, createdBy, updatedBy)
         VALUES (?, ?, 1, ?, ?, ?, ?)`,
        [roleCode, roleName, description, isActive, actorId, actorId]
      );

      sendSuccess(response, { roleID: Number(result.insertId) }, 'Role created successfully');
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Role code already exists.');
      }
      throw error;
    }
  })
);

router.put(
  '/:roleID',
  asyncHandler(async (request, response) => {
    const roleID = Number(request.params.roleID);
    if (!Number.isInteger(roleID) || roleID < 1) throw AppError.invalid('Invalid roleID.');

    const body = request.body ?? {};
    const roleCode = emptyToNull(body.roleCode);
    const roleName = emptyToNull(body.roleName);
    const description = emptyToNull(body.description);
    const isActive = body.isActive === false || body.isActive === 0 ? 0 : 1;
    const actorId = request.user?.userId ?? null;

    if (!roleCode || !roleName) {
      throw AppError.validation('Role code and role name are required.');
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblRole
         SET roleCode = ?, roleName = ?, description = ?, isActive = ?,
             updatedBy = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE roleID = ?`,
        [roleCode, roleName, description, isActive, actorId, roleID]
      );
      if (result.affectedRows === 0) throw AppError.notFound('Role not found.');
      sendSuccess(response, { roleID }, 'Role updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Role code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:roleID/activate',
  asyncHandler(async (request, response) => {
    const roleID = Number(request.params.roleID);
    if (!Number.isInteger(roleID) || roleID < 1) throw AppError.invalid('Invalid roleID.');
    const actorId = request.user?.userId ?? null;
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblRole
       SET isActive = 1, updatedBy = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE roleID = ?`,
      [actorId, roleID]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Role not found.');
    sendSuccess(response, { roleID, isActive: true }, 'Role activated.');
  })
);

router.patch(
  '/:roleID/deactivate',
  asyncHandler(async (request, response) => {
    const roleID = Number(request.params.roleID);
    if (!Number.isInteger(roleID) || roleID < 1) throw AppError.invalid('Invalid roleID.');
    const actorId = request.user?.userId ?? null;
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblRole
       SET isActive = 0, updatedBy = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE roleID = ?`,
      [actorId, roleID]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Role not found.');
    sendSuccess(response, { roleID, isActive: false }, 'Role deactivated.');
  })
);

router.delete(
  '/:roleID',
  asyncHandler(async (request, response) => {
    const roleID = Number(request.params.roleID);
    if (!Number.isInteger(roleID) || roleID < 1) throw AppError.invalid('Invalid roleID.');

    const [usage] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS count FROM tblUserRoleAssignment WHERE role_id = ?`,
      [roleID]
    );
    if (Number(usage[0]?.count ?? 0) > 0) {
      throw AppError.validation('Role is assigned to users and cannot be deleted.');
    }

    await pool.query(`DELETE FROM tblRolePermission WHERE role_id = ?`, [roleID]);
    const [result] = await pool.query<ResultSetHeader>(`DELETE FROM tblRole WHERE roleID = ?`, [
      roleID,
    ]);
    if (result.affectedRows === 0) throw AppError.notFound('Role not found.');
    sendSuccess(response, { roleID }, 'Role deleted successfully');
  })
);

export default router;
