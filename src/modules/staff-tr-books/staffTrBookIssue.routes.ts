/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the staff tr book issue routes for the staff tr books.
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
 * This function is used to define the staffNameExpr type.
*/
const staffNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.FullName), ''), NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstName, ''), ' ', COALESCE(${alias}.lastName, ''))), ''), CONCAT('User #', ${alias}.UserId))`;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  issueId: Number(row.issue_id),
  entryId: Number(row.entry_id),
  bookSeries: row.book_series,
  bookNo: Number(row.book_no),
  fromNo: row.from_no === null || row.from_no === undefined ? null : Number(row.from_no),
  toNo: row.to_no === null || row.to_no === undefined ? null : Number(row.to_no),
  allottedDate: row.allotted_date,
  allottedToUserId: row.allotted_to_user_id ? Number(row.allotted_to_user_id) : null,
  allottedToStaffId: row.allotted_to_staff_id ? Number(row.allotted_to_staff_id) : null,
  allottedToName: row.allotted_to_name ?? null,
  status: row.status,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

const detailSelect = `
  i.*,
  e.from_no,
  e.to_no,
  COALESCE(
    NULLIF(TRIM(CONCAT(COALESCE(s.name_prefix, ''), ' ', COALESCE(s.staff_name, ''))), ''),
    ${staffNameExpr('u')}
  ) AS allotted_to_name
`;

const detailJoins = `
  FROM tblStaffTRBookIssue i
  LEFT JOIN tblStaffTRBookEntry e ON e.entry_id = i.entry_id
  LEFT JOIN tblStaffDetails s ON s.staff_id = i.allotted_to_staff_id
  LEFT JOIN tblUser u ON u.UserId = i.allotted_to_user_id
`;

/*
 * This function is used to define the parsePayload type.
*/
const parsePayload = (body: Record<string, unknown>) => {
  const entryId = intOrNull(body.entryId);
  const bookSeries = emptyToNull(body.bookSeries);
  const bookNo = intOrNull(body.bookNo);
  const allottedDate = emptyToNull(body.allottedDate);
  const allottedToUserId = intOrNull(body.allottedToUserId);
  const allottedToStaffId = intOrNull(body.allottedToStaffId);
  const status = emptyToNull(body.status) ?? 'Active';

  if (!bookSeries) throw AppError.validation('Book Series is required.');
  if (bookNo === null || bookNo < 1) throw AppError.validation('Book No is required.');
  if (!allottedDate) throw AppError.validation('Allotted Date is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(allottedDate) || Number.isNaN(Date.parse(allottedDate))) {
    throw AppError.validation('Allotted Date is not a valid date.');
  }
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  if (allottedDate > todayIso) throw AppError.validation('Allotted Date cannot be in the future.');
  if (!allottedToStaffId && !allottedToUserId) {
    throw AppError.validation('Allotted To is required.');
  }

  return { entryId, bookSeries, bookNo, allottedDate, allottedToUserId, allottedToStaffId, status };
};

const resolveAllottedStaff = async (payload: {
  allottedToStaffId: number | null;
  allottedToUserId: number | null;
}) => {
  if (payload.allottedToStaffId) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT staff_id, user_id, status
       FROM tblStaffDetails
       WHERE staff_id = ? AND isPublish = 1
       LIMIT 1`,
      [payload.allottedToStaffId]
    );
    if (!rows[0]) throw AppError.validation('Allotted To staff not found.');
    if (String(rows[0].status ?? '') !== 'Active') {
      throw AppError.validation('Allotted To staff is inactive.');
    }
    return {
      staffId: Number(rows[0].staff_id),
      userId: rows[0].user_id ? Number(rows[0].user_id) : null,
    };
  }

  const [userRows] = await pool.query<RowDataPacket[]>(
    `SELECT UserId FROM tblUser WHERE UserId = ? LIMIT 1`,
    [payload.allottedToUserId]
  );
  if (!userRows[0]) throw AppError.validation('Allotted To staff not found.');

  const [staffRows] = await pool.query<RowDataPacket[]>(
    `SELECT staff_id FROM tblStaffDetails WHERE user_id = ? AND isPublish = 1 LIMIT 1`,
    [payload.allottedToUserId]
  );
  return {
    staffId: staffRows[0] ? Number(staffRows[0].staff_id) : null,
    userId: Number(userRows[0].UserId),
  };
};

