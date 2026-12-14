/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit cause routes for the suite file.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback = 'Active') => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the generateSuitCauseCode type.
*/
const generateSuitCauseCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblSuitCause`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `SC${String(next).padStart(3, '0')}`;
};

/*
 * This function is used to define the assertSuitCauseNameUnique type.
*/
const assertSuitCauseNameUnique = async (suitCauseName: string, excludeId?: number) => {
  const params: Array<string | number> = [suitCauseName.toLowerCase()];
  let sql = `SELECT suit_cause_id FROM tblSuitCause WHERE LOWER(TRIM(suit_cause_name)) = ?`;
  if (excludeId) {
    sql += ' AND suit_cause_id <> ?';
    params.push(excludeId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(sql, params);
  if (rows[0]) {
    throw AppError.exists('Suit cause name already exists.');
  }
};

/*
 * This function is used to define the mapSuitCause type.
*/
const mapSuitCause = (row: RowDataPacket) => ({
  suitCauseId: Number(row.suit_cause_id),
  suitCauseCode: row.suit_cause_code,
  suitCauseName: row.suit_cause_name,
  description: row.description ?? null,
  status: row.status,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status =
      typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const dateFrom =
      typeof request.query.dateFrom === 'string' ? request.query.dateFrom.trim() : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['s.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(s.suit_cause_code LIKE ? OR s.suit_cause_name LIKE ? OR s.description LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('s.status = ?');
      params.push(status);
    }
    if (dateFrom) {
      filters.push('DATE(s.created_at) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('DATE(s.created_at) <= ?');
      params.push(dateTo);
    }

    const where = filters.join(' AND ');

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitCause s WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT s.*
       FROM tblSuitCause s
       WHERE ${where}
       ORDER BY s.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapSuitCause),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No suit causes found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:suitCauseId',
  asyncHandler(async (request, response) => {
    const suitCauseId = Number(request.params.suitCauseId);
    if (!Number.isInteger(suitCauseId) || suitCauseId < 1) {
      throw AppError.invalid('Invalid suitCauseId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitCause WHERE suit_cause_id = ? AND isPublish = 1 LIMIT 1`,
      [suitCauseId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Suit cause not found.');
    }

    sendSuccess(response, mapSuitCause(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const suitCauseName = emptyToNull(body.suitCauseName);

    if (!suitCauseName) {
      throw AppError.validation('Suit cause name is required.');
    }

    await assertSuitCauseNameUnique(suitCauseName);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const suitCauseCode =
        emptyToNull(body.suitCauseCode) ?? (await generateSuitCauseCode(connection));

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblSuitCause (
           suit_cause_code, suit_cause_name, description, status, created_by,
           createdBy, isActive, isPublish
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          suitCauseCode,
          suitCauseName,
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
          request.user?.userId ?? null,
          parseStatus(body.status, 'Active') === 'Active' ? 1 : 0,
        ]
      );

      await connection.commit();
      sendSuccess(
        response,
        { suitCauseId: Number(result.insertId), suitCauseCode },
        'Suit cause created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Suit cause code or name already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:suitCauseId',
  asyncHandler(async (request, response) => {
    const suitCauseId = Number(request.params.suitCauseId);
    if (!Number.isInteger(suitCauseId) || suitCauseId < 1) {
      throw AppError.invalid('Invalid suitCauseId.');
    }

    const body = request.body ?? {};
    const suitCauseName = emptyToNull(body.suitCauseName);

    if (!suitCauseName) {
      throw AppError.validation('Suit cause name is required.');
    }

    await assertSuitCauseNameUnique(suitCauseName, suitCauseId);

    const suitCauseCode = emptyToNull(body.suitCauseCode);

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblSuitCause
         SET suit_cause_code = COALESCE(?, suit_cause_code),
             suit_cause_name = ?,
             description = ?,
             status = ?,
             isActive = ?,
             updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE suit_cause_id = ? AND isPublish = 1`,
        [
          suitCauseCode,
          suitCauseName,
          emptyToNull(body.description),
          parseStatus(body.status, 'Active'),
          parseStatus(body.status, 'Active') === 'Active' ? 1 : 0,
          request.user?.userId ?? null,
          suitCauseId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Suit cause not found.');
      }

      sendSuccess(response, { suitCauseId }, 'Suit cause updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Suit cause code or name already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:suitCauseId/status',
  asyncHandler(async (request, response) => {
    const suitCauseId = Number(request.params.suitCauseId);
    if (!Number.isInteger(suitCauseId) || suitCauseId < 1) {
      throw AppError.invalid('Invalid suitCauseId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT suit_cause_id, status FROM tblSuitCause
       WHERE suit_cause_id = ? AND isPublish = 1 LIMIT 1`,
      [suitCauseId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Suit cause not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    await pool.query(
      `UPDATE tblSuitCause
       SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
       WHERE suit_cause_id = ?`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, suitCauseId]
    );

    sendSuccess(
      response,
      { suitCauseId, status: nextStatus },
      nextStatus === 'Inactive' ? 'Suit cause deactivated' : 'Suit cause activated'
    );
  })
);

router.delete(
  '/:suitCauseId',
  asyncHandler(async (request, response) => {
    const suitCauseId = Number(request.params.suitCauseId);
    if (!Number.isInteger(suitCauseId) || suitCauseId < 1) {
      throw AppError.invalid('Invalid suitCauseId.');
    }

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFile
       WHERE suit_cause_id = ? AND status = 'Active' AND isPublish = 1`,
      [suitCauseId]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Cannot delete suit cause while active suit files are linked to it.'
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitCause
       SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE suit_cause_id = ? AND isPublish = 1`,
      [request.user?.userId ?? null, suitCauseId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Suit cause not found.');
    }

    sendSuccess(response, { suitCauseId }, 'Suit cause deleted');
  })
);

export default router;