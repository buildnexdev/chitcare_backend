/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the receipt cancellation routes.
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

const CANCELLATION_REASONS = [
  'Wrong Amount',
  'Duplicate Receipt',
  'Wrong Subscriber',
  'Wrong Chit Group',
  'Payment Failed',
  'Data Entry Mistake',
  'Other',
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
 * This function is used to define the mapReceipt type.
*/
const mapReceipt = (row: RowDataPacket) => ({
  receiptId: Number(row.receipt_id),
  receiptNumber: row.receipt_number,
  receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  subscriberName: row.subscriber_name ?? '',
  subscriberCode: row.subscriber_code ?? '',
  chitGroupName: row.chit_group_name ?? '',
  ticketNumber: row.ticket_number ?? '',
  paymentMode: row.payment_mode ?? '',
  transactionReference: row.transaction_reference ?? '',
  receiptAmount: Number(row.receipt_amount ?? 0),
  status: row.status as 'Active' | 'Cancelled',
});

/*
 * This function is used to define the mapCancellation type.
*/
const mapCancellation = (row: RowDataPacket) => ({
  cancellationId: Number(row.cancellation_id),
  receiptId: row.receipt_id != null ? Number(row.receipt_id) : null,
  branchId: row.branch_id != null ? Number(row.branch_id) : null,
  branchName: row.branch_name ?? null,
  receiptNumber: row.receipt_number,
  receiptSeries: row.receipt_series ?? null,
  receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  subscriberName: row.subscriber_name ?? row.receipt_subscriber_name ?? '',
  groupCode: row.group_code ?? null,
  ticketNumber: row.ticket_number ?? null,
  mode: row.mode ?? null,
  receiptAmount: Number(row.receipt_amount ?? 0),
  cancellationDate: row.cancellation_date ? String(row.cancellation_date).slice(0, 10) : null,
  cancellationReason: row.cancellation_reason,
  additionalRemarks: row.additional_remarks ?? '',
  requestedBy: row.requested_by ? Number(row.requested_by) : null,
  requestedByName: row.requested_by_name ?? null,
  approvedBy: row.approved_by ? Number(row.approved_by) : null,
  approvedByName: row.approved_by_name ?? null,
  approvalStatus: row.approval_status,
  cancellationStatus: row.cancellation_status,
  createdAt: row.created_at ?? null,
});

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [employees] = await pool.query<RowDataPacket[]>(
      `SELECT UserId, FullName, firstName, lastName, employeeCode, IsActive
       FROM tblUser
       WHERE IsActive = 1
       ORDER BY FullName ASC, firstName ASC
       LIMIT 500`
    );

    sendSuccess(response, {
      cancellationReasons: CANCELLATION_REASONS,
      approvalStatuses: ['Pending', 'Approved', 'Rejected'],
      cancellationStatuses: ['Pending', 'Cancelled'],
      employees: employees.map((row) => ({
        userId: Number(row.UserId),
        fullName:
          row.FullName ||
          `${row.firstName ?? ''} ${row.lastName ?? ''}`.trim() ||
          row.employeeCode ||
          `User ${row.UserId}`,
        employeeCode: row.employeeCode ?? null,
      })),
    });
  })
);

router.get(
  '/receipts',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const filters = [`r.status = 'Active'`];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(r.receipt_number LIKE ? OR r.subscriber_name LIKE ? OR r.subscriber_code LIKE ? OR r.ticket_number LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReceipt r
       WHERE ${filters.join(' AND ')}
       ORDER BY r.receipt_date DESC, r.receipt_id DESC
       LIMIT 50`,
      params
    );

    const data = rows.map(mapReceipt);
    if (data.length === 0) {
      sendNoData(response, { data }, 'No receipts found');
      return;
    }
    sendSuccess(response, { data });
  })
);

router.get(
  '/receipts/:receiptId',
  asyncHandler(async (request, response) => {
    const receiptId = Number(request.params.receiptId);
    if (!Number.isInteger(receiptId) || receiptId < 1) throw AppError.invalid('Invalid receiptId.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReceipt WHERE receipt_id = ? LIMIT 1`,
      [receiptId]
    );
    if (!rows[0]) throw AppError.notFound('Receipt not found.');
    sendSuccess(response, mapReceipt(rows[0]));
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const groupCode = emptyToNull(request.query.groupCode);
    const mode = emptyToNull(request.query.mode);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const receiptSeries = emptyToNull(request.query.receiptSeries);
    const receiptNoFrom = emptyToNull(request.query.receiptNoFrom);
    const receiptNoTo = emptyToNull(request.query.receiptNoTo);
    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('c.branch_id = ?');
      params.push(branchId);
    }
    if (groupCode) {
      filters.push('c.group_code = ?');
      params.push(groupCode);
    }
    if (mode) {
      filters.push('c.mode = ?');
      params.push(mode);
    }
    if (dateFrom) {
      filters.push('COALESCE(c.receipt_date, c.cancellation_date) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('COALESCE(c.receipt_date, c.cancellation_date) <= ?');
      params.push(dateTo);
    }
    if (receiptSeries) {
      filters.push('c.receipt_series = ?');
      params.push(receiptSeries);
    }
    if (receiptNoFrom) {
      filters.push('CAST(c.receipt_number AS UNSIGNED) >= CAST(? AS UNSIGNED)');
      params.push(receiptNoFrom);
    }
    if (receiptNoTo) {
      filters.push('CAST(c.receipt_number AS UNSIGNED) <= CAST(? AS UNSIGNED)');
      params.push(receiptNoTo);
    }
    if (search) {
      filters.push(
        `(c.receipt_number LIKE ? OR COALESCE(c.subscriber_name, r.subscriber_name) LIKE ? OR c.cancellation_reason LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblReceiptCancellation c
       LEFT JOIN tblReceipt r ON r.receipt_id = c.receipt_id
       WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT c.*,
              COALESCE(c.receipt_date, r.receipt_date) AS receipt_date,
              COALESCE(c.subscriber_name, r.subscriber_name) AS subscriber_name,
              r.subscriber_name AS receipt_subscriber_name,
              b.branchName AS branch_name,
              req.FullName AS requested_by_name,
              appr.FullName AS approved_by_name
       FROM tblReceiptCancellation c
       LEFT JOIN tblReceipt r ON r.receipt_id = c.receipt_id
       LEFT JOIN tblBranch b ON b.branchID = c.branch_id
       LEFT JOIN tblUser req ON req.UserId = c.requested_by
       LEFT JOIN tblUser appr ON appr.UserId = c.approved_by
       WHERE ${where}
       ORDER BY c.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapCancellation),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No receipt cancellations found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const receiptId = intOrNull(body.receiptId);
    const branchId = intOrNull(body.branchId);
    const subscriberName = emptyToNull(body.subscriberName);
    const groupCode = emptyToNull(body.groupCode);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const mode = emptyToNull(body.mode) || 'Cash';
    const receiptSeries = emptyToNull(body.receiptSeries);
    const receiptNumber =
      emptyToNull(body.receiptNumber) ||
      emptyToNull(body.receiptNo) ||
      [receiptSeries, emptyToNull(body.receiptNo)].filter(Boolean).join('/') ||
      null;
    const receiptAmount = Number(body.receiptAmount ?? 0) || 0;
    const receiptDate = emptyToNull(body.receiptDate);
    const cancellationDate =
      emptyToNull(body.cancellationDate) || receiptDate || new Date().toISOString().slice(0, 10);
    const cancellationReason = emptyToNull(body.cancellationReason) || 'Other';
    const additionalRemarks = emptyToNull(body.additionalRemarks);
    const requestedBy = intOrNull(body.requestedBy) ?? request.user?.userId ?? null;
    const approvedBy = intOrNull(body.approvedBy);
    const approvalStatus = emptyToNull(body.approvalStatus) ?? 'Approved';
    const cancellationStatus = emptyToNull(body.cancellationStatus) ?? 'Cancelled';

    // Classic Utilities entry: manual cancel without selecting an existing receipt id.
    if (!receiptId) {
      if (!branchId) throw AppError.validation('Branch is required.');
      if (!subscriberName) throw AppError.validation('Subscriber is required.');
      if (!groupCode || !ticketNumber) {
        throw AppError.validation('Group and ticket number are required.');
      }
      if (!receiptNumber) throw AppError.validation('Receipt number is required.');
      if (!receiptAmount) throw AppError.validation('Receipt amount is required.');

      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblReceiptCancellation (
           receipt_id, branch_id, receipt_number, subscriber_name, group_code, ticket_number,
           mode, receipt_series, receipt_amount, receipt_date,
           cancellation_date, cancellation_reason, additional_remarks,
           requested_by, approved_by, approval_status, cancellation_status, created_by
         ) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          branchId,
          receiptNumber,
          subscriberName,
          groupCode,
          ticketNumber,
          mode,
          receiptSeries,
          receiptAmount,
          receiptDate,
          cancellationDate,
          cancellationReason,
          additionalRemarks,
          requestedBy,
          approvedBy,
          approvalStatus,
          cancellationStatus,
          request.user?.userId ?? null,
        ]
      );

      await stampUniqueCode('receiptCancellation', Number(result.insertId));
      sendSuccess(
        response,
        { cancellationId: Number(result.insertId) },
        'data saved successfully'
      );
      return;
    }

    if (!cancellationDate || !cancellationReason) {
      throw AppError.validation('Receipt, cancellation date and reason are required.');
    }
    if (
      !CANCELLATION_REASONS.includes(cancellationReason as (typeof CANCELLATION_REASONS)[number])
    ) {
      throw AppError.validation('Invalid cancellation reason.');
    }
    if (!['Pending', 'Approved', 'Rejected'].includes(approvalStatus)) {
      throw AppError.validation('Invalid approval status.');
    }
    if (!['Pending', 'Cancelled'].includes(cancellationStatus)) {
      throw AppError.validation('Invalid cancellation status.');
    }

    const [receiptRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReceipt WHERE receipt_id = ? LIMIT 1`,
      [receiptId]
    );
    if (!receiptRows[0]) throw AppError.notFound('Receipt not found.');
    if (receiptRows[0].status === 'Cancelled') {
      throw AppError.validation('Receipt is already cancelled.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblReceiptCancellation (
           receipt_id, branch_id, receipt_number, subscriber_name, group_code, ticket_number,
           mode, receipt_series, receipt_amount, receipt_date,
           cancellation_date, cancellation_reason, additional_remarks,
           requested_by, approved_by, approval_status, cancellation_status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          receiptId,
          branchId ?? receiptRows[0].branch_id ?? null,
          receiptRows[0].receipt_number,
          receiptRows[0].subscriber_name ?? null,
          receiptRows[0].chit_group_name ?? null,
          receiptRows[0].ticket_number ?? null,
          receiptRows[0].payment_mode ?? receiptRows[0].mode ?? null,
          receiptRows[0].receipt_series ?? null,
          Number(receiptRows[0].receipt_amount ?? 0),
          receiptRows[0].receipt_date
            ? String(receiptRows[0].receipt_date).slice(0, 10)
            : null,
          cancellationDate,
          cancellationReason,
          additionalRemarks,
          requestedBy,
          approvedBy,
          approvalStatus,
          cancellationStatus,
          request.user?.userId ?? null,
        ]
      );

      if (cancellationStatus === 'Cancelled' && approvalStatus === 'Approved') {
        await connection.query(
          `UPDATE tblReceipt SET status = 'Cancelled' WHERE receipt_id = ?`,
          [receiptId]
        );
      }

      await stampUniqueCode('receiptCancellation', Number(result.insertId), connection);
      await connection.commit();
      sendSuccess(
        response,
        { cancellationId: Number(result.insertId) },
        'data saved successfully'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
