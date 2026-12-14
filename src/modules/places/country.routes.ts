/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the country routes for the places.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import {
  emptyToNull,
  generateSequentialCode,
  parseStatus,
  assertUniqueNameInScope,
} from './placeShared';

const router = Router();

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  countryId: Number(row.country_id),
  countryCode: row.country_code,
  countryName: row.country_name,
  status: row.status,
  stateCount: Number(row.state_count ?? 0),
  districtCount: Number(row.district_count ?? 0),
  cityCount: Number(row.city_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const countSelect = `
  c.*,
  (SELECT COUNT(*) FROM tblPlaceState s WHERE s.country_id = c.country_id) AS state_count,
  (SELECT COUNT(*) FROM tblPlaceDistrict d WHERE d.country_id = c.country_id) AS district_count,
  (SELECT COUNT(*) FROM tblPlaceCity ci WHERE ci.country_id = c.country_id) AS city_count
`;

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['c.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(c.country_code LIKE ? OR c.country_name LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('c.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPlaceCountry c WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${countSelect}
       FROM tblPlaceCountry c
       WHERE ${where}
       ORDER BY c.country_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No countries found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid country id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${countSelect} FROM tblPlaceCountry c WHERE c.country_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Country not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const countryName = emptyToNull(body.countryName);
    if (!countryName) throw AppError.validation('Country name is required.');

    await assertUniqueNameInScope('tblPlaceCountry', 'country_name', countryName, []);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const countryCode =
        emptyToNull(body.countryCode) ||
        (await generateSequentialCode(connection, 'tblPlaceCountry', 'CTRY'));
      const status = parseStatus(body.status, 'Active');

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceCountry (country_code, country_name, status, created_by)
         VALUES (?, ?, ?, ?)`,
        [countryCode, countryName, status, request.user?.userId ?? null]
      );
      await connection.commit();
      sendSuccess(
        response,
        { countryId: Number(result.insertId), countryCode },
        'Country created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Country code already exists.');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid country id.');

    const body = request.body ?? {};
    const countryCode = emptyToNull(body.countryCode);
    const countryName = emptyToNull(body.countryName);
    if (!countryCode || !countryName) {
      throw AppError.validation('Country code and name are required.');
    }

    await assertUniqueNameInScope('tblPlaceCountry', 'country_name', countryName, [], {
      column: 'country_id',
      value: id,
    });

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceCountry
         SET country_code = ?, country_name = ?, status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE country_id = ?`,
        [countryCode, countryName, parseStatus(body.status, 'Active'), id]
      );
      if (result.affectedRows === 0) throw AppError.notFound('Country not found.');
      sendSuccess(response, { countryId: id }, 'Country updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Country code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid country id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT country_id, status FROM tblPlaceCountry WHERE country_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Country not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceCountry SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE country_id = ? AND isPublish = 1`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, id]
    );
    sendSuccess(response, { countryId: id, status: nextStatus }, 'Country status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid country id.');

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPlaceState WHERE country_id = ? AND status = 'Active'`,
      [id]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation('Cannot delete country while active states exist under it.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceCountry SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE country_id = ?`,
      [request.user?.userId ?? null, id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Country not found.');
    sendSuccess(response, { countryId: id, status: 'Inactive' }, 'Country deleted');
  })
);

export default router;