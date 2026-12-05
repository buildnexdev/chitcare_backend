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
  ensurePlaceRoute,
  ensureState,
  generateSequentialCode,
  intOrNull,
  parseStatus,
} from './placeShared';

const router = Router();

const mapRow = (row: RowDataPacket) => ({
  areaId: Number(row.area_id),
  areaCode: row.area_code,
  areaName: row.area_name,
  pincode: row.pincode ?? null,
  description: row.description ?? null,
  countryId: Number(row.country_id),
  stateId: Number(row.state_id),
  districtId: Number(row.district_id),
  cityId: Number(row.city_id),
  routeId: row.route_id ? Number(row.route_id) : null,
  countryName: row.country_name ?? null,
  countryCode: row.country_code ?? null,
  stateName: row.state_name ?? null,
  stateCode: row.state_code ?? null,
  districtName: row.district_name ?? null,
  districtCode: row.district_code ?? null,
  cityName: row.city_name ?? null,
  cityCode: row.city_code ?? null,
  routeName: row.route_name ?? null,
  routeCode: row.route_code ?? null,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const listSelect = `
  a.*,
  c.country_name,
  c.country_code,
  s.state_name,
  s.state_code,
  d.district_name,
  d.district_code,
  ci.city_name,
  ci.city_code,
  r.route_name,
  r.route_code
`;

const listFrom = `
  FROM tblPlaceArea a
  INNER JOIN tblPlaceCountry c ON c.country_id = a.country_id
  INNER JOIN tblPlaceState s ON s.state_id = a.state_id
  INNER JOIN tblPlaceDistrict d ON d.district_id = a.district_id
  INNER JOIN tblPlaceCity ci ON ci.city_id = a.city_id
  LEFT JOIN tblPlaceRoute r ON r.route_id = a.route_id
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
    const routeId = intOrNull(request.query.routeId);
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(a.area_code LIKE ? OR a.area_name LIKE ? OR a.pincode LIKE ? OR r.route_name LIKE ? OR ci.city_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('a.status = ?');
      params.push(status);
    }
    if (countryId) {
      filters.push('a.country_id = ?');
      params.push(countryId);
    }
    if (stateId) {
      filters.push('a.state_id = ?');
      params.push(stateId);
    }
    if (districtId) {
      filters.push('a.district_id = ?');
      params.push(districtId);
    }
    if (cityId) {
      filters.push('a.city_id = ?');
      params.push(cityId);
    }
    if (routeId) {
      filters.push('a.route_id = ?');
      params.push(routeId);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${listFrom} WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE ${where}
       ORDER BY a.area_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No place areas found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid area id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE a.area_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Place area not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

const validateHierarchy = async (
  countryId: number,
  stateId: number,
  districtId: number,
  cityId: number,
  routeId: number | null
) => {
  await ensureCountry(countryId);
  await ensureState(stateId, countryId);
  await ensureDistrict(districtId, stateId, countryId);
  await ensureCity(cityId, districtId, stateId, countryId);
  if (routeId) {
    await ensurePlaceRoute(routeId, cityId);
  }
};

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const areaName = emptyToNull(body.areaName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    const districtId = intOrNull(body.districtId);
    const cityId = intOrNull(body.cityId);
    const routeId = intOrNull(body.routeId);
    if (!areaName || !countryId || !stateId || !districtId || !cityId) {
      throw AppError.validation('Area name and location hierarchy are required.');
    }

    await validateHierarchy(countryId, stateId, districtId, cityId, routeId);
    const nameScope = routeId
      ? [
          { column: 'city_id', value: cityId },
          { column: 'route_id', value: routeId },
        ]
      : [{ column: 'city_id', value: cityId }];
    await assertUniqueNameInScope('tblPlaceArea', 'area_name', areaName, nameScope);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const areaCode =
        emptyToNull(body.areaCode) ||
        (await generateSequentialCode(connection, 'tblPlaceArea', 'PAR'));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceArea
           (area_code, area_name, country_id, state_id, district_id, city_id, route_id, pincode, description, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          areaCode,
          areaName,
          countryId,
          stateId,
          districtId,
          cityId,
          routeId,
          emptyToNull(body.pincode),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );
      await connection.commit();
      sendSuccess(
        response,
        { areaId: Number(result.insertId), areaCode },
        'Place area created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Place area code already exists.');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid area id.');

    const body = request.body ?? {};
    const areaCode = emptyToNull(body.areaCode);
    const areaName = emptyToNull(body.areaName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    const districtId = intOrNull(body.districtId);
    const cityId = intOrNull(body.cityId);
    const routeId = intOrNull(body.routeId);
    if (!areaCode || !areaName || !countryId || !stateId || !districtId || !cityId) {
      throw AppError.validation('Area code, name, and location hierarchy are required.');
    }

    await validateHierarchy(countryId, stateId, districtId, cityId, routeId);
    const nameScope = routeId
      ? [
          { column: 'city_id', value: cityId },
          { column: 'route_id', value: routeId },
        ]
      : [{ column: 'city_id', value: cityId }];
    await assertUniqueNameInScope('tblPlaceArea', 'area_name', areaName, nameScope, {
      column: 'area_id',
      value: id,
    });

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceArea
         SET area_code = ?, area_name = ?, country_id = ?, state_id = ?, district_id = ?,
             city_id = ?, route_id = ?, pincode = ?, description = ?, status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE area_id = ?`,
        [
          areaCode,
          areaName,
          countryId,
          stateId,
          districtId,
          cityId,
          routeId,
          emptyToNull(body.pincode),
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          id,
        ]
      );
      if (result.affectedRows === 0) throw AppError.notFound('Place area not found.');
      sendSuccess(response, { areaId: id }, 'Place area updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Place area code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid area id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT area_id, status FROM tblPlaceArea WHERE area_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Place area not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceArea SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE area_id = ?`,
      [nextStatus, id]
    );
    sendSuccess(response, { areaId: id, status: nextStatus }, 'Place area status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid area id.');

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceArea SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP WHERE area_id = ?`,
      [id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Place area not found.');
    sendSuccess(response, { areaId: id, status: 'Inactive' }, 'Place area deactivated');
  })
);

export default router;