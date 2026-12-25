/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the route routes.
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
 * This function is used to define the RouteStatus type.
*/
type RouteStatus = 'Active' | 'Inactive';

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
  return Number.isFinite(n) ? n : null;
};

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback: RouteStatus = 'Active'): RouteStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the parseAreaIds type.
*/
const parseAreaIds = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  const ids: number[] = [];
  for (const item of value) {
    const id =
      typeof item === 'object' && item !== null
        ? intOrNull((item as { areaId?: unknown }).areaId ?? (item as { area_id?: unknown }).area_id)
        : intOrNull(item);
    if (id && id > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
};

/*
 * This function is used to define the mapRoute type.
*/
const mapRoute = (row: RowDataPacket, areas: Array<Record<string, unknown>> = []) => ({
  routeId: Number(row.route_id),
  routeCode: row.route_code,
  routeName: row.route_name,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  routeType: row.route_type,
  assignedAgentId: row.assigned_agent_id ? Number(row.assigned_agent_id) : null,
  assignedAgentName: row.assigned_agent_name
    ? String(row.assigned_agent_name)
    : row.assigned_agent_first || row.assigned_agent_last
      ? `${row.assigned_agent_first ?? ''} ${row.assigned_agent_last ?? ''}`.trim()
      : null,
  startLocation: row.start_location,
  endLocation: row.end_location,
  estimatedDistance:
    row.estimated_distance === null || row.estimated_distance === undefined
      ? null
      : Number(row.estimated_distance),
  estimatedDuration:
    row.estimated_duration === null || row.estimated_duration === undefined
      ? null
      : Number(row.estimated_duration),
  description: row.description,
  status: row.status as RouteStatus,
  totalAreas: Number(row.total_areas ?? areas.length ?? 0),
  areas,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

/*
 * This function is used to define the loadRouteAreas type.
*/
const loadRouteAreas = async (routeId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       ra.route_area_id,
       ra.route_id,
       ra.area_id,
       ra.sequence_order,
       a.area_code,
       a.area_name,
       a.district,
       a.city
     FROM tblRouteArea ra
     INNER JOIN tblArea a ON a.area_id = ra.area_id
     WHERE ra.route_id = ?
     ORDER BY ra.sequence_order ASC, ra.route_area_id ASC`,
    [routeId]
  );

  return rows.map((row) => ({
    routeAreaId: Number(row.route_area_id),
    routeId: Number(row.route_id),
    areaId: Number(row.area_id),
    sequenceOrder: Number(row.sequence_order),
    areaCode: row.area_code,
    areaName: row.area_name,
    district: row.district,
    city: row.city,
  }));
};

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
        `(r.route_code LIKE ? OR r.route_name LIKE ? OR r.route_type LIKE ? OR b.branchName LIKE ? OR b.branchCode LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    if (statusFilter === 'Active' || statusFilter === 'Inactive') {
      filters.push('r.status = ?');
      params.push(statusFilter);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblRoute r
       LEFT JOIN tblBranch b ON b.branchID = r.branch_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         u.FullName AS assigned_agent_name,
         u.firstName AS assigned_agent_first,
         u.lastName AS assigned_agent_last,
         (
           SELECT COUNT(*)
           FROM tblRouteArea ra
           WHERE ra.route_id = r.route_id
         ) AS total_areas
       FROM tblRoute r
       LEFT JOIN tblBranch b ON b.branchID = r.branch_id
       LEFT JOIN tblUser u ON u.UserId = r.assigned_agent_id
       WHERE ${where}
       ORDER BY r.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => mapRoute(row)),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No routes found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:routeId',
  asyncHandler(async (request, response) => {
    const routeId = Number(request.params.routeId);
    if (!Number.isInteger(routeId) || routeId < 1) {
      throw AppError.invalid('Invalid routeId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         u.FullName AS assigned_agent_name,
         u.firstName AS assigned_agent_first,
         u.lastName AS assigned_agent_last,
         (
           SELECT COUNT(*)
           FROM tblRouteArea ra
           WHERE ra.route_id = r.route_id
         ) AS total_areas
       FROM tblRoute r
       LEFT JOIN tblBranch b ON b.branchID = r.branch_id
       LEFT JOIN tblUser u ON u.UserId = r.assigned_agent_id
       WHERE r.route_id = ?
       LIMIT 1`,
      [routeId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Route not found.');
    }

    const areas = await loadRouteAreas(routeId);
    sendSuccess(response, mapRoute(rows[0], areas));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const routeCode = emptyToNull(body.routeCode) ?? (await allocateUniqueCode('orgRoute'));
    const routeName = emptyToNull(body.routeName);
    const branchId = intOrNull(body.branchId);
    const areaIds = parseAreaIds(body.areaIds ?? body.areas);

    if (!routeName || !branchId) {
      throw AppError.validation('Route name and branch are required.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.validation('Selected branch was not found.');
    }

    if (areaIds.length > 0) {
      const [areaRows] = await pool.query<RowDataPacket[]>(
        `SELECT area_id FROM tblArea WHERE area_id IN (${areaIds.map(() => '?').join(',')})`,
        areaIds
      );
      if (areaRows.length !== areaIds.length) {
        throw AppError.validation('One or more selected areas were not found.');
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblRoute (
           route_code, route_name, branch_id, route_type, assigned_agent_id,
           start_location, end_location, estimated_distance, estimated_duration,
           description, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          routeCode,
          routeName,
          branchId,
          emptyToNull(body.routeType),
          intOrNull(body.assignedAgentId),
          emptyToNull(body.startLocation),
          emptyToNull(body.endLocation),
          numOrNull(body.estimatedDistance),
          intOrNull(body.estimatedDuration),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );

      const routeId = Number(result.insertId);
      await connection.query(`UPDATE tblArea SET route_id = NULL WHERE route_id = ?`, [routeId]);
      await connection.query(`DELETE FROM tblRouteArea WHERE route_id = ?`, [routeId]);

      for (let index = 0; index < areaIds.length; index += 1) {
        const areaId = areaIds[index];
        await connection.query(
          `INSERT INTO tblRouteArea (route_id, area_id, sequence_order) VALUES (?, ?, ?)`,
          [routeId, areaId, index + 1]
        );
        await connection.query(`UPDATE tblArea SET route_id = ? WHERE area_id = ?`, [
          routeId,
          areaId,
        ]);
      }

      await connection.commit();
      sendSuccess(response, { routeId }, 'Route created successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Route code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:routeId',
  asyncHandler(async (request, response) => {
    const routeId = Number(request.params.routeId);
    if (!Number.isInteger(routeId) || routeId < 1) {
      throw AppError.invalid('Invalid routeId.');
    }

    const body = request.body ?? {};
    const routeCode = emptyToNull(body.routeCode);
    const routeName = emptyToNull(body.routeName);
    const branchId = intOrNull(body.branchId);
    const areaIds = parseAreaIds(body.areaIds ?? body.areas);

    if (!routeCode || !routeName || !branchId) {
      throw AppError.validation('Route code, name, and branch are required.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.validation('Selected branch was not found.');
    }

    if (areaIds.length > 0) {
      const [areaRows] = await pool.query<RowDataPacket[]>(
        `SELECT area_id FROM tblArea WHERE area_id IN (${areaIds.map(() => '?').join(',')})`,
        areaIds
      );
      if (areaRows.length !== areaIds.length) {
        throw AppError.validation('One or more selected areas were not found.');
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [result] = await connection.query<ResultSetHeader>(
        `UPDATE tblRoute
         SET route_code = ?, route_name = ?, branch_id = ?, route_type = ?,
             assigned_agent_id = ?, start_location = ?, end_location = ?,
             estimated_distance = ?, estimated_duration = ?, description = ?,
             status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE route_id = ?`,
        [
          routeCode,
          routeName,
          branchId,
          emptyToNull(body.routeType),
          intOrNull(body.assignedAgentId),
          emptyToNull(body.startLocation),
          emptyToNull(body.endLocation),
          numOrNull(body.estimatedDistance),
          intOrNull(body.estimatedDuration),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          routeId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Route not found.');
      }

      await connection.query(`UPDATE tblArea SET route_id = NULL WHERE route_id = ?`, [routeId]);
      await connection.query(`DELETE FROM tblRouteArea WHERE route_id = ?`, [routeId]);

      for (let index = 0; index < areaIds.length; index += 1) {
        const areaId = areaIds[index];
        await connection.query(
          `INSERT INTO tblRouteArea (route_id, area_id, sequence_order) VALUES (?, ?, ?)`,
          [routeId, areaId, index + 1]
        );
        await connection.query(`UPDATE tblArea SET route_id = ? WHERE area_id = ?`, [
          routeId,
          areaId,
        ]);
      }

      await connection.commit();
      sendSuccess(response, { routeId }, 'Route updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Route code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:routeId/deactivate',
  asyncHandler(async (request, response) => {
    const routeId = Number(request.params.routeId);
    if (!Number.isInteger(routeId) || routeId < 1) {
      throw AppError.invalid('Invalid routeId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblRoute
       SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP
       WHERE route_id = ?`,
      [routeId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Route not found.');
    }

    sendSuccess(response, { routeId, status: 'Inactive' }, 'Route deactivated');
  })
);

router.delete(
  '/:routeId',
  asyncHandler(async (request, response) => {
    const routeId = Number(request.params.routeId);
    if (!Number.isInteger(routeId) || routeId < 1) {
      throw AppError.invalid('Invalid routeId.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`UPDATE tblArea SET route_id = NULL WHERE route_id = ?`, [routeId]);
      await connection.query(`DELETE FROM tblRouteArea WHERE route_id = ?`, [routeId]);
      const [result] = await connection.query<ResultSetHeader>(
        `DELETE FROM tblRoute WHERE route_id = ?`,
        [routeId]
      );
      if (result.affectedRows === 0) {
        throw AppError.notFound('Route not found.');
      }
      await connection.commit();
      sendSuccess(response, { routeId }, 'Route deleted successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if (error instanceof AppError) throw error;
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
