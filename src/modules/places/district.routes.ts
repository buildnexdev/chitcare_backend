/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the district routes for the places.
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
  districtId: Number(row.district_id),
  districtCode: row.district_code,
  districtName: row.district_name,
  countryId: Number(row.country_id),
  stateId: Number(row.state_id),
  countryName: row.country_name ?? null,
  countryCode: row.country_code ?? null,
  stateName: row.state_name ?? null,
  stateCode: row.state_code ?? null,
  status: row.status,
  cityCount: Number(row.city_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const listSelect = `
  d.*,
  c.country_name,
  c.country_code,
  s.state_name,
  s.state_code,
  (SELECT COUNT(*) FROM tblPlaceCity ci WHERE ci.district_id = d.district_id) AS city_count
`;

const listFrom = `
  FROM tblPlaceDistrict d
  INNER JOIN tblPlaceCountry c ON c.country_id = d.country_id
  INNER JOIN tblPlaceState s ON s.state_id = d.state_id
`;

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const countryId = intOrNull(request.query.countryId);
    const stateId = intOrNull(request.query.stateId);
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['d.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(d.district_code LIKE ? OR d.district_name LIKE ? OR s.state_name LIKE ? OR c.country_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('d.status = ?');
      params.push(status);
    }
    if (countryId) {
      filters.push('d.country_id = ?');
      params.push(countryId);
    }
    if (stateId) {
      filters.push('d.state_id = ?');
      params.push(stateId);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${listFrom} WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE ${where}
       ORDER BY d.district_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No districts found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid district id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE d.district_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('District not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

/*
 * This function is used to define the validateHierarchy type.
*/
const validateHierarchy = async (countryId: number, stateId: number) => {
  await ensureCountry(countryId);
  await ensureState(stateId, countryId);
};

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const districtName = emptyToNull(body.districtName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    if (!districtName || !countryId || !stateId) {
      throw AppError.validation('District name, country, and state are required.');
    }

    await validateHierarchy(countryId, stateId);
    await assertUniqueNameInScope('tblPlaceDistrict', 'district_name', districtName, [
      { column: 'state_id', value: stateId },
    ]);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const districtCode =
        emptyToNull(body.districtCode) ||
        (await generateSequentialCode(connection, 'tblPlaceDistrict', 'DIST'));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceDistrict
           (district_code, district_name, country_id, state_id, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          districtCode,
          districtName,
          countryId,
          stateId,
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );
      await connection.commit();
      sendSuccess(
        response,
        { districtId: Number(result.insertId), districtCode },
        'District created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('District code already exists.');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid district id.');

    const body = request.body ?? {};
    const districtCode = emptyToNull(body.districtCode);
    const districtName = emptyToNull(body.districtName);
    const countryId = intOrNull(body.countryId);
    const stateId = intOrNull(body.stateId);
    if (!districtCode || !districtName || !countryId || !stateId) {
      throw AppError.validation('District code, name, country, and state are required.');
    }

    await validateHierarchy(countryId, stateId);
    await assertUniqueNameInScope('tblPlaceDistrict', 'district_name', districtName, [
      { column: 'state_id', value: stateId },
    ], { column: 'district_id', value: id });

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceDistrict
         SET district_code = ?, district_name = ?, country_id = ?, state_id = ?,
             status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE district_id = ?`,
        [districtCode, districtName, countryId, stateId, parseStatus(body.status, 'Active'), id]
      );
      if (result.affectedRows === 0) throw AppError.notFound('District not found.');
      sendSuccess(response, { districtId: id }, 'District updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('District code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid district id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT district_id, status FROM tblPlaceDistrict WHERE district_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('District not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceDistrict SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE district_id = ? AND isPublish = 1`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, id]
    );
    sendSuccess(response, { districtId: id, status: nextStatus }, 'District status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid district id.');

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPlaceCity WHERE district_id = ? AND status = 'Active'`,
      [id]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation('Cannot delete district while active cities exist under it.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceDistrict SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE district_id = ?`,
      [request.user?.userId ?? null, id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('District not found.');
    sendSuccess(response, { districtId: id, status: 'Inactive' }, 'District deleted');
  })
);

export default router;