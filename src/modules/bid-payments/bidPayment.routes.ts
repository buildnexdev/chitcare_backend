/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the bid payment routes for the bid payments.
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
 * This function is used to define the memberNameExpr type.
*/
const memberNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.member_name), ''), CONCAT('Member #', ${alias}.member_id))`;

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
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  paidTo: row.paid_to ?? '',
  paymentSeries: row.payment_series ?? 'BPY',
  paymentNo: Number(row.payment_no ?? 0),
  paymentDate: row.payment_date ? String(row.payment_date).slice(0, 10) : null,
  accountId: row.account_id != null ? Number(row.account_id) : null,
  accountName: row.account_name ?? null,
  narration: row.narration ?? null,
  amount: Number(row.amount ?? 0),
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  auctionEntryId: row.auction_entry_id != null ? Number(row.auction_entry_id) : null,
  adjTo: row.adj_to ?? null,
  chitAmount: Number(row.chit_amount ?? 0),
  companyCommission: Number(row.company_commission ?? 0),
  bidAmount: Number(row.bid_amount ?? 0),
  bidPayable: Number(row.bid_payable ?? 0),
  bpAdj: Number(row.bp_adj ?? 0),
  bidAdvAdj: Number(row.bid_adv_adj ?? 0),
  paidAmt: Number(row.paid_amt ?? 0),
  netPayable: Number(row.net_payable ?? 0),
  currentInstallment: row.current_installment ?? null,
  defaultsCount: Number(row.defaults_count ?? 0),
  paidUpTo: row.paid_up_to ?? null,
  auctionOn: row.auction_on ? String(row.auction_on).slice(0, 10) : null,
  instMonthYear: row.inst_month_year ?? null,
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
  FROM tblBidPayment p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblBidPayment WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.group_member_id, gm.ticket_number, gm.enrollment_date, gm.subscription_amount,
            ${memberNameExpr('m')} AS paid_to, g.branch_id, g.group_code, g.group_name,
            f.total_chit_value, f.foreman_commission, f.monthly_subscription_amount,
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
              WHERE ma.member_id = m.member_id
              ORDER BY CASE
                WHEN LOWER(ma.address_type) = 'current' THEN 1
                WHEN LOWER(ma.address_type) = 'residential' THEN 2
                ELSE 3
              END, ma.address_id ASC
              LIMIT 1
            ) AS member_address
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE g.branch_id = ? AND gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const member = memberRows[0];
  if (!member) return null;

  const [auctionRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblAuctionEntry
     WHERE branch_id = ? AND group_id = ? AND ticket_number = ? AND status = 'Active'
     ORDER BY auction_date DESC, auction_entry_id DESC LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const auction = auctionRows[0];

  const [paidRows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(amount), 0) AS paid
     FROM tblBidPayment
     WHERE status = 'Active' AND branch_id = ? AND group_id = ? AND ticket_number = ?`,
    [branchId, groupId, ticketNumber]
  );

  const chitAmount = Number(auction?.chit_value ?? member.total_chit_value ?? 0);
  const companyCommission = Number(auction?.company_commission ?? member.foreman_commission ?? 0);
  const bidAmount = Number(auction?.bid_amount ?? 0);
  const bidPayable =
    auction?.bid_payable != null
      ? Number(auction.bid_payable)
      : Math.max(chitAmount - bidAmount - companyCommission, 0);
  const paidAmt = Number(paidRows[0]?.paid ?? 0);
  const bpAdj = 0;
  const bidAdvAdj = 0;
  const netPayable = Math.max(bidPayable - bpAdj - bidAdvAdj - paidAmt, 0);

  return {
    groupMemberId: Number(member.group_member_id),
    ticketNumber: member.ticket_number ?? ticketNumber,
    paidTo: member.paid_to ?? '',
    memberAddress: member.member_address ?? null,
    groupCode: member.group_code ?? null,
    groupName: member.group_name ?? null,
    auctionEntryId: auction ? Number(auction.auction_entry_id) : null,
    auctionOn: auction?.auction_date ? String(auction.auction_date).slice(0, 10) : null,
    instMonthYear: auction?.auction_date
      ? new Date(String(auction.auction_date)).toLocaleString('en-GB', {
          month: 'short',
          year: 'numeric',
        })
      : null,
    currentInstallment: auction ? String(auction.installment_no ?? auction.auction_no ?? '') : null,
    defaultsCount: 0,
    paidUpTo: null,
    chitAmount,
    companyCommission,
    bidAmount,
    bidPayable,
    bpAdj,
    bidAdvAdj,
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
    if (!preview) throw AppError.notFound('Subscriber not found for group/ticket.');
    sendSuccess(response, preview);
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'BPY';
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
      `SELECT COUNT(*) AS total FROM tblBidPayment p ${where}`,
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
      sendNoData(response, { data, page, pageSize, total }, 'No bid payments found');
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
    if (!rows[0]) throw AppError.notFound('Bid payment not found.');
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
    const series = emptyToNull(body.paymentSeries) || 'BPY';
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
      `INSERT INTO tblBidPayment (
         branch_id, group_id, group_member_id, ticket_number, paid_to,
         payment_series, payment_no, payment_date, account_id, account_name, narration,
         amount, cheque_number, cheque_date, auction_entry_id, adj_to,
         chit_amount, company_commission, bid_amount, bid_payable, bp_adj, bid_adv_adj,
         paid_amt, net_payable, current_installment, defaults_count, paid_up_to,
         auction_on, inst_month_year, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        groupId,
        preview?.groupMemberId ?? intOrNull(body.groupMemberId),
        ticketNumber,
        emptyToNull(body.paidTo) || preview?.paidTo || null,
        series,
        paymentNo,
        paymentDate,
        accountId,
        accountName,
        emptyToNull(body.narration),
        amount,
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        preview?.auctionEntryId ?? intOrNull(body.auctionEntryId),
        emptyToNull(body.adjTo),
        numOrZero(body.chitAmount ?? preview?.chitAmount),
        numOrZero(body.companyCommission ?? preview?.companyCommission),
        numOrZero(body.bidAmount ?? preview?.bidAmount),
        numOrZero(body.bidPayable ?? preview?.bidPayable),
        numOrZero(body.bpAdj ?? preview?.bpAdj),
        numOrZero(body.bidAdvAdj ?? preview?.bidAdvAdj),
        numOrZero(body.paidAmt ?? preview?.paidAmt),
        numOrZero(body.netPayable ?? preview?.netPayable),
        emptyToNull(body.currentInstallment) || preview?.currentInstallment || null,
        intOrNull(body.defaultsCount) ?? preview?.defaultsCount ?? 0,
        emptyToNull(body.paidUpTo) || preview?.paidUpTo || null,
        emptyToNull(body.auctionOn) || preview?.auctionOn || null,
        emptyToNull(body.instMonthYear) || preview?.instMonthYear || null,
        intOrNull(body.createdBy),
      ]
    );
    await stampUniqueCode('bidPayment', Number(result.insertId));
    sendSuccess(response, { paymentId: result.insertId }, 'Bid amount paid successfully');
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblBidPayment WHERE payment_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Bid payment not found.');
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
      `UPDATE tblBidPayment SET
         payment_date = ?, account_id = ?, account_name = ?, narration = ?, amount = ?,
         cheque_number = ?, cheque_date = ?, adj_to = ?, paid_to = COALESCE(?, paid_to),
         bp_adj = ?, bid_adv_adj = ?, paid_amt = ?, net_payable = ?
       WHERE payment_id = ?`,
      [
        emptyToNull(body.paymentDate) || String(existing.payment_date).slice(0, 10),
        accountId,
        accountName,
        emptyToNull(body.narration),
        body.amount !== undefined ? numOrZero(body.amount) : Number(existing.amount),
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        emptyToNull(body.adjTo),
        emptyToNull(body.paidTo),
        body.bpAdj !== undefined ? numOrZero(body.bpAdj) : Number(existing.bp_adj ?? 0),
        body.bidAdvAdj !== undefined ? numOrZero(body.bidAdvAdj) : Number(existing.bid_adv_adj ?? 0),
        body.paidAmt !== undefined ? numOrZero(body.paidAmt) : Number(existing.paid_amt ?? 0),
        body.netPayable !== undefined ? numOrZero(body.netPayable) : Number(existing.net_payable ?? 0),
        id,
      ]
    );
    sendSuccess(response, { paymentId: id }, 'Bid payment updated successfully');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblBidPayment SET status = 'Cancelled' WHERE payment_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Bid payment not found.');
    sendSuccess(response, { paymentId: id, status: 'Cancelled' });
  })
);

export default router;