/*
 * This function is used to define the resolveEntry type.
*/
const resolveEntry = async (
  entryId: number | null,
  bookSeries: string,
  bookNo: number
) => {
  if (entryId) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblStaffTRBookEntry WHERE entry_id = ? AND isPublish = 1 LIMIT 1`,
      [entryId]
    );
    if (!rows[0]) throw AppError.validation('Selected TR book entry not found.');
    return rows[0];
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblStaffTRBookEntry
     WHERE isPublish = 1 AND book_series = ? AND book_no = ? LIMIT 1`,
    [bookSeries, bookNo]
  );
  if (!rows[0]) throw AppError.validation('TR book entry not found for Series and Book No.');
  return rows[0];
};

router.use(requireAuthentication);

router.get(
  '/lookups/books',
  asyncHandler(async (request, response) => {
    const bookSeries =
      typeof request.query.bookSeries === 'string' ? request.query.bookSeries.trim() : '';
    const includeEntryId = intOrNull(request.query.includeEntryId);

    if (!bookSeries) {
      sendSuccess(response, { data: [] });
      return;
    }

    const params: Array<string | number> = [bookSeries];
    let includeClause = '';
    if (includeEntryId) {
      includeClause = ' OR e.entry_id = ?';
      params.push(includeEntryId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT e.entry_id, e.book_series, e.book_no, e.from_no, e.to_no, e.status
       FROM tblStaffTRBookEntry e
       WHERE e.book_series = ?
         AND e.status = 'Active'
         AND e.isPublish = 1
         AND (
           NOT EXISTS (
             SELECT 1 FROM tblStaffTRBookIssue i
             WHERE i.entry_id = e.entry_id AND i.status = 'Active' AND i.isPublish = 1
           )
           ${includeClause}
         )
       ORDER BY e.book_no ASC`,
      params
    );

    sendSuccess(response, {
      data: rows.map((row) => ({
        entryId: Number(row.entry_id),
        bookSeries: row.book_series,
        bookNo: Number(row.book_no),
        fromNo: Number(row.from_no),
        toNo: Number(row.to_no),
        status: row.status,
      })),
    });
  })
);

router.get(
  '/lookups/staff',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT staff_id, staff_code, name_prefix, staff_name, user_id
       FROM tblStaffDetails
       WHERE isPublish = 1 AND status = 'Active'
       ORDER BY staff_name ASC, staff_id ASC`
    );
    sendSuccess(response, {
      data: rows.map((row) => ({
        staffId: Number(row.staff_id),
        staffCode: row.staff_code ?? '',
        namePrefix: row.name_prefix ?? '',
        staffName: row.staff_name ?? '',
        userId: row.user_id ? Number(row.user_id) : null,
      })),
    });
  })
);

router.get(
  '/lookups/series',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT book_series
       FROM tblStaffTRBookEntry
       WHERE status = 'Active' AND isPublish = 1
       ORDER BY book_series ASC`
    );
    sendSuccess(response, {
      data: rows.map((row) => String(row.book_series)),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const bookSeries =
      typeof request.query.bookSeries === 'string' ? request.query.bookSeries.trim() : '';
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 25) || 25));
    const offset = (page - 1) * pageSize;

    const filters = ['i.isPublish = 1'];
    const params: Array<string | number> = [];

    if (bookSeries) {
      filters.push('i.book_series LIKE ?');
      params.push(`%${bookSeries}%`);
    }
    if (status) {
      filters.push('i.status = ?');
      params.push(status);
    }
    if (search) {
      filters.push(
        `(i.book_series LIKE ? OR CAST(i.book_no AS CHAR) LIKE ? OR s.staff_name LIKE ? OR s.staff_code LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${detailJoins} WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE ${where}
       ORDER BY i.allotted_date DESC, i.book_series ASC, i.book_no ASC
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
      sendNoData(response, data, 'No TR book issues found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:issueId',
  asyncHandler(async (request, response) => {
    const issueId = Number(request.params.issueId);
    if (!Number.isInteger(issueId) || issueId < 1) {
      throw AppError.invalid('Invalid issueId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE i.issue_id = ? AND i.isPublish = 1
       LIMIT 1`,
      [issueId]
    );
    if (!rows[0]) {
      throw AppError.notFound('TR book issue not found.');
    }

    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const payload = parsePayload(request.body as Record<string, unknown>);
    const entry = await resolveEntry(payload.entryId, payload.bookSeries, payload.bookNo);
    const entryId = Number(entry.entry_id);

    const [dup] = await pool.query<RowDataPacket[]>(
      `SELECT issue_id FROM tblStaffTRBookIssue WHERE entry_id = ? AND isPublish = 1 LIMIT 1`,
      [entryId]
    );
    if (dup[0]) {
      throw AppError.exists('This TR Book is already issued.');
    }

    const allotted = await resolveAllottedStaff(payload);

    const userId = request.user?.userId ?? null;
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblStaffTRBookIssue
         (entry_id, book_series, book_no, allotted_date, allotted_to_user_id, allotted_to_staff_id, status,
          created_by, createdBy, isPublish, isActive)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        entryId,
        entry.book_series,
        Number(entry.book_no),
        payload.allottedDate,
        allotted.userId,
        allotted.staffId,
        payload.status,
        userId,
        userId,
        payload.status === 'Active' ? 1 : 0,
      ]
    );

    await stampUniqueCode('staffTrIssue', Number(result.insertId));
    sendSuccess(response, { issueId: Number(result.insertId) }, 'TR book issue created');
  })
);

router.put(
  '/:issueId',
  asyncHandler(async (request, response) => {
    const issueId = Number(request.params.issueId);
    if (!Number.isInteger(issueId) || issueId < 1) {
      throw AppError.invalid('Invalid issueId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblStaffTRBookIssue WHERE issue_id = ? AND isPublish = 1 LIMIT 1`,
      [issueId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('TR book issue not found.');
    }

    const payload = parsePayload(request.body as Record<string, unknown>);
    const entry = await resolveEntry(payload.entryId, payload.bookSeries, payload.bookNo);
    const entryId = Number(entry.entry_id);

    const [dup] = await pool.query<RowDataPacket[]>(
      `SELECT issue_id FROM tblStaffTRBookIssue
       WHERE entry_id = ? AND issue_id <> ? AND isPublish = 1 LIMIT 1`,
      [entryId, issueId]
    );
    if (dup[0]) {
      throw AppError.exists('This TR Book is already issued.');
    }

    const allotted = await resolveAllottedStaff(payload);

    await pool.query(
      `UPDATE tblStaffTRBookIssue
       SET entry_id = ?, book_series = ?, book_no = ?, allotted_date = ?,
           allotted_to_user_id = ?, allotted_to_staff_id = ?, status = ?, isActive = ?, updatedBy = ?
       WHERE issue_id = ?`,
      [
        entryId,
        entry.book_series,
        Number(entry.book_no),
        payload.allottedDate,
        allotted.userId,
        allotted.staffId,
        payload.status,
        payload.status === 'Active' ? 1 : 0,
        request.user?.userId ?? null,
        issueId,
      ]
    );

    sendSuccess(response, { issueId }, 'TR book issue updated');
  })
);

router.delete(
  '/:issueId',
  asyncHandler(async (request, response) => {
    const issueId = Number(request.params.issueId);
    if (!Number.isInteger(issueId) || issueId < 1) {
      throw AppError.invalid('Invalid issueId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT issue_id FROM tblStaffTRBookIssue WHERE issue_id = ? AND isPublish = 1 LIMIT 1`,
      [issueId]
    );
    if (!rows[0]) throw AppError.notFound('TR book issue not found.');

    await pool.query(
      `UPDATE tblStaffTRBookIssue
       SET status = 'Deleted', isPublish = 0, isActive = 0, updatedBy = ?
       WHERE issue_id = ?`,
      [request.user?.userId ?? null, issueId]
    );

    sendNoData(response, { issueId }, 'TR book issue deleted');
  })
);

export default router;
