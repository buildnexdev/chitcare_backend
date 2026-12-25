/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the issued cheque routes for the issued cheques.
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

export const ISSUED_CHEQUE_STATUSES = [
  'To be deposited',
  'Post dated',
  'Deposited',
  'To be Cleared',
  'Cleared',
  'Returned',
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
 * This function is used to define the mapCheque type.
*/
const mapCheque = (row: RowDataPacket) => ({
  issuedChequeId: Number(row.issued_cheque_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  bankAccountId: row.bank_account_id != null ? Number(row.bank_account_id) : null,
  bankAccountName: row.bank_account_name ?? null,
  bankName: row.bank_name ?? null,
  placeName: row.place_name ?? null,
  subscriberName: row.subscriber_name ?? null,
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  ticketNumber: row.ticket_number ?? null,
  chequeNumber: row.cheque_number ?? '',
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  amount: Number(row.amount ?? 0),
  chequeStatus: row.cheque_status || 'To be deposited',
  statusDate: row.status_date ? String(row.status_date).slice(0, 10) : null,
  prevStatus: row.prev_status ?? null,
  remarks: row.remarks ?? null,
  recordStatus: (row.record_status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT c.*,
         b.branchName AS branch_name,
         g.group_code
  FROM tblIssuedCheque c
  LEFT JOIN tblBranch b ON b.branchID = c.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = c.group_id
`;

router.use(requireAuthentication);

router.get(
  '/statuses',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, { statuses: [...ISSUED_CHEQUE_STATUSES] });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const bankAccountId = intOrNull(request.query.bankAccountId);
    const bankName = emptyToNull(request.query.bankName);
    const placeName = emptyToNull(request.query.placeName);
    const subscriber = emptyToNull(request.query.subscriber);
    const chequeStatus = emptyToNull(request.query.chequeStatus);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`c.record_status = 'Active'`];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('c.branch_id = ?');
      params.push(branchId);
    }
    if (bankAccountId) {
      filters.push('c.bank_account_id = ?');
      params.push(bankAccountId);
    }
    if (bankName) {
      filters.push('c.bank_name LIKE ?');
      params.push(`%${bankName}%`);
    }
    if (placeName) {
      filters.push('c.place_name LIKE ?');
      params.push(`%${placeName}%`);
    }
    if (subscriber) {
      filters.push('c.subscriber_name LIKE ?');
      params.push(`%${subscriber}%`);
    }
    if (chequeStatus) {
      filters.push('c.cheque_status = ?');
      params.push(chequeStatus);
    }
    if (dateFrom) {
      filters.push('COALESCE(c.cheque_date, c.status_date) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('COALESCE(c.cheque_date, c.status_date) <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblIssuedCheque c ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL}
       ${where}
       ORDER BY COALESCE(c.cheque_date, c.created_at) DESC, c.issued_cheque_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map(mapCheque);
    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No issued cheques found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/by-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const chequeNumber = emptyToNull(request.query.chequeNumber);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNumber) throw AppError.validation('Cheque number is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL}
       WHERE c.branch_id = ? AND c.cheque_number = ? AND c.record_status = 'Active'
       LIMIT 1`,
      [branchId, chequeNumber]
    );
    if (!rows[0]) throw AppError.notFound('Issued cheque not found.');
    sendSuccess(response, mapCheque(rows[0]));
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid issued cheque id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE c.issued_cheque_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Issued cheque not found.');
    sendSuccess(response, mapCheque(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const chequeNumber = emptyToNull(body.chequeNumber);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNumber) throw AppError.validation('Cheque number is required.');

    const bankAccountId = intOrNull(body.bankAccountId);
    let bankAccountName = emptyToNull(body.bankAccountName);
    if (bankAccountId && !bankAccountName) {
      const [accRows] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [bankAccountId]
      );
      bankAccountName = accRows[0]?.account_name ?? null;
    }

    const chequeStatus = emptyToNull(body.chequeStatus) || 'To be deposited';
    if (
      !ISSUED_CHEQUE_STATUSES.includes(chequeStatus as (typeof ISSUED_CHEQUE_STATUSES)[number])
    ) {
      throw AppError.validation('Invalid cheque status.');
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblIssuedCheque (
           branch_id, bank_account_id, bank_account_name, bank_name, place_name,
           subscriber_name, group_id, ticket_number, cheque_number, cheque_date,
           amount, cheque_status, status_date, remarks, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          branchId,
          bankAccountId,
          bankAccountName,
          emptyToNull(body.bankName),
          emptyToNull(body.placeName),
          emptyToNull(body.subscriberName),
          intOrNull(body.groupId),
          emptyToNull(body.ticketNumber),
          chequeNumber,
          emptyToNull(body.chequeDate),
          numOrZero(body.amount),
          chequeStatus,
          emptyToNull(body.statusDate) || new Date().toISOString().slice(0, 10),
          emptyToNull(body.remarks),
          intOrNull(body.createdBy),
        ]
      );
      await stampUniqueCode('issuedCheque', Number(result.insertId));
      sendSuccess(
        response,
        { issuedChequeId: result.insertId },
        'Issued cheque inserted successfully.'
      );
    } catch (error: unknown) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') {
        throw AppError.validation('Cheque number already exists for this branch.');
      }
      throw error;
    }
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid issued cheque id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblIssuedCheque WHERE issued_cheque_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Issued cheque not found.');
    if (existing.record_status === 'Cancelled') {
      throw AppError.validation('Cancelled issued cheque cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const bankAccountId =
      body.bankAccountId !== undefined ? intOrNull(body.bankAccountId) : existing.bank_account_id;
    let bankAccountName =
      body.bankAccountName !== undefined
        ? emptyToNull(body.bankAccountName)
        : existing.bank_account_name;
    if (bankAccountId && body.bankAccountId !== undefined && !bankAccountName) {
      const [accRows] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [bankAccountId]
      );
      bankAccountName = accRows[0]?.account_name ?? null;
    }

    const nextStatus =
      emptyToNull(body.chequeStatus) || existing.cheque_status || 'To be deposited';
    if (
      !ISSUED_CHEQUE_STATUSES.includes(nextStatus as (typeof ISSUED_CHEQUE_STATUSES)[number])
    ) {
      throw AppError.validation('Invalid cheque status.');
    }

    const prevStatus =
      nextStatus !== existing.cheque_status
        ? existing.cheque_status
        : existing.prev_status;

    await pool.query(
      `UPDATE tblIssuedCheque SET
         bank_account_id = ?, bank_account_name = ?, bank_name = ?, place_name = ?,
         subscriber_name = ?, group_id = ?, ticket_number = ?, cheque_date = ?,
         amount = ?, cheque_status = ?, status_date = ?, prev_status = ?, remarks = ?
       WHERE issued_cheque_id = ?`,
      [
        bankAccountId,
        bankAccountName,
        body.bankName !== undefined ? emptyToNull(body.bankName) : existing.bank_name,
        body.placeName !== undefined ? emptyToNull(body.placeName) : existing.place_name,
        body.subscriberName !== undefined
          ? emptyToNull(body.subscriberName)
          : existing.subscriber_name,
        body.groupId !== undefined ? intOrNull(body.groupId) : existing.group_id,
        body.ticketNumber !== undefined
          ? emptyToNull(body.ticketNumber)
          : existing.ticket_number,
        body.chequeDate !== undefined ? emptyToNull(body.chequeDate) : existing.cheque_date,
        body.amount !== undefined ? numOrZero(body.amount) : Number(existing.amount ?? 0),
        nextStatus,
        emptyToNull(body.statusDate) ||
          existing.status_date ||
          new Date().toISOString().slice(0, 10),
        prevStatus,
        body.remarks !== undefined ? emptyToNull(body.remarks) : existing.remarks,
        id,
      ]
    );

    sendSuccess(response, { issuedChequeId: id }, 'Issued cheque updated successfully.');
  })
);

