/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the state routes for the places.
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
  generateSequentialCode,
  intOrNull,
  parseStatus,
} from './placeShared';

const router = Router();

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  stateId: Number(row.state_id),
  stateCode: row.state_code,
  stateName: row.state_name,
  countryId: Number(row.country_id),
  countryName: row.country_name ?? null,
  countryCode: row.country_code ?? null,
  status: row.status,
  districtCount: Number(row.district_count ?? 0),
  cityCount: Number(row.city_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const listSelect = `
  s.*,
  c.country_name,
  c.country_code,
  (SELECT COUNT(*) FROM tblPlaceDistrict d WHERE d.state_id = s.state_id) AS district_count,
  (SELECT COUNT(*) FROM tblPlaceCity ci WHERE ci.state_id = s.state_id) AS city_count
`;

const listFrom = `
  FROM tblPlaceState s
  INNER JOIN tblPlaceCountry c ON c.country_id = s.country_id
`;

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const countryId = intOrNull(request.query.countryId);
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['s.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(s.state_code LIKE ? OR s.state_name LIKE ? OR c.country_name LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('s.status = ?');
      params.push(status);
    }
    if (countryId) {
      filters.push('s.country_id = ?');
      params.push(countryId);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${listFrom} WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE ${where}
       ORDER BY s.state_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No states found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid state id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${listSelect} ${listFrom} WHERE s.state_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('State not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const stateName = emptyToNull(body.stateName);
    const countryId = intOrNull(body.countryId);
    if (!stateName || !countryId) throw AppError.validation('State name and country are required.');

    await ensureCountry(countryId);
    await assertUniqueNameInScope('tblPlaceState', 'state_name', stateName, [
      { column: 'country_id', value: countryId },
    ]);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const stateCode =
        emptyToNull(body.stateCode) ||
        (await generateSequentialCode(connection, 'tblPlaceState', 'ST'));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPlaceState (state_code, state_name, country_id, status, created_by)
         VALUES (?, ?, ?, ?, ?)`,
        [
          stateCode,
          stateName,
          countryId,
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );
      await connection.commit();
      sendSuccess(
        response,
        { stateId: Number(result.insertId), stateCode },
        'State created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('State code already exists.');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid state id.');

    const body = request.body ?? {};
    const stateCode = emptyToNull(body.stateCode);
    const stateName = emptyToNull(body.stateName);
    const countryId = intOrNull(body.countryId);
    if (!stateCode || !stateName || !countryId) {
      throw AppError.validation('State code, name, and country are required.');
    }

    await ensureCountry(countryId);
    await assertUniqueNameInScope('tblPlaceState', 'state_name', stateName, [
      { column: 'country_id', value: countryId },
    ], { column: 'state_id', value: id });

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceState
         SET state_code = ?, state_name = ?, country_id = ?, status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE state_id = ?`,
        [stateCode, stateName, countryId, parseStatus(body.status, 'Active'), id]
      );
      if (result.affectedRows === 0) throw AppError.notFound('State not found.');
      sendSuccess(response, { stateId: id }, 'State updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('State code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid state id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT state_id, status FROM tblPlaceState WHERE state_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('State not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceState SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE state_id = ? AND isPublish = 1`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, id]
    );
    sendSuccess(response, { stateId: id, status: nextStatus }, 'State status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid state id.');

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPlaceDistrict WHERE state_id = ? AND status = 'Active'`,
      [id]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation('Cannot delete state while active districts exist under it.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceState SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE state_id = ?`,
      [request.user?.userId ?? null, id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('State not found.');
    sendSuccess(response, { stateId: id, status: 'Inactive' }, 'State deleted');
  })
);

export default router;