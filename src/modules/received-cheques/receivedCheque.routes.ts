/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the received cheque routes for the received cheques.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const CHEQUE_STATUSES = [
  'Pending',
  'Deposited',
  'Honored',
  'Returned',
  'Stopped',
  'Cancelled',
] as const;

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
 * This function is used to define the numOrZero type.
*/
const numOrZero = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/*
 * This function is used to define the mapLine type.
*/
const mapLine = (row: RowDataPacket) => ({
  receiptId: Number(row.receipt_id),
  receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  receiptNo:
    row.receipt_series && row.receipt_no
      ? `${row.receipt_series}/${row.receipt_no}`
      : row.receipt_no || row.receipt_series || null,
  chitRef:
    row.group_code && row.ticket_number
      ? `${row.group_code}-${row.ticket_number}`
      : row.group_code || row.ticket_number || null,
  subscription: Number(row.subscription_amount ?? row.receipt_amount ?? 0),
  others: Number(row.other_charges ?? 0) + Number(row.charges ?? 0),
  totalAmount: Number(row.receipt_amount ?? 0),
});

/*
 * This function is used to define the mapLookup type.
*/
const mapLookup = (header: RowDataPacket, lines: RowDataPacket[]) => ({
  branchId: Number(header.branch_id),
  branchName: header.branch_name ?? null,
  chequeNumber: header.cheque_number ?? '',
  chequeDate: header.cheque_date ? String(header.cheque_date).slice(0, 10) : null,
  chequeBank: header.cheque_bank ?? null,
  chequePlace: header.cheque_place ?? null,
  status: header.cheque_status || 'Pending',
  statusDate: header.cheque_status_date
    ? String(header.cheque_status_date).slice(0, 10)
    : null,
  depositedDate: header.cheque_deposited_date
    ? String(header.cheque_deposited_date).slice(0, 10)
    : null,
  bankCharges: Number(header.cheque_bank_charges ?? 0),
  prevStatus: header.cheque_prev_status ?? null,
  amount: lines.reduce((sum, row) => sum + Number(row.receipt_amount ?? 0), 0),
  lines: lines.map(mapLine),
});

router.use(requireAuthentication);

router.get(
  '/statuses',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, { statuses: [...CHEQUE_STATUSES] });
  })
);

