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
  ensureCity,
  ensureCountry,
  ensureDistrict,
  ensureState,
  generateSequentialCode,
  intOrNull,
  parseStatus,
} from './placeShared';

const router = Router();

const mapRow = (row: RowDataPacket) => ({
  routeId: Number(row.route_id),
  routeCode: row.route_code,
  routeName: row.route_name,
  description: row.description ?? null,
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
  INNER JOIN tblPlaceCountry c ON c.country_id = r.country_id
  INNER JOIN tblPlaceState s ON s.state_id = r.state_id
  INNER JOIN tblPlaceDistrict d ON d.district_id = r.district_id
  INNER JOIN tblPlaceCity ci ON ci.city_id = r.city_id
`;

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const countryId = intOrNull(request.query.countryId);
    const stateId = intOrNull(request.query.stateId);
    const districtId = intOrNull(request.query.districtId);
    const cityId = intOrNull(request.query.cityId);
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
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

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const routeName = emptyToNull(body.routeName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    const districtId = intOrNull(body.districtId);
    const cityId = intOrNull(body.cityId);
    if (!routeName || !countryId || !stateId || !districtId || !cityId) {
      throw AppError.validation('Route name and full location hierarchy are required.');
    }

    await validateHierarchy(countryId, stateId, districtId, cityId);
    await assertUniqueNameInScope('tblPlaceRoute', 'route_name', routeName, [
      { column: 'city_id', value: cityId },
    ]);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const routeCode =
        emptyToNull(body.routeCode) ||
        (await generateSequentialCode(connection, 'tblPlaceRoute', 'PRT'));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceRoute
           (route_code, route_name, country_id, state_id, district_id, city_id, description, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          routeCode,
          routeName,
          countryId,
          stateId,
          districtId,
          cityId,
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

    const body = request.body ?? {};
    const routeCode = emptyToNull(body.routeCode);
    const routeName = emptyToNull(body.routeName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    const districtId = intOrNull(body.districtId);
    const cityId = intOrNull(body.cityId);
    if (!routeCode || !routeName || !countryId || !stateId || !districtId || !cityId) {
      throw AppError.validation('Route code, name, and location hierarchy are required.');
    }

    await validateHierarchy(countryId, stateId, districtId, cityId);
    await assertUniqueNameInScope('tblPlaceRoute', 'route_name', routeName, [
      { column: 'city_id', value: cityId },
    ], { column: 'route_id', value: id });

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceRoute
         SET route_code = ?, route_name = ?, country_id = ?, state_id = ?, district_id = ?,
             city_id = ?, description = ?, status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE route_id = ?`,
        [
          routeCode,
          routeName,
          countryId,
          stateId,
          districtId,
          cityId,
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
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
      `UPDATE tblPlaceRoute SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE route_id = ?`,
      [nextStatus, id]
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
      `UPDATE tblPlaceRoute SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP WHERE route_id = ?`,
      [id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Place route not found.');
    sendSuccess(response, { routeId: id, status: 'Inactive' }, 'Place route deactivated');
  })
);

export default router;