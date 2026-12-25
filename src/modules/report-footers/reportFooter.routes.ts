/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the report footer routes for the report footers.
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
 * This function is used to define the columnValues type.
*/
const columnValues = (body: Record<string, unknown>) =>
  [
    emptyToNull(body.column1),
    emptyToNull(body.column2),
    emptyToNull(body.column3),
    emptyToNull(body.column4),
    emptyToNull(body.column5),
    emptyToNull(body.column6),
  ] as Array<string | null>;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  footerId: Number(row.footer_id),
  column1: row.column1 ?? '',
  column2: row.column2 ?? '',
  column3: row.column3 ?? '',
  column4: row.column4 ?? '',
  column5: row.column5 ?? '',
  column6: row.column6 ?? '',
  status: row.status as 'Active' | 'Cancelled',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

/*
 * This function is used to define the duplicateExists type.
*/
const duplicateExists = async (
  columns: Array<string | null>,
  excludeFooterId?: number
) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT footer_id FROM tblReportFooter
     WHERE status = 'Active'
       AND COALESCE(column1, '') = COALESCE(?, '')
       AND COALESCE(column2, '') = COALESCE(?, '')
       AND COALESCE(column3, '') = COALESCE(?, '')
       AND COALESCE(column4, '') = COALESCE(?, '')
       AND COALESCE(column5, '') = COALESCE(?, '')
       AND COALESCE(column6, '') = COALESCE(?, '')
       ${excludeFooterId ? 'AND footer_id <> ?' : ''}
     LIMIT 1`,
    excludeFooterId ? [...columns, excludeFooterId] : columns
  );
  return Boolean(rows[0]);
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblReportFooter WHERE status = 'Active'`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReportFooter
       WHERE status = 'Active'
       ORDER BY footer_id DESC
       LIMIT ? OFFSET ?`,
      [pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No report footers found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:footerId',
  asyncHandler(async (request, response) => {
    const footerId = Number(request.params.footerId);
    if (!Number.isInteger(footerId) || footerId < 1) {
      throw AppError.invalid('Invalid footerId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReportFooter WHERE footer_id = ? LIMIT 1`,
      [footerId]
    );
    if (!rows[0] || rows[0].status === 'Cancelled') {
      throw AppError.notFound('Report footer not found.');
    }

    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const columns = columnValues(body);

    if (await duplicateExists(columns)) {
      throw AppError.exists('A footer with the same column values already exists.');
    }

    const authUser = (request as { user?: { userId?: number } }).user;
    const createdBy = authUser?.userId ? Number(authUser.userId) : null;

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblReportFooter
         (column1, column2, column3, column4, column5, column6, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [...columns, createdBy]
    );

    await stampUniqueCode('footer', Number(result.insertId));
    sendSuccess(response, { footerId: Number(result.insertId) }, 'Footer saved successfully.');
  })
);

router.put(
  '/:footerId',
  asyncHandler(async (request, response) => {
    const footerId = Number(request.params.footerId);
    if (!Number.isInteger(footerId) || footerId < 1) {
      throw AppError.invalid('Invalid footerId.');
    }

    const body = request.body ?? {};
    const columns = columnValues(body);

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT footer_id FROM tblReportFooter WHERE footer_id = ? AND status = 'Active' LIMIT 1`,
      [footerId]
    );
    if (!existingRows[0]) throw AppError.notFound('Report footer not found.');

    if (await duplicateExists(columns, footerId)) {
      throw AppError.exists('A footer with the same column values already exists.');
    }

    await pool.query(
      `UPDATE tblReportFooter
       SET column1 = ?, column2 = ?, column3 = ?, column4 = ?, column5 = ?, column6 = ?
       WHERE footer_id = ?`,
      [...columns, footerId]
    );

    sendSuccess(response, { footerId }, 'Footer updated successfully.');
  })
);

router.delete(
  '/:footerId',
  asyncHandler(async (request, response) => {
    const footerId = Number(request.params.footerId);
    if (!Number.isInteger(footerId) || footerId < 1) {
      throw AppError.invalid('Invalid footerId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblReportFooter SET status = 'Cancelled' WHERE footer_id = ? AND status = 'Active'`,
      [footerId]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Active report footer not found.');

    sendSuccess(response, { footerId, status: 'Cancelled' }, 'Footer deleted successfully.');
  })
);

export default router;