router.get(
  '/lookup',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const chequeNumber = emptyToNull(request.query.chequeNumber);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNumber) throw AppError.validation('Cheque number is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT r.*,
              b.branchName AS branch_name,
              g.group_code,
              COALESCE(r.ticket_number, gm.ticket_number) AS ticket_number
       FROM tblReceipt r
       LEFT JOIN tblBranch b ON b.branchID = r.branch_id
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       WHERE r.branch_id = ?
         AND r.cheque_number = ?
         AND COALESCE(r.status, 'Active') <> 'Cancelled'
       ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
      [branchId, chequeNumber]
    );

    if (!rows.length) {
      throw AppError.notFound('Cheque not found for the selected branch.');
    }

    sendSuccess(response, mapLookup(rows[0], rows));
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const status = emptyToNull(request.query.status);

    const filters: string[] = [
      `r.cheque_number IS NOT NULL`,
      `TRIM(r.cheque_number) <> ''`,
      `COALESCE(r.status, 'Active') <> 'Cancelled'`,
    ];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('r.branch_id = ?');
      params.push(branchId);
    }
    if (dateFrom) {
      filters.push('COALESCE(r.cheque_date, r.receipt_date) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('COALESCE(r.cheque_date, r.receipt_date) <= ?');
      params.push(dateTo);
    }
    if (status) {
      filters.push(`COALESCE(NULLIF(r.cheque_status, ''), 'Pending') = ?`);
      params.push(status);
    }

    const where = `WHERE ${filters.join(' AND ')}`;

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM (
         SELECT r.branch_id, r.cheque_number
         FROM tblReceipt r
         ${where}
         GROUP BY r.branch_id, r.cheque_number
       ) x`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.branch_id,
         b.branchName AS branch_name,
         r.cheque_number,
         MIN(r.cheque_date) AS cheque_date,
         MAX(r.cheque_bank) AS cheque_bank,
         MAX(r.cheque_place) AS cheque_place,
         MAX(COALESCE(NULLIF(r.cheque_status, ''), 'Pending')) AS cheque_status,
         MAX(r.cheque_status_date) AS cheque_status_date,
         MAX(r.cheque_deposited_date) AS cheque_deposited_date,
         MAX(r.cheque_bank_charges) AS cheque_bank_charges,
         SUM(r.receipt_amount) AS amount,
         COUNT(*) AS receipt_count
       FROM tblReceipt r
       LEFT JOIN tblBranch b ON b.branchID = r.branch_id
       ${where}
       GROUP BY r.branch_id, b.branchName, r.cheque_number
       ORDER BY MAX(COALESCE(r.cheque_date, r.receipt_date)) DESC, r.cheque_number DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map((row) => ({
      branchId: Number(row.branch_id),
      branchName: row.branch_name ?? null,
      chequeNumber: row.cheque_number ?? '',
      chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
      chequeBank: row.cheque_bank ?? null,
      chequePlace: row.cheque_place ?? null,
      status: row.cheque_status || 'Pending',
      statusDate: row.cheque_status_date
        ? String(row.cheque_status_date).slice(0, 10)
        : null,
      depositedDate: row.cheque_deposited_date
        ? String(row.cheque_deposited_date).slice(0, 10)
        : null,
      bankCharges: Number(row.cheque_bank_charges ?? 0),
      amount: Number(row.amount ?? 0),
      receiptCount: Number(row.receipt_count ?? 0),
    }));

    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No received cheques found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.patch(
  '/update',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const chequeNumber = emptyToNull(body.chequeNumber);
    const status = emptyToNull(body.status);
    const statusDate = emptyToNull(body.statusDate) || new Date().toISOString().slice(0, 10);
    const bankCharges = numOrZero(body.bankCharges);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNumber) throw AppError.validation('Cheque number is required.');
    if (!status) throw AppError.validation('Status is required.');
    if (!CHEQUE_STATUSES.includes(status as (typeof CHEQUE_STATUSES)[number])) {
      throw AppError.validation('Invalid cheque status.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT receipt_id, cheque_status, cheque_deposited_date
       FROM tblReceipt
       WHERE branch_id = ? AND cheque_number = ? AND COALESCE(status, 'Active') <> 'Cancelled'`,
      [branchId, chequeNumber]
    );
    if (!existingRows.length) throw AppError.notFound('Cheque not found.');

    const prevStatus = existingRows[0].cheque_status || 'Pending';
    const depositedDate =
      status === 'Deposited'
        ? statusDate
        : existingRows[0].cheque_deposited_date
          ? String(existingRows[0].cheque_deposited_date).slice(0, 10)
          : null;

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblReceipt SET
         cheque_prev_status = ?,
         cheque_status = ?,
         cheque_status_date = ?,
         cheque_bank_charges = ?,
         cheque_deposited_date = ?
       WHERE branch_id = ?
         AND cheque_number = ?
         AND COALESCE(status, 'Active') <> 'Cancelled'`,
      [prevStatus, status, statusDate, bankCharges, depositedDate, branchId, chequeNumber]
    );

    sendSuccess(
      response,
      { branchId, chequeNumber, status, updated: result.affectedRows },
      'cheque updated successfully.'
    );
  })
);

router.patch(
  '/set-prev',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const chequeNumber = emptyToNull(body.chequeNumber);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNumber) throw AppError.validation('Cheque number is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT receipt_id, cheque_status, cheque_prev_status
       FROM tblReceipt
       WHERE branch_id = ? AND cheque_number = ? AND COALESCE(status, 'Active') <> 'Cancelled'
       LIMIT 1`,
      [branchId, chequeNumber]
    );
    if (!rows[0]) throw AppError.notFound('Cheque not found.');

    const prev = rows[0].cheque_prev_status || 'Pending';
    const current = rows[0].cheque_status || 'Pending';

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblReceipt SET
         cheque_prev_status = ?,
         cheque_status = ?,
         cheque_status_date = CURDATE()
       WHERE branch_id = ?
         AND cheque_number = ?
         AND COALESCE(status, 'Active') <> 'Cancelled'`,
      [current, prev, branchId, chequeNumber]
    );

    sendSuccess(
      response,
      { branchId, chequeNumber, status: prev, updated: result.affectedRows },
      'Cheque set to previous position.'
    );
  })
);

export default router;
