/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the removal payment routes for the removal payments.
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
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  paymentId: Number(row.payment_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  removalId: row.removal_id != null ? Number(row.removal_id) : null,
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  cancelMember: row.cancel_member ?? '',
  paymentSeries: row.payment_series ?? 'CMP',
  paymentNo: Number(row.payment_no ?? 0),
  paymentDate: row.payment_date ? String(row.payment_date).slice(0, 10) : null,
  accountId: row.account_id != null ? Number(row.account_id) : null,
  accountName: row.account_name ?? null,
  boc: Number(row.boc ?? 0),
  inclCharges: Number(row.incl_charges ?? 0),
  forfeited: Number(row.forfeited ?? 0),
  amount: Number(row.amount ?? 0),
  narration: row.narration ?? null,
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  subscriptionPaid: Number(row.subscription_paid ?? 0),
  stampsOther: Number(row.stamps_other ?? 0),
  receiptAdjustment: Number(row.receipt_adjustment ?? 0),
  paidAmt: Number(row.paid_amt ?? 0),
  netPayable: Number(row.net_payable ?? 0),
  enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
  cancelledOn: row.cancelled_on ? String(row.cancelled_on).slice(0, 10) : null,
  memberAddress: row.member_address ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT p.*,
         b.branchName AS branch_name,
         g.group_code,
         g.group_name,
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
  FROM tblRemovalPayment p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblRemovalPayment WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the sumPriorPayments type.
*/
async function sumPriorPayments(
  removalId: number | null,
  groupId: number,
  ticketNumber: string,
  excludePaymentId?: number
) {
  const filters = [`status = 'Active'`, `group_id = ?`, `ticket_number = ?`];
  const params: Array<string | number> = [groupId, ticketNumber];
  if (removalId) {
    filters.push('removal_id = ?');
    params.push(removalId);
  }
  if (excludePaymentId) {
    filters.push('payment_id <> ?');
    params.push(excludePaymentId);
  }
  const [paidRows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(amount), 0) AS paid FROM tblRemovalPayment WHERE ${filters.join(' AND ')}`,
    params
  );
  return Number(paidRows[0]?.paid ?? 0);
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT r.removal_id, r.group_member_id, r.group_id, r.ticket_number, r.subscriber_name,
            r.removal_date, r.enrollment_date, r.subscription_amount, r.charges, r.boc, r.fortified,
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
     FROM tblMemberRemoval r
     WHERE r.status = 'Active' AND r.branch_id = ? AND r.group_id = ? AND r.ticket_number = ?
     ORDER BY r.removal_id DESC
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const removal = rows[0];
  if (!removal) return null;

  const removalId = Number(removal.removal_id);
  const subscriptionPaid = Number(removal.subscription_amount ?? 0);
  const boc = Number(removal.boc ?? 0);
  const inclCharges = Number(removal.charges ?? 0);
  const forfeited = Number(removal.fortified ?? 0);
  const stampsOther = 0;
  const receiptAdjustment = 0;
  const paidAmt = await sumPriorPayments(removalId, groupId, ticketNumber);

  const netPayable = Math.max(
    subscriptionPaid - boc - inclCharges - forfeited - receiptAdjustment - paidAmt,
    0
  );

  return {
    removalId,
    groupMemberId: Number(removal.group_member_id),
    ticketNumber: removal.ticket_number ?? ticketNumber,
    cancelMember: removal.subscriber_name ?? '',
    memberAddress: removal.member_address ?? null,
    enrollmentDate: removal.enrollment_date
      ? String(removal.enrollment_date).slice(0, 10)
      : null,
    cancelledOn: removal.removal_date ? String(removal.removal_date).slice(0, 10) : null,
    subscriptionPaid,
    boc,
    inclCharges,
    stampsOther,
    forfeited,
    receiptAdjustment,
    paidAmt,
    netPayable,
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
    if (!preview) throw AppError.notFound('Active member removal not found for group/ticket.');
    sendSuccess(response, preview);
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'CMP';
    if (!branchId) throw AppError.validation('branchId is required.');
    sendSuccess(response, { paymentSeries: series, paymentNo: await nextPaymentNo(branchId, series) });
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
    const filters: string[] = [`p.status = 'Active'`];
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
      `SELECT COUNT(*) AS total FROM tblRemovalPayment p ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY p.payment_date DESC, p.payment_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No removal payments found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE p.payment_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Removal payment not found.');
    sendSuccess(response, mapRow(rows[0]));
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
    const series = emptyToNull(body.paymentSeries) || 'CMP';
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!paymentDate) throw AppError.validation('Transaction date is required.');
    if (amount <= 0) throw AppError.validation('Amount must be greater than zero.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    let paymentNo = intOrNull(body.paymentNo);
    if (!paymentNo || paymentNo < 1) paymentNo = await nextPaymentNo(branchId, series);

    const accountId = intOrNull(body.accountId);
    let accountName = emptyToNull(body.accountName);
    if (accountId && !accountName) {
      const [acc] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [accountId]
      );
      accountName = acc[0]?.account_name ?? null;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblRemovalPayment (
         branch_id, removal_id, group_id, group_member_id, ticket_number, cancel_member,
         payment_series, payment_no, payment_date, account_id, account_name,
         boc, incl_charges, forfeited, amount, narration, cheque_number, cheque_date,
         subscription_paid, stamps_other, receipt_adjustment, paid_amt, net_payable,
         enrollment_date, cancelled_on, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        preview?.removalId ?? intOrNull(body.removalId),
        groupId,
        preview?.groupMemberId ?? intOrNull(body.groupMemberId),
        ticketNumber,
        emptyToNull(body.cancelMember) || preview?.cancelMember || null,
        series,
        paymentNo,
        paymentDate,
        accountId,
        accountName,
        numOrZero(body.boc ?? preview?.boc),
        numOrZero(body.inclCharges ?? preview?.inclCharges),
        numOrZero(body.forfeited ?? preview?.forfeited),
        amount,
        emptyToNull(body.narration),
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        numOrZero(body.subscriptionPaid ?? preview?.subscriptionPaid),
        numOrZero(body.stampsOther ?? preview?.stampsOther),
        numOrZero(body.receiptAdjustment ?? preview?.receiptAdjustment),
        numOrZero(body.paidAmt ?? preview?.paidAmt),
        numOrZero(body.netPayable ?? preview?.netPayable),
        emptyToNull(body.enrollmentDate) || preview?.enrollmentDate || null,
        emptyToNull(body.cancelledOn) || preview?.cancelledOn || null,
        intOrNull(body.createdBy),
      ]
    );
    await stampUniqueCode('removalPayment', Number(result.insertId));
    sendSuccess(response, { paymentId: result.insertId }, 'Payment details inserted successfully.');
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblRemovalPayment WHERE payment_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Removal payment not found.');
    if (existing.status === 'Cancelled') throw AppError.validation('Cancelled payment cannot be edited.');

    const body = (request.body ?? {}) as Record<string, unknown>;
    const accountId =
      body.accountId !== undefined ? intOrNull(body.accountId) : existing.account_id;
    let accountName =
      body.accountName !== undefined ? emptyToNull(body.accountName) : existing.account_name;
    if (accountId && body.accountId !== undefined && !accountName) {
      const [acc] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [accountId]
      );
      accountName = acc[0]?.account_name ?? null;
    }

    await pool.query(
      `UPDATE tblRemovalPayment SET
         payment_date = ?, account_id = ?, account_name = ?, narration = ?, amount = ?,
         cheque_number = ?, cheque_date = ?, cancel_member = COALESCE(?, cancel_member),
         boc = ?, incl_charges = ?, forfeited = ?, subscription_paid = ?,
         stamps_other = ?, receipt_adjustment = ?, paid_amt = ?, net_payable = ?,
         enrollment_date = COALESCE(?, enrollment_date), cancelled_on = COALESCE(?, cancelled_on)
       WHERE payment_id = ?`,
      [
        emptyToNull(body.paymentDate) || String(existing.payment_date).slice(0, 10),
        accountId,
        accountName,
        emptyToNull(body.narration),
        body.amount !== undefined ? numOrZero(body.amount) : Number(existing.amount),
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        emptyToNull(body.cancelMember),
        body.boc !== undefined ? numOrZero(body.boc) : Number(existing.boc ?? 0),
        body.inclCharges !== undefined
          ? numOrZero(body.inclCharges)
          : Number(existing.incl_charges ?? 0),
        body.forfeited !== undefined ? numOrZero(body.forfeited) : Number(existing.forfeited ?? 0),
        body.subscriptionPaid !== undefined
          ? numOrZero(body.subscriptionPaid)
          : Number(existing.subscription_paid ?? 0),
        body.stampsOther !== undefined
          ? numOrZero(body.stampsOther)
          : Number(existing.stamps_other ?? 0),
        body.receiptAdjustment !== undefined
          ? numOrZero(body.receiptAdjustment)
          : Number(existing.receipt_adjustment ?? 0),
        body.paidAmt !== undefined ? numOrZero(body.paidAmt) : Number(existing.paid_amt ?? 0),
        body.netPayable !== undefined
          ? numOrZero(body.netPayable)
          : Number(existing.net_payable ?? 0),
        emptyToNull(body.enrollmentDate),
        emptyToNull(body.cancelledOn),
        id,
      ]
    );
    sendSuccess(response, { paymentId: id }, 'Removal payment updated successfully');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblRemovalPayment SET status = 'Cancelled' WHERE payment_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Removal payment not found.');
    sendSuccess(response, { paymentId: id, status: 'Cancelled' });
  })
);

export default router;