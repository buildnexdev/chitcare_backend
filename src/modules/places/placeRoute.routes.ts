/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the place route routes for the places.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import {
  assertUniqueNameInScope,
  emptyToNull,
  ensureBranchExists,
  ensureCity,
  ensureCountry,
  ensureDistrict,
  ensureState,
  generateSequentialCode,
  intOrNull,
  parseStatus,
  resolveDefaultGeoChain,
} from './placeShared';

const router = Router();

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  routeId: Number(row.route_id),
  routeCode: row.route_code,
  routeName: row.route_name,
  description: row.description ?? null,
  branchId: row.branch_id ? Number(row.branch_id) : null,
  branchName: row.branch_name ?? null,
  countryId: Number(row.country_id),
  stateId: Number(row.state_id),
  districtId: Number(row.district_id),
  cityId: Number(row.city_id),
  countryName: row.country_name ?? null,
  countryCode: row.country_code ?? null,
  stateName: row.state_name ?? null,
  stateCode: row.state_code ?? null,
  districtName: row.district_name ?? null,
  districtCode: row.district_code ?? null,
  cityName: row.city_name ?? null,
  cityCode: row.city_code ?? null,
  status: row.status,
  areaCount: Number(row.area_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const listSelect = `
  r.*,
  b.branchName AS branch_name,
  c.country_name,
  c.country_code,
  s.state_name,
  s.state_code,
  d.district_name,
  d.district_code,
  ci.city_name,
  ci.city_code,
  (SELECT COUNT(*) FROM tblPlaceArea a WHERE a.route_id = r.route_id) AS area_count
`;

const listFrom = `
  FROM tblPlaceRoute r
  LEFT JOIN tblBranch b ON b.branchID = r.branch_id
  INNER JOIN tblPlaceCountry c ON c.country_id = r.country_id
  INNER JOIN tblPlaceState s ON s.state_id = r.state_id
  INNER JOIN tblPlaceDistrict d ON d.district_id = r.district_id
  INNER JOIN tblPlaceCity ci ON ci.city_id = r.city_id
`;

router.use(requireAuthentication);

/*
 * This function is used to define the validateHierarchy type.
*/
const validateHierarchy = async (
  countryId: number,
  stateId: number,
  districtId: number,
  cityId: number
) => {
  await ensureCountry(countryId);
  await ensureState(stateId, countryId);
  await ensureDistrict(districtId, stateId, countryId);
  await ensureCity(cityId, districtId, stateId, countryId);
};

/*
 * This function is used to define the resolveGeoIds type.
*/
const resolveGeoIds = async (body: Record<string, unknown>, existing?: RowDataPacket) => {
  let countryId = intOrNull(body.countryId) ?? (existing ? Number(existing.country_id) : null);
  let stateId = intOrNull(body.stateId) ?? (existing ? Number(existing.state_id) : null);
  let districtId = intOrNull(body.districtId) ?? (existing ? Number(existing.district_id) : null);
  let cityId = intOrNull(body.cityId) ?? (existing ? Number(existing.city_id) : null);

  if (!countryId || !stateId || !districtId || !cityId) {
    const defaults = await resolveDefaultGeoChain();
    countryId = countryId ?? defaults.countryId;
    stateId = stateId ?? defaults.stateId;
    districtId = districtId ?? defaults.districtId;
    cityId = cityId ?? defaults.cityId;
  }

  await validateHierarchy(countryId, stateId, districtId, cityId);
  return { countryId, stateId, districtId, cityId };
};

/*
 * This function is used to define the assertRouteNameUnique type.
*/
const assertRouteNameUnique = async (
  routeName: string,
  branchId: number | null,
  excludeId?: number
) => {
  if (branchId) {
    await assertUniqueNameInScope(
      'tblPlaceRoute',
      'route_name',
      routeName,
      [{ column: 'branch_id', value: branchId }],
      excludeId ? { column: 'route_id', value: excludeId } : undefined
    );
    return;
  }
  await assertUniqueNameInScope(
    'tblPlaceRoute',
    'route_name',
    routeName,
    [],
    excludeId ? { column: 'route_id', value: excludeId } : undefined
  );
};

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const countryId = intOrNull(request.query.countryId);
    const stateId = intOrNull(request.query.stateId);
    const districtId = intOrNull(request.query.districtId);
    const cityId = intOrNull(request.query.cityId);
    const branchId = intOrNull(request.query.branchId);
    const includeNullBranch =
      String(request.query.includeNullBranch ?? '').toLowerCase() === '1' ||
      String(request.query.includeNullBranch ?? '').toLowerCase() === 'true';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['r.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(r.route_code LIKE ? OR r.route_name LIKE ? OR r.description LIKE ? OR ci.city_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('r.status = ?');
      params.push(status);
    }
    if (countryId) {
      filters.push('r.country_id = ?');
      params.push(countryId);
    }
    if (stateId) {
      filters.push('r.state_id = ?');
      params.push(stateId);
    }
    if (districtId) {
      filters.push('r.district_id = ?');
      params.push(districtId);
    }
    if (cityId) {
      filters.push('r.city_id = ?');
      params.push(cityId);
    }
    if (branchId) {
      if (includeNullBranch) {
        filters.push('(r.branch_id = ? OR r.branch_id IS NULL)');
        params.push(branchId);
      } else {
        filters.push('r.branch_id = ?');
        params.push(branchId);
      }
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${listFrom} WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE ${where}
       ORDER BY r.route_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No place routes found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid route id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE r.route_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Place route not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const routeName = emptyToNull(body.routeName);
    const branchId = intOrNull(body.branchId);
    if (!routeName) {
      throw AppError.validation('Route name is required.');
    }
    if (!branchId) {
      throw AppError.validation('Branch is required.');
    }

    await ensureBranchExists(branchId);
    const geo = await resolveGeoIds(body);
    await assertRouteNameUnique(routeName, branchId);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const routeCode =
        emptyToNull(body.routeCode) ||
        (await generateSequentialCode(connection, 'tblPlaceRoute', 'PRT'));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceRoute
           (route_code, route_name, country_id, state_id, district_id, city_id, branch_id, description, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          routeCode,
          routeName,
          geo.countryId,
          geo.stateId,
          geo.districtId,
          geo.cityId,
          branchId,
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );
      await connection.commit();
      sendSuccess(
        response,
        { routeId: Number(result.insertId), routeCode },
        'Place route created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Place route code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid route id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPlaceRoute WHERE route_id = ? LIMIT 1`,
      [id]
    );
    if (!existingRows[0]) throw AppError.notFound('Place route not found.');
    const existing = existingRows[0];

    const body = request.body ?? {};
    const routeName = emptyToNull(body.routeName) ?? String(existing.route_name);
    const routeCode = emptyToNull(body.routeCode) ?? String(existing.route_code);
    const branchId =
      body.branchId === undefined ? (existing.branch_id ? Number(existing.branch_id) : null) : intOrNull(body.branchId);

    if (!routeName) {
      throw AppError.validation('Route name is required.');
    }
    if (!branchId) {
      throw AppError.validation('Branch is required.');
    }

    await ensureBranchExists(branchId);
    const geo = await resolveGeoIds(body, existing);
    await assertRouteNameUnique(routeName, branchId, id);

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceRoute
         SET route_code = ?, route_name = ?, country_id = ?, state_id = ?, district_id = ?,
             city_id = ?, branch_id = ?, description = ?, status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE route_id = ?`,
        [
          routeCode,
          routeName,
          geo.countryId,
          geo.stateId,
          geo.districtId,
          geo.cityId,
          branchId,
          body.description !== undefined ? emptyToNull(body.description) : existing.description,
          parseStatus(body.status, existing.status),
          id,
        ]
      );
      if (result.affectedRows === 0) throw AppError.notFound('Place route not found.');
      sendSuccess(response, { routeId: id }, 'Place route updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Place route code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid route id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT route_id, status FROM tblPlaceRoute WHERE route_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Place route not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceRoute SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE route_id = ? AND isPublish = 1`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, id]
    );
    sendSuccess(response, { routeId: id, status: nextStatus }, 'Place route status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid route id.');

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPlaceArea WHERE route_id = ? AND status = 'Active'`,
      [id]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation('Cannot delete route while active areas are linked to it.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceRoute SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE route_id = ?`,
      [request.user?.userId ?? null, id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Place route not found.');
    sendSuccess(response, { routeId: id, status: 'Inactive' }, 'Place route deactivated');
  })
);

export default router;