router.patch(
  '/update-status',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const chequeNumber = emptyToNull(body.chequeNumber);
    const chequeStatus = emptyToNull(body.chequeStatus);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNumber) throw AppError.validation('Cheque number is required.');
    if (!chequeStatus) throw AppError.validation('Status is required.');
    if (
      !ISSUED_CHEQUE_STATUSES.includes(chequeStatus as (typeof ISSUED_CHEQUE_STATUSES)[number])
    ) {
      throw AppError.validation('Invalid cheque status.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT issued_cheque_id, cheque_status
       FROM tblIssuedCheque
       WHERE branch_id = ? AND cheque_number = ? AND record_status = 'Active'
       LIMIT 1`,
      [branchId, chequeNumber]
    );
    if (!rows[0]) throw AppError.notFound('Issued cheque not found.');

    await pool.query(
      `UPDATE tblIssuedCheque SET
         prev_status = ?,
         cheque_status = ?,
         status_date = ?
       WHERE issued_cheque_id = ?`,
      [
        rows[0].cheque_status,
        chequeStatus,
        emptyToNull(body.statusDate) || new Date().toISOString().slice(0, 10),
        rows[0].issued_cheque_id,
      ]
    );

    sendSuccess(
      response,
      {
        issuedChequeId: Number(rows[0].issued_cheque_id),
        chequeNumber,
        chequeStatus,
      },
      'cheque status updated successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid issued cheque id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblIssuedCheque SET record_status = 'Cancelled'
       WHERE issued_cheque_id = ? AND record_status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Issued cheque not found.');
    sendSuccess(response, { issuedChequeId: id, status: 'Cancelled' });
  })
);

export default router;
