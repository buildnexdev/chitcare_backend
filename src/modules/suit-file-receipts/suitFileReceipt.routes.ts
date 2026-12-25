/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file receipt routes for the suit file receipts.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';
import { memberAddressSubquery } from '../suite-file/suitFilePreview.helper';

const router = Router();

const RECEIPT_MODES = ['Cash', 'DD/Cheque', 'RTGS/NEFT', 'Transfer', 'Adjustment'] as const;
const CHEQUE_MODES = new Set(['DD/Cheque', 'RTGS/NEFT']);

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
 * This function is used to define the bool01 type.
*/
const bool01 = (value: unknown) => {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  return 0;
};

/*
 * This function is used to define the round2 type.
*/
const round2 = (n: number) => Math.round(n * 100) / 100;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  receiptId: Number(row.receipt_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  collectionBranchId: row.collection_branch_id != null ? Number(row.collection_branch_id) : null,
  collectionBranchName: row.collection_branch_name ?? null,
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  ticketNumber: row.ticket_number ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  mode: row.mode ?? 'Cash',
  trNo: row.tr_no ?? null,
  trDate: row.tr_date ? String(row.tr_date).slice(0, 10) : null,
  subscriberName: row.subscriber_name ?? null,
  receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  receiptSeries: row.receipt_series ?? null,
  receiptNo: row.receipt_no ?? null,
  debitTo: row.debit_to ?? null,
  adjustedFrom: row.adjusted_from ?? null,
  receiptAmount: Number(row.receipt_amount ?? 0),
  onAccount: Number(row.on_account ?? 0),
  totalCharges: Number(row.total_charges ?? 0),
  reasons: row.reasons ?? null,
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  chequeBank: row.cheque_bank ?? null,
  chequePlace: row.cheque_place ?? null,
  nonLocal: Boolean(row.non_local),
  sameCheque: Boolean(row.same_cheque),
  payable: Number(row.payable ?? 0),
  paid: Number(row.paid ?? 0),
  paidUpto: row.paid_upto ?? null,
  lpDate: row.lp_date ? String(row.lp_date).slice(0, 10) : null,
  lateAtCr: Number(row.late_at_cr ?? 0),
  netDue: Number(row.net_due ?? 0),
  penalty: Number(row.penalty ?? 0),
  dfd: Number(row.dfd ?? 0),
  charge1Type: row.charge1_type ?? null,
  charge1Amount: Number(row.charge1_amount ?? 0),
  charge2Type: row.charge2_type ?? null,
  charge2Amount: Number(row.charge2_amount ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT r.*,
         b.branchName AS branch_name,
         cb.branchName AS collection_branch_name,
         g.group_code,
         g.group_name
  FROM tblSuitFileReceipt r
  LEFT JOIN tblBranch b ON b.branchID = r.branch_id
  LEFT JOIN tblBranch cb ON cb.branchID = r.collection_branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
`;

/*
 * This function is used to define the buildMemberFinancePreview type.
*/
async function buildMemberFinancePreview(groupMemberId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number,
            m.member_code,
            COALESCE(NULLIF(TRIM(m.member_name), ''), CONCAT('Member #', m.member_id)) AS subscriber_name,
            g.group_code, g.group_name, f.chit_duration_months,
            f.monthly_subscription_amount,
            f.late_payment_penalty,
            gm.enrollment_date, g.group_start_date,
            ${memberAddressSubquery('m')} AS member_address
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE gm.group_member_id = ?
     LIMIT 1`,
    [groupMemberId]
  );
  if (!rows[0]) return null;
  const row = rows[0];
  const months = Number(row.chit_duration_months ?? 0) || 0;
  const monthly = Number(row.monthly_subscription_amount ?? 0);
  const payable = round2(monthly * (months || 1));
  const paid = 0;
  const netDue = round2(Math.max(0, payable - paid));
  return {
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    memberId: Number(row.member_id),
    ticketNumber: row.ticket_number ? String(row.ticket_number) : null,
    subscriberName: String(row.subscriber_name || ''),
    subscriberCode: row.member_code ? String(row.member_code) : null,
    memberAddress: row.member_address ? String(row.member_address) : null,
    chitGroupCode: row.group_code ? String(row.group_code) : null,
    chitGroupName: row.group_name ? String(row.group_name) : null,
    payable,
    paid,
    paidUpto: null as string | null,
    lateAtCr: 0,
    netDue,
    penalty: Number(row.late_payment_penalty ?? 0),
  };
}

