/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the city routes for the places.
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
  ensureCountry,
  ensureDistrict,
  ensureState,
  generateSequentialCode,
  intOrNull,
  parseStatus,
} from './placeShared';

const router = Router();

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  cityId: Number(row.city_id),
  cityCode: row.city_code,
  cityName: row.city_name,
  cityShortCode: row.city_short_code ?? null,
  pincode: row.pincode ?? null,
  countryId: Number(row.country_id),
  stateId: Number(row.state_id),
  districtId: Number(row.district_id),
  countryName: row.country_name ?? null,
  countryCode: row.country_code ?? null,
  stateName: row.state_name ?? null,
  stateCode: row.state_code ?? null,
  districtName: row.district_name ?? null,
  districtCode: row.district_code ?? null,
  status: row.status,
  routeCount: Number(row.route_count ?? 0),
  areaCount: Number(row.area_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const listSelect = `
  ci.*,
  c.country_name,
  c.country_code,
  s.state_name,
  s.state_code,
  d.district_name,
  d.district_code,
  (SELECT COUNT(*) FROM tblPlaceRoute r WHERE r.city_id = ci.city_id) AS route_count,
  (SELECT COUNT(*) FROM tblPlaceArea a WHERE a.city_id = ci.city_id) AS area_count
`;

const listFrom = `
  FROM tblPlaceCity ci
  INNER JOIN tblPlaceCountry c ON c.country_id = ci.country_id
  INNER JOIN tblPlaceState s ON s.state_id = ci.state_id
  INNER JOIN tblPlaceDistrict d ON d.district_id = ci.district_id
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
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['ci.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(ci.city_code LIKE ? OR ci.city_name LIKE ? OR ci.pincode LIKE ? OR d.district_name LIKE ? OR s.state_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('ci.status = ?');
      params.push(status);
    }
    if (countryId) {
      filters.push('ci.country_id = ?');
      params.push(countryId);
    }
    if (stateId) {
      filters.push('ci.state_id = ?');
      params.push(stateId);
    }
    if (districtId) {
      filters.push('ci.district_id = ?');
      params.push(districtId);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${listFrom} WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE ${where}
       ORDER BY ci.city_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No cities found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid city id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE ci.city_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('City not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

/*
 * This function is used to define the validateHierarchy type.
*/
const validateHierarchy = async (countryId: number, stateId: number, districtId: number) => {
  await ensureCountry(countryId);
  await ensureState(stateId, countryId);
  await ensureDistrict(districtId, stateId, countryId);
};

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const cityName = emptyToNull(body.cityName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    const districtId = intOrNull(body.districtId);
    if (!cityName || !countryId || !stateId || !districtId) {
      throw AppError.validation('City name and full location hierarchy are required.');
    }

    await validateHierarchy(countryId, stateId, districtId);
    await assertUniqueNameInScope('tblPlaceCity', 'city_name', cityName, [
      { column: 'district_id', value: districtId },
    ]);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const cityCode =
        emptyToNull(body.cityCode) ||
        (await generateSequentialCode(connection, 'tblPlaceCity', 'CITY'));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceCity
           (city_code, city_name, country_id, state_id, district_id, city_short_code, pincode, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          cityCode,
          cityName,
          countryId,
          stateId,
          districtId,
          emptyToNull(body.cityShortCode),
          emptyToNull(body.pincode),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );
      await connection.commit();
      sendSuccess(
        response,
        { cityId: Number(result.insertId), cityCode },
        'City created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('City code already exists.');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid city id.');

    const body = request.body ?? {};
    const cityCode = emptyToNull(body.cityCode);
    const cityName = emptyToNull(body.cityName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    const districtId = intOrNull(body.districtId);
    if (!cityCode || !cityName || !countryId || !stateId || !districtId) {
      throw AppError.validation('City code, name, and location hierarchy are required.');
    }

    await validateHierarchy(countryId, stateId, districtId);
    await assertUniqueNameInScope('tblPlaceCity', 'city_name', cityName, [
      { column: 'district_id', value: districtId },
    ], { column: 'city_id', value: id });

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceCity
         SET city_code = ?, city_name = ?, country_id = ?, state_id = ?, district_id = ?,
             city_short_code = ?, pincode = ?, status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE city_id = ?`,
        [
          cityCode,
          cityName,
          countryId,
          stateId,
          districtId,
          emptyToNull(body.cityShortCode),
          emptyToNull(body.pincode),
          parseStatus(body.status, 'Active'),
          id,
        ]
      );
      if (result.affectedRows === 0) throw AppError.notFound('City not found.');
      sendSuccess(response, { cityId: id }, 'City updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('City code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid city id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT city_id, status FROM tblPlaceCity WHERE city_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('City not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceCity SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE city_id = ? AND isPublish = 1`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, id]
    );
    sendSuccess(response, { cityId: id, status: nextStatus }, 'City status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid city id.');

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT
         (SELECT COUNT(*) FROM tblPlaceRoute WHERE city_id = ? AND isPublish = 1) +
         (SELECT COUNT(*) FROM tblPlaceArea WHERE city_id = ? AND isPublish = 1) AS total`,
      [id, id]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Cannot delete city while active routes or areas are linked to it.'
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceCity SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE city_id = ?`,
      [request.user?.userId ?? null, id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('City not found.');
    sendSuccess(response, { cityId: id, status: 'Inactive' }, 'City deleted');
  })
);

export default router;