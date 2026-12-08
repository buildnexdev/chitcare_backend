import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

const mapRow = (row: RowDataPacket) => ({
  entryId: Number(row.entry_id),
  bookSeries: row.book_series,
  bookNo: Number(row.book_no),
  fromNo: Number(row.from_no),
  toNo: Number(row.to_no),
  status: row.status,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const parsePayload = (body: Record<string, unknown>) => {
  const bookSeries = emptyToNull(body.bookSeries);
  const bookNo = intOrNull(body.bookNo);
  const fromNo = intOrNull(body.fromNo);
  const toNo = intOrNull(body.toNo);
  const status = emptyToNull(body.status) ?? 'Active';

  if (!bookSeries) throw AppError.validation('Book Series is required.');
  if (bookNo === null || bookNo < 1) throw AppError.validation('Book No is required.');
  if (fromNo === null) throw AppError.validation('From is required.');
  if (toNo === null) throw AppError.validation('To is required.');
  if (fromNo >= toNo) throw AppError.validation('From must be less than To.');

  return { bookSeries, bookNo, fromNo, toNo, status };
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const bookSeries =
      typeof request.query.bookSeries === 'string' ? request.query.bookSeries.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 25) || 25));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (bookSeries) {
      filters.push('book_series LIKE ?');
      params.push(`%${bookSeries}%`);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblStaffTRBookEntry WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT *
       FROM tblStaffTRBookEntry
       WHERE ${where}
       ORDER BY book_series ASC, book_no ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No TR book entries found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:entryId',
  asyncHandler(async (request, response) => {
    const entryId = Number(request.params.entryId);
    if (!Number.isInteger(entryId) || entryId < 1) {
      throw AppError.invalid('Invalid entryId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblStaffTRBookEntry WHERE entry_id = ? LIMIT 1`,
      [entryId]
    );
    if (!rows[0]) {
      throw AppError.notFound('TR book entry not found.');
    }

    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body as Record<string, unknown>;
    const payload = parsePayload(body);

    const [dup] = await pool.query<RowDataPacket[]>(
      `SELECT entry_id FROM tblStaffTRBookEntry
       WHERE book_series = ? AND book_no = ? LIMIT 1`,
      [payload.bookSeries, payload.bookNo]
    );
    if (dup[0]) {
      throw AppError.exists('TR Book with this Series and Book No already exists.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblStaffTRBookEntry
         (book_series, book_no, from_no, to_no, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        payload.bookSeries,
        payload.bookNo,
        payload.fromNo,
        payload.toNo,
        payload.status,
        request.user?.userId ?? null,
      ]
    );

    sendSuccess(
      response,
      { entryId: Number(result.insertId) },
      'TR book entry created'
    );
  })
);

router.put(
  '/:entryId',
  asyncHandler(async (request, response) => {
    const entryId = Number(request.params.entryId);
    if (!Number.isInteger(entryId) || entryId < 1) {
      throw AppError.invalid('Invalid entryId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblStaffTRBookEntry WHERE entry_id = ? LIMIT 1`,
      [entryId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('TR book entry not found.');
    }

    const payload = parsePayload(request.body as Record<string, unknown>);

    const [dup] = await pool.query<RowDataPacket[]>(
      `SELECT entry_id FROM tblStaffTRBookEntry
       WHERE book_series = ? AND book_no = ? AND entry_id <> ? LIMIT 1`,
      [payload.bookSeries, payload.bookNo, entryId]
    );
    if (dup[0]) {
      throw AppError.exists('TR Book with this Series and Book No already exists.');
    }

    await pool.query(
      `UPDATE tblStaffTRBookEntry
       SET book_series = ?, book_no = ?, from_no = ?, to_no = ?, status = ?
       WHERE entry_id = ?`,
      [
        payload.bookSeries,
        payload.bookNo,
        payload.fromNo,
        payload.toNo,
        payload.status,
        entryId,
      ]
    );

    sendSuccess(response, { entryId }, 'TR book entry updated');
  })
);

export default router;
