/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the area routes for the areas.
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
 * This function is used to define the AreaStatus type.
*/
type AreaStatus = 'Active' | 'Inactive';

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
const parseStatus = (value: unknown, fallback: AreaStatus = 'Active'): AreaStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the mapArea type.
*/
const mapArea = (row: RowDataPacket) => ({
  areaId: Number(row.area_id),
  areaCode: row.area_code,
  areaName: row.area_name,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  state: row.state,
  district: row.district,
  taluk: row.taluk,
  city: row.city,
  pincode: row.pincode,
  description: row.description,
  assignedAgentId: row.assigned_agent_id ? Number(row.assigned_agent_id) : null,
  assignedAgentName: row.assigned_agent_name
    ? String(row.assigned_agent_name)
    : row.assigned_agent_first || row.assigned_agent_last
      ? `${row.assigned_agent_first ?? ''} ${row.assigned_agent_last ?? ''}`.trim()
      : null,
  routeId: row.route_id ? Number(row.route_id) : null,
  routeName: row.route_name ?? null,
  routeCode: row.route_code ?? null,
  status: row.status as AreaStatus,
  memberCount: Number(row.member_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

router.use(requireAuthentication);

router.get(
  '/route-options',
  asyncHandler(async (request, response) => {
    const branchId = numOrNull(request.query.branchId);
    const filters = [`r.status = 'Active'`];
    const params: number[] = [];

    if (branchId) {
      filters.push('(r.branch_id IS NULL OR r.branch_id = ?)');
      params.push(branchId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT route_id, route_code, route_name, branch_id
       FROM tblRoute r
       WHERE ${filters.join(' AND ')}
       ORDER BY r.route_name ASC`
    );

    const data = rows.map((row) => ({
      routeId: Number(row.route_id),
      routeCode: row.route_code,
      routeName: row.route_name,
      branchId: row.branch_id ? Number(row.branch_id) : null,
    }));

    if (data.length === 0) {
      sendNoData(response, { data }, 'No routes found');
      return;
    }

    sendSuccess(response, { data });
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
        `(a.area_code LIKE ? OR a.area_name LIKE ? OR a.district LIKE ? OR a.city LIKE ? OR a.pincode LIKE ? OR b.branchName LIKE ? OR b.branchCode LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like);
    }

    if (statusFilter === 'Active' || statusFilter === 'Inactive') {
      filters.push('a.status = ?');
      params.push(statusFilter);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblArea a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         u.FullName AS assigned_agent_name,
         u.firstName AS assigned_agent_first,
         u.lastName AS assigned_agent_last,
         r.route_name,
         r.route_code,
         0 AS member_count
       FROM tblArea a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       LEFT JOIN tblUser u ON u.UserId = a.assigned_agent_id
       LEFT JOIN tblRoute r ON r.route_id = a.route_id
       WHERE ${where}
       ORDER BY a.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapArea),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No areas found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:areaId',
  asyncHandler(async (request, response) => {
    const areaId = Number(request.params.areaId);
    if (!Number.isInteger(areaId) || areaId < 1) {
      throw AppError.invalid('Invalid areaId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         u.FullName AS assigned_agent_name,
         u.firstName AS assigned_agent_first,
         u.lastName AS assigned_agent_last,
         r.route_name,
         r.route_code,
         0 AS member_count
       FROM tblArea a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       LEFT JOIN tblUser u ON u.UserId = a.assigned_agent_id
       LEFT JOIN tblRoute r ON r.route_id = a.route_id
       WHERE a.area_id = ?
       LIMIT 1`,
      [areaId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Area not found.');
    }

    sendSuccess(response, mapArea(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const areaCode = emptyToNull(body.areaCode) ?? (await allocateUniqueCode('orgArea'));
    const areaName = emptyToNull(body.areaName);
    const branchId = numOrNull(body.branchId);
    const state = emptyToNull(body.state);
    const district = emptyToNull(body.district);

    if (!areaName || !branchId || !state || !district) {
      throw AppError.validation('Area name, branch, state, and district are required.');
    }

    if (areaCode.length > 30) {
      throw AppError.validation('Area code must be 30 characters or less.');
    }
    if (areaName.length > 100) {
      throw AppError.validation('Area name must be 100 characters or less.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.validation('Selected branch was not found.');
    }

    const routeId = numOrNull(body.routeId);
    if (routeId) {
      const [routeRows] = await pool.query<RowDataPacket[]>(
        `SELECT route_id FROM tblRoute WHERE route_id = ? LIMIT 1`,
        [routeId]
      );
      if (!routeRows[0]) {
        throw AppError.validation('Selected collection route was not found.');
      }
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblArea (
           area_code, area_name, branch_id, state, district, taluk, city, pincode,
           description, assigned_agent_id, route_id, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          areaCode,
          areaName,
          branchId,
          state,
          district,
          emptyToNull(body.taluk),
          emptyToNull(body.city),
          emptyToNull(body.pincode),
          emptyToNull(body.description),
          numOrNull(body.assignedAgentId),
          routeId,
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );

      sendSuccess(response, { areaId: Number(result.insertId) }, 'Area created successfully');
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Area code already exists.');
      }
      throw error;
    }
  })
);

router.put(
  '/:areaId',
  asyncHandler(async (request, response) => {
    const areaId = Number(request.params.areaId);
    if (!Number.isInteger(areaId) || areaId < 1) {
      throw AppError.invalid('Invalid areaId.');
    }

    const body = request.body ?? {};
    const areaCode = emptyToNull(body.areaCode);
    const areaName = emptyToNull(body.areaName);
    const branchId = numOrNull(body.branchId);
    const state = emptyToNull(body.state);
    const district = emptyToNull(body.district);

    if (!areaCode || !areaName || !branchId || !state || !district) {
      throw AppError.validation('Area code, name, branch, state, and district are required.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.validation('Selected branch was not found.');
    }

    const routeId = numOrNull(body.routeId);
    if (routeId) {
      const [routeRows] = await pool.query<RowDataPacket[]>(
        `SELECT route_id FROM tblRoute WHERE route_id = ? LIMIT 1`,
        [routeId]
      );
      if (!routeRows[0]) {
        throw AppError.validation('Selected collection route was not found.');
      }
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblArea
         SET area_code = ?, area_name = ?, branch_id = ?, state = ?, district = ?,
             taluk = ?, city = ?, pincode = ?, description = ?,
             assigned_agent_id = ?, route_id = ?, status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE area_id = ?`,
        [
          areaCode,
          areaName,
          branchId,
          state,
          district,
          emptyToNull(body.taluk),
          emptyToNull(body.city),
          emptyToNull(body.pincode),
          emptyToNull(body.description),
          numOrNull(body.assignedAgentId),
          routeId,
          parseStatus(body.status, 'Active'),
          areaId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Area not found.');
      }

      sendSuccess(response, { areaId }, 'Area updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Area code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:areaId/deactivate',
  asyncHandler(async (request, response) => {
    const areaId = Number(request.params.areaId);
    if (!Number.isInteger(areaId) || areaId < 1) {
      throw AppError.invalid('Invalid areaId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblArea
       SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP
       WHERE area_id = ?`,
      [areaId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Area not found.');
    }

    sendSuccess(response, { areaId, status: 'Inactive' }, 'Area deactivated');
  })
);

router.delete(
  '/:areaId',
  asyncHandler(async (request, response) => {
    const areaId = Number(request.params.areaId);
    if (!Number.isInteger(areaId) || areaId < 1) {
      throw AppError.invalid('Invalid areaId.');
    }

    const [result] = await pool.query<ResultSetHeader>(`DELETE FROM tblArea WHERE area_id = ?`, [
      areaId,
    ]);

    if (result.affectedRows === 0) {
      throw AppError.notFound('Area not found.');
    }

    sendSuccess(response, { areaId }, 'Area deleted successfully');
  })
);

export default router;