/*
 * This function is used to define the resolveGroupMemberId type.
*/
async function resolveGroupMemberId(groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT group_member_id FROM tblChitGroupMember
     WHERE group_id = ? AND ticket_number = ?
     LIMIT 1`,
    [groupId, ticketNumber]
  );
  return rows[0] ? Number(rows[0].group_member_id) : null;
}

/*
 * This function is used to define the fetchSettlementAmount type.
*/
async function fetchSettlementAmount(suitFileId: number | null) {
  if (!suitFileId) return null;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT settle_amount FROM tblSuitFileSettlement
       WHERE suit_file_id = ? AND status = 'Active'
       ORDER BY settlement_id DESC LIMIT 1`,
      [suitFileId]
    );
    if (!rows[0]) return null;
    return Number(rows[0].settle_amount ?? 0);
  } catch {
    return null;
  }
}

router.use(requireAuthentication);

router.get(
  '/modes',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, [...RECEIPT_MODES]);
  })
);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!groupId) throw AppError.validation('groupId is required.');
    if (!ticketNumber) throw AppError.validation('ticketNumber is required.');

    const groupMemberId = await resolveGroupMemberId(groupId, ticketNumber);
    if (!groupMemberId) throw AppError.notFound('Subscriber not found for group and ticket.');

    const finance = await buildMemberFinancePreview(groupMemberId);
    if (!finance) throw AppError.notFound('Subscriber not found.');

    const [sfRows] = await pool.query<RowDataPacket[]>(
      `SELECT suit_file_id FROM tblSuitFile
       WHERE branch_id = ? AND chit_group_id = ? AND group_member_id = ? AND status = 'Active'
       LIMIT 1`,
      [branchId, groupId, groupMemberId]
    );
    const suitFileId = sfRows[0] ? Number(sfRows[0].suit_file_id) : null;
    const settlementAmount = await fetchSettlementAmount(suitFileId);

    let payable = finance.payable;
    let paid = finance.paid;
    let netDue = finance.netDue;
    if (settlementAmount != null && settlementAmount > 0) {
      paid = round2(settlementAmount);
      netDue = round2(Math.max(0, payable - paid));
    }

    sendSuccess(response, {
      ...finance,
      branchId,
      suitFileId,
      settlementAmount,
      payable,
      paid,
      netDue,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const chitGroupId = intOrNull(request.query.chitGroupId);
    const mode = emptyToNull(request.query.mode);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const receiptSeries = emptyToNull(request.query.receiptSeries);
    const receiptNoFrom = emptyToNull(request.query.receiptNoFrom);
    const receiptNoTo = emptyToNull(request.query.receiptNoTo);

    const filters: string[] = [`r.status <> 'Cancelled'`];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('r.branch_id = ?');
      params.push(branchId);
    }
    if (chitGroupId) {
      filters.push('r.group_id = ?');
      params.push(chitGroupId);
    }
    if (mode) {
      filters.push('r.mode = ?');
      params.push(mode);
    }
    if (dateFrom) {
      filters.push('r.receipt_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('r.receipt_date <= ?');
      params.push(dateTo);
    }
    if (receiptSeries) {
      filters.push('r.receipt_series = ?');
      params.push(receiptSeries);
    }
    if (receiptNoFrom) {
      filters.push('CAST(r.receipt_no AS UNSIGNED) >= CAST(? AS UNSIGNED)');
      params.push(receiptNoFrom);
    }
    if (receiptNoTo) {
      filters.push('CAST(r.receipt_no AS UNSIGNED) <= CAST(? AS UNSIGNED)');
      params.push(receiptNoTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileReceipt r ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY r.receipt_date DESC, r.receipt_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No suit file receipts found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid receipt id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE r.receipt_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Suit file receipt not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

/*
 * This function is used to define the receiptInsertParams type.
*/
function receiptInsertParams(body: Record<string, unknown>) {
  const charge1 = numOrZero(body.charge1Amount);
  const charge2 = numOrZero(body.charge2Amount);
  const totalCharges =
    body.totalCharges !== undefined
      ? numOrZero(body.totalCharges)
      : round2(charge1 + charge2 + numOrZero(body.penalty));
  return {
    totalCharges,
    charge1,
    charge2,
  };
}

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const receiptDate = emptyToNull(body.receiptDate);
    const mode = emptyToNull(body.mode) || 'Cash';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!receiptDate) throw AppError.validation('Receipt date is required.');

    const { totalCharges, charge1, charge2 } = receiptInsertParams(body);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileReceipt (
         branch_id, collection_branch_id, group_id, ticket_number, group_member_id,
         mode, tr_no, tr_date, subscriber_name, receipt_date, receipt_series, receipt_no,
         debit_to, adjusted_from, receipt_amount, on_account, total_charges, reasons,
         cheque_number, cheque_date, cheque_bank, cheque_place, non_local, same_cheque,
         payable, paid, paid_upto, lp_date, late_at_cr, net_due, penalty, dfd,
         charge1_type, charge1_amount, charge2_type, charge2_amount,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        intOrNull(body.collectionBranchId) ?? branchId,
        intOrNull(body.groupId),
        emptyToNull(body.ticketNumber),
        intOrNull(body.groupMemberId),
        mode,
        emptyToNull(body.trNo),
        emptyToNull(body.trDate),
        emptyToNull(body.subscriberName),
        receiptDate,
        emptyToNull(body.receiptSeries),
        emptyToNull(body.receiptNo),
        emptyToNull(body.debitTo),
        emptyToNull(body.adjustedFrom),
        numOrZero(body.receiptAmount),
        numOrZero(body.onAccount),
        totalCharges,
        emptyToNull(body.reasons),
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequeNumber) : null,
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequeDate) : null,
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequeBank) : null,
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequePlace) : null,
        bool01(body.nonLocal),
        bool01(body.sameCheque),
        numOrZero(body.payable),
        numOrZero(body.paid),
        emptyToNull(body.paidUpto),
        emptyToNull(body.lpDate),
        numOrZero(body.lateAtCr),
        numOrZero(body.netDue),
        numOrZero(body.penalty),
        numOrZero(body.dfd),
        emptyToNull(body.charge1Type),
        charge1,
        emptyToNull(body.charge2Type),
        charge2,
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitReceipt', Number(result.insertId));
    sendSuccess(
      response,
      { receiptId: result.insertId },
      'information is stored successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid receipt id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileReceipt WHERE receipt_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Suit file receipt not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled receipt cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const mode = emptyToNull(body.mode) || String(existing.mode);
    const { totalCharges, charge1, charge2 } = receiptInsertParams(body);

    await pool.query(
      `UPDATE tblSuitFileReceipt SET
         collection_branch_id = ?, group_id = ?, ticket_number = ?, group_member_id = ?,
         mode = ?, tr_no = ?, tr_date = ?, subscriber_name = ?, receipt_date = ?,
         receipt_series = ?, receipt_no = ?, debit_to = ?, adjusted_from = ?,
         receipt_amount = ?, on_account = ?, total_charges = ?, reasons = ?,
         cheque_number = ?, cheque_date = ?, cheque_bank = ?, cheque_place = ?,
         non_local = ?, same_cheque = ?,
         payable = ?, paid = ?, paid_upto = ?, lp_date = ?, late_at_cr = ?, net_due = ?,
         penalty = ?, dfd = ?,
         charge1_type = ?, charge1_amount = ?, charge2_type = ?, charge2_amount = ?
       WHERE receipt_id = ?`,
      [
        intOrNull(body.collectionBranchId) ?? existing.collection_branch_id,
        intOrNull(body.groupId) ?? existing.group_id,
        emptyToNull(body.ticketNumber) ?? existing.ticket_number,
        intOrNull(body.groupMemberId) ?? existing.group_member_id,
        mode,
        emptyToNull(body.trNo),
        emptyToNull(body.trDate),
        emptyToNull(body.subscriberName),
        emptyToNull(body.receiptDate) || String(existing.receipt_date).slice(0, 10),
        emptyToNull(body.receiptSeries),
        emptyToNull(body.receiptNo),
        emptyToNull(body.debitTo),
        emptyToNull(body.adjustedFrom),
        numOrZero(body.receiptAmount),
        numOrZero(body.onAccount),
        totalCharges,
        emptyToNull(body.reasons),
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequeNumber) : null,
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequeDate) : null,
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequeBank) : null,
        CHEQUE_MODES.has(mode) ? emptyToNull(body.chequePlace) : null,
        bool01(body.nonLocal),
        bool01(body.sameCheque),
        numOrZero(body.payable),
        numOrZero(body.paid),
        emptyToNull(body.paidUpto),
        emptyToNull(body.lpDate),
        numOrZero(body.lateAtCr),
        numOrZero(body.netDue),
        numOrZero(body.penalty),
        numOrZero(body.dfd),
        emptyToNull(body.charge1Type),
        charge1,
        emptyToNull(body.charge2Type),
        charge2,
        id,
      ]
    );

    sendSuccess(response, { receiptId: id }, 'information is stored successfully.');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid receipt id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileReceipt SET status = 'Cancelled' WHERE receipt_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Suit file receipt not found.');
    sendSuccess(response, { receiptId: id, status: 'Cancelled' });
  })
);

export default router;