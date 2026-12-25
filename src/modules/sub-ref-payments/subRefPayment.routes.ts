/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the sub ref payment routes for the sub ref payments.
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
 * This function is used to define the numOrZero type.
*/
const numOrZero = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/*
 * This function is used to define the mapPayment type.
*/
const mapPayment = (row: RowDataPacket) => ({
  paymentId: Number(row.payment_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  refundId: row.refund_id != null ? Number(row.refund_id) : null,
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  subscriberName: row.subscriber_name ?? '',
  paymentSeries: row.payment_series ?? 'SREF',
  paymentNo: Number(row.payment_no ?? 0),
  paymentDate: row.payment_date ? String(row.payment_date).slice(0, 10) : null,
  accountId: row.account_id != null ? Number(row.account_id) : null,
  accountName: row.account_name ?? null,
  narration: row.narration ?? null,
  amount: Number(row.amount ?? 0),
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  memberAddress: row.member_address ?? null,
  payable: row.payable != null ? Number(row.payable) : null,
  paid: row.paid != null ? Number(row.paid) : null,
  netPayable: row.net_payable != null ? Number(row.net_payable) : null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const PAYMENT_SELECT = `
  SELECT p.*,
         b.branchName AS branch_name,
         g.group_code,
         g.group_name,
         rf.net_payable AS payable,
         (
           SELECT COALESCE(SUM(p2.amount), 0)
           FROM tblSubRefPayment p2
           WHERE p2.status = 'Active'
             AND (
               (p.refund_id IS NOT NULL AND p2.refund_id = p.refund_id)
               OR (
                 p.refund_id IS NULL
                 AND p2.group_id = p.group_id
                 AND p2.ticket_number = p.ticket_number
               )
             )
             AND p2.payment_id <> p.payment_id
         ) AS paid,
         GREATEST(
           COALESCE(rf.net_payable, 0) - (
             SELECT COALESCE(SUM(p2.amount), 0)
             FROM tblSubRefPayment p2
             WHERE p2.status = 'Active'
               AND (
                 (p.refund_id IS NOT NULL AND p2.refund_id = p.refund_id)
                 OR (
                   p.refund_id IS NULL
                   AND p2.group_id = p.group_id
                   AND p2.ticket_number = p.ticket_number
                 )
               )
               AND p2.payment_id <> p.payment_id
           ),
           0
         ) AS net_payable,
         (
           SELECT CONCAT_WS(', ',
             NULLIF(TRIM(ma.address_line1), ''),
             NULLIF(TRIM(ma.address_line2), ''),
             NULLIF(TRIM(ma.city), ''),
             NULLIF(TRIM(ma.district), ''),
             NULLIF(TRIM(ma.state), ''),
             NULLIF(TRIM(ma.pincode), '')
           )
           FROM tblMemberAddress ma
           INNER JOIN tblChitGroupMember gm2 ON gm2.member_id = ma.member_id
           WHERE gm2.group_member_id = p.group_member_id
           ORDER BY CASE
             WHEN LOWER(ma.address_type) = 'current' THEN 1
             WHEN LOWER(ma.address_type) = 'residential' THEN 2
             ELSE 3
           END, ma.address_id ASC
           LIMIT 1
         ) AS member_address
  FROM tblSubRefPayment p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
  LEFT JOIN tblSubscriptionRefund rf ON rf.refund_id = p.refund_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblSubRefPayment
     WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [refundRows] = await pool.query<RowDataPacket[]>(
    `SELECT r.*, g.group_code, g.group_name,
            (
              SELECT CONCAT_WS(', ',
                NULLIF(TRIM(ma.address_line1), ''),
                NULLIF(TRIM(ma.address_line2), ''),
                NULLIF(TRIM(ma.city), ''),
                NULLIF(TRIM(ma.district), ''),
                NULLIF(TRIM(ma.state), ''),
                NULLIF(TRIM(ma.pincode), '')
              )
              FROM tblMemberAddress ma
              INNER JOIN tblChitGroupMember gm2 ON gm2.member_id = ma.member_id
              WHERE gm2.group_member_id = r.group_member_id
              ORDER BY CASE
                WHEN LOWER(ma.address_type) = 'current' THEN 1
                WHEN LOWER(ma.address_type) = 'residential' THEN 2
                ELSE 3
              END, ma.address_id ASC
              LIMIT 1
            ) AS member_address
     FROM tblSubscriptionRefund r
     LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
     WHERE r.branch_id = ?
       AND r.group_id = ?
       AND r.ticket_number = ?
       AND r.status = 'Active'
       AND r.make_payment = 1
     ORDER BY r.refund_id DESC
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );

  const refund = refundRows[0];
  if (!refund) return null;

  const [paidRows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(amount), 0) AS paid
     FROM tblSubRefPayment
     WHERE status = 'Active' AND refund_id = ?`,
    [refund.refund_id]
  );
  const payable = Number(refund.net_payable ?? 0);
  const paid = Number(paidRows[0]?.paid ?? 0);

  return {
    refundId: Number(refund.refund_id),
    branchId: Number(refund.branch_id),
    groupId: Number(refund.group_id),
    groupCode: refund.group_code ?? null,
    groupName: refund.group_name ?? null,
    groupMemberId: refund.group_member_id != null ? Number(refund.group_member_id) : null,
    ticketNumber: refund.ticket_number ?? ticketNumber,
    subscriberName: refund.subscriber_name ?? '',
    memberAddress: refund.member_address ?? null,
    payable,
    paid,
    netPayable: Math.max(payable - paid, 0),
  };
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!branchId || !groupId || !ticketNumber) {
      throw AppError.validation('branchId, groupId and ticketNumber are required.');
    }
    const preview = await buildPreview(branchId, groupId, ticketNumber);
    if (!preview) {
      throw AppError.notFound('No payable subscription refund found for group/ticket.');
    }
    sendSuccess(response, preview);
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'SREF';
    if (!branchId) throw AppError.validation('branchId is required.');
    const paymentNo = await nextPaymentNo(branchId, series);
    sendSuccess(response, { paymentSeries: series, paymentNo });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = ["p.status = 'Active'"];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('p.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('p.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('p.payment_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('p.payment_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSubRefPayment p ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `${PAYMENT_SELECT}
       ${where}
       ORDER BY p.payment_date DESC, p.payment_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map(mapPayment);
    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No sub-ref payments found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const paymentId = Number(request.params.id);
    if (!Number.isInteger(paymentId) || paymentId < 1) throw AppError.invalid('Invalid payment id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${PAYMENT_SELECT} WHERE p.payment_id = ? LIMIT 1`,
      [paymentId]
    );
    if (!rows[0]) throw AppError.notFound('Sub-ref payment not found.');
    sendSuccess(response, mapPayment(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const paymentDate = emptyToNull(body.paymentDate);
    const amount = numOrZero(body.amount);
    const series = emptyToNull(body.paymentSeries) || 'SREF';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!paymentDate) throw AppError.validation('Transaction date is required.');
    if (amount <= 0) throw AppError.validation('Amount must be greater than zero.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    if (!preview) {
      throw AppError.validation('No payable subscription refund found for this group/ticket.');
    }

    let paymentNo = intOrNull(body.paymentNo);
    if (!paymentNo || paymentNo < 1) {
      paymentNo = await nextPaymentNo(branchId, series);
    }

    const accountId = intOrNull(body.accountId);
    let accountName = emptyToNull(body.accountName);
    if (accountId && !accountName) {
      const [accRows] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [accountId]
      );
      accountName = accRows[0]?.account_name ?? null;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSubRefPayment (
         branch_id, refund_id, group_id, group_member_id, ticket_number, subscriber_name,
         payment_series, payment_no, payment_date, account_id, account_name, narration,
         amount, cheque_number, cheque_date, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        preview.refundId,
        groupId,
        preview.groupMemberId,
        ticketNumber,
        emptyToNull(body.subscriberName) || preview.subscriberName,
        series,
        paymentNo,
        paymentDate,
        accountId,
        accountName,
        emptyToNull(body.narration),
        amount,
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('subRefPayment', Number(result.insertId));
    sendSuccess(
      response,
      { paymentId: result.insertId },
      'payment details is inserted successfully'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const paymentId = Number(request.params.id);
    if (!Number.isInteger(paymentId) || paymentId < 1) throw AppError.invalid('Invalid payment id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSubRefPayment WHERE payment_id = ? LIMIT 1`,
      [paymentId]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Sub-ref payment not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled payments cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const paymentDate = emptyToNull(body.paymentDate) || String(existing.payment_date).slice(0, 10);
    const amount = body.amount !== undefined ? numOrZero(body.amount) : Number(existing.amount);
    if (amount <= 0) throw AppError.validation('Amount must be greater than zero.');

    const accountId =
      body.accountId !== undefined ? intOrNull(body.accountId) : existing.account_id;
    let accountName =
      body.accountName !== undefined
        ? emptyToNull(body.accountName)
        : existing.account_name;
    if (accountId && body.accountId !== undefined && !accountName) {
      const [accRows] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [accountId]
      );
      accountName = accRows[0]?.account_name ?? null;
    }

    await pool.query(
      `UPDATE tblSubRefPayment SET
         payment_date = ?, account_id = ?, account_name = ?, narration = ?,
         amount = ?, cheque_number = ?, cheque_date = ?,
         subscriber_name = COALESCE(?, subscriber_name)
       WHERE payment_id = ?`,
      [
        paymentDate,
        accountId,
        accountName,
        emptyToNull(body.narration),
        amount,
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        emptyToNull(body.subscriberName),
        paymentId,
      ]
    );

    sendSuccess(response, { paymentId }, 'payment details is updated successfully');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const paymentId = Number(request.params.id);
    if (!Number.isInteger(paymentId) || paymentId < 1) throw AppError.invalid('Invalid payment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSubRefPayment SET status = 'Cancelled' WHERE payment_id = ? AND status = 'Active'`,
      [paymentId]
    );
    if (!result.affectedRows) throw AppError.notFound('Sub-ref payment not found or already cancelled.');
    sendSuccess(response, { paymentId, status: 'Cancelled' }, 'Payment deleted successfully');
  })
);

export default router;
