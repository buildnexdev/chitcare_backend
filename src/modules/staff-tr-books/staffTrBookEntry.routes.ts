/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the staff tr book entry routes for the staff tr books.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';

const router = Router();

const SERIES_RE = /^[A-Za-z0-9][A-Za-z0-9 _/-]*$/;
const MAX_RECEIPT_NO = 99999999;

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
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
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  entryId: Number(row.entry_id),
  bookSeries: row.book_series,
  bookNo: Number(row.book_no),
  fromNo: Number(row.from_no),
  toNo: Number(row.to_no),
  status: row.status,
  isIssued: Number(row.is_issued ?? 0) > 0,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const issuedExpr = `(
  SELECT COUNT(*) FROM tblStaffTRBookIssue i
  WHERE i.entry_id = e.entry_id AND i.isPublish = 1 AND i.status = 'Active'
)`;

/*
 * This function is used to define the parsePayload type.
*/
const parsePayload = (body: Record<string, unknown>) => {
  const bookSeries = emptyToNull(body.bookSeries);
  const bookNo = intOrNull(body.bookNo);
  const fromNo = intOrNull(body.fromNo);
  const toNo = intOrNull(body.toNo);
  const status = emptyToNull(body.status) ?? 'Active';

  if (!bookSeries) throw AppError.validation('Book Series is required.');
  if (bookSeries.length > 50) throw AppError.validation('Book Series must be at most 50 characters.');
  if (!SERIES_RE.test(bookSeries)) {
    throw AppError.validation('Book Series may contain only letters, numbers, space, - _ /.');
  }
  if (bookNo === null || bookNo < 1) throw AppError.validation('Book No must be at least 1.');
  if (fromNo === null || fromNo < 1) throw AppError.validation('From must be at least 1.');
  if (toNo === null) throw AppError.validation('To is required.');
  if (toNo > MAX_RECEIPT_NO) throw AppError.validation('To is too large.');
  if (fromNo >= toNo) throw AppError.validation('From must be less than To.');

  return { bookSeries, bookNo, fromNo, toNo, status };
};

/*
 * This function is used to define the assertUnique type.
*/
const assertUnique = async (
  payload: ReturnType<typeof parsePayload>,
  excludeEntryId: number | null
) => {
  const exclude = excludeEntryId ? ' AND entry_id <> ?' : '';
  const extra = excludeEntryId ? [excludeEntryId] : [];

  const [dup] = await pool.query<RowDataPacket[]>(
    `SELECT entry_id FROM tblStaffTRBookEntry
     WHERE isPublish = 1 AND book_series = ? AND book_no = ?${exclude} LIMIT 1`,
    [payload.bookSeries, payload.bookNo, ...extra]
  );
  if (dup[0]) {
    throw AppError.exists('TR Book with this Series and Book No already exists.');
  }

  const [overlap] = await pool.query<RowDataPacket[]>(
    `SELECT book_no, from_no, to_no FROM tblStaffTRBookEntry
     WHERE isPublish = 1 AND book_series = ? AND from_no <= ? AND to_no >= ?${exclude}
     LIMIT 1`,
    [payload.bookSeries, payload.toNo, payload.fromNo, ...extra]
  );
  if (overlap[0]) {
    throw AppError.exists(
      `Receipt range overlaps Book No ${overlap[0].book_no} (${overlap[0].from_no}–${overlap[0].to_no}) in this series.`
    );
  }
};

/*
 * This function is used to define the parseId type.
*/
const parseId = (value: unknown) => {
  const entryId = Number(value);
  if (!Number.isInteger(entryId) || entryId < 1) {
    throw AppError.invalid('Invalid entryId.');
  }
  return entryId;
};

/*
 * This function is used to define the loadEntry type.
*/
const loadEntry = async (entryId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT e.*, ${issuedExpr} AS is_issued
     FROM tblStaffTRBookEntry e
     WHERE e.entry_id = ? AND e.isPublish = 1 LIMIT 1`,
    [entryId]
  );
  if (!rows[0]) throw AppError.notFound('TR book entry not found.');
  return rows[0];
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const bookSeries =
      typeof request.query.bookSeries === 'string' ? request.query.bookSeries.trim() : '';
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const issue = typeof request.query.issue === 'string' ? request.query.issue.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 25) || 25));
    const offset = (page - 1) * pageSize;

    const filters = ['e.isPublish = 1'];
    const params: Array<string | number> = [];

    if (bookSeries) {
      filters.push('e.book_series LIKE ?');
      params.push(`%${bookSeries}%`);
    }
    if (status) {
      filters.push('e.status = ?');
      params.push(status);
    }
    if (issue === 'issued') {
      filters.push(`${issuedExpr} > 0`);
    } else if (issue === 'available') {
      filters.push(`${issuedExpr} = 0`);
    }
    if (search) {
      filters.push('(e.book_series LIKE ? OR CAST(e.book_no AS CHAR) LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblStaffTRBookEntry e WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT e.*, ${issuedExpr} AS is_issued
       FROM tblStaffTRBookEntry e
       WHERE ${where}
       ORDER BY e.book_series ASC, e.book_no ASC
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
    const entry = await loadEntry(parseId(request.params.entryId));
    sendSuccess(response, mapRow(entry));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const payload = parsePayload(request.body as Record<string, unknown>);
    await assertUnique(payload, null);

    const userId = request.user?.userId ?? null;
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblStaffTRBookEntry
         (book_series, book_no, from_no, to_no, status, created_by, createdBy, isPublish, isActive)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        payload.bookSeries,
        payload.bookNo,
        payload.fromNo,
        payload.toNo,
        payload.status,
        userId,
        userId,
        payload.status === 'Active' ? 1 : 0,
      ]
    );

    await stampUniqueCode('staffTrBook', Number(result.insertId));
    sendSuccess(response, { entryId: Number(result.insertId) }, 'TR book entry created');
  })
);

router.put(
  '/:entryId',
  asyncHandler(async (request, response) => {
    const entryId = parseId(request.params.entryId);
    const existing = await loadEntry(entryId);
    const payload = parsePayload(request.body as Record<string, unknown>);

    if (
      Number(existing.is_issued) > 0 &&
      (payload.bookSeries !== existing.book_series || payload.bookNo !== Number(existing.book_no))
    ) {
      throw AppError.validation(
        'This book is already issued. Series and Book No cannot be changed.'
      );
    }

    await assertUnique(payload, entryId);

    await pool.query(
      `UPDATE tblStaffTRBookEntry
       SET book_series = ?, book_no = ?, from_no = ?, to_no = ?, status = ?,
           isActive = ?, updatedBy = ?
       WHERE entry_id = ?`,
      [
        payload.bookSeries,
        payload.bookNo,
        payload.fromNo,
        payload.toNo,
        payload.status,
        payload.status === 'Active' ? 1 : 0,
        request.user?.userId ?? null,
        entryId,
      ]
    );

    sendSuccess(response, { entryId }, 'TR book entry updated');
  })
);

router.delete(
  '/:entryId',
  asyncHandler(async (request, response) => {
    const entryId = parseId(request.params.entryId);
    const existing = await loadEntry(entryId);
    if (Number(existing.is_issued) > 0) {
      throw AppError.validation(
        'This book is issued to a staff member. Delete the TR book issue first.'
      );
    }

    await pool.query(
      `UPDATE tblStaffTRBookEntry
       SET status = 'Deleted', isPublish = 0, isActive = 0, updatedBy = ?
       WHERE entry_id = ?`,
      [request.user?.userId ?? null, entryId]
    );

    sendNoData(response, { entryId }, 'TR book entry deleted');
  })
);

export default router;
