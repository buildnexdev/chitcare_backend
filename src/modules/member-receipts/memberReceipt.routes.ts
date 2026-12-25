/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the member receipt routes for the member receipts.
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

const MEMBER_MODES = [
  'Cash',
  'DD/Cheque',
  'B.P Adjustment',
  'Bid Advance',
  'Transfer',
  'Agent Commission',
  'Cancelled Adjustment',
  'General Adjustments',
  'Daily Adjustment',
  'Weekly Receipt',
  'RTGS/NEFT',
  'Adv. Rct. Adj',
  'Adv.Rct.Adj',
] as const;

const DAILY_MODES = ['Cash', 'DD/Cheque'] as const;
const WEEKLY_MODES = ['Cash', 'DD/Cheque'] as const;
const ADVANCE_MODES = ['Cash', 'DD/Cheque', 'RTGS/NEFT'] as const;
const DAILY_ADJ_MODES = ['Daily Adjustment', 'Cash', 'DD/Cheque'] as const;
const SELF_CHIT_MODES = ['Cash', 'DD/Cheque', 'RTGS/NEFT'] as const;

/*
 * This function is used to define the ReceiptType type.
*/
type ReceiptType = 'Member' | 'Daily' | 'DailyAdj' | 'SelfChit' | 'Weekly' | 'Advance';

const ADJUSTED_FROM_MODES = new Set([
  'B.P Adjustment',
  'Bid Advance',
  'Transfer',
  'Agent Commission',
  'Cancelled Adjustment',
  'General Adjustments',
  'Adv. Rct. Adj',
  'Adv.Rct.Adj',
]);

const ADJUSTED_TO_MODES = new Set(['Daily Adjustment', 'Weekly Receipt']);

const CHEQUE_MODES = new Set(['DD/Cheque', 'RTGS/NEFT']);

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
 * This function is used to define the bool01 type.
*/
const bool01 = (value: unknown) => {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  return 0;
};

/*
 * This function is used to define the normalizeReceiptType type.
*/
const normalizeReceiptType = (value: unknown): ReceiptType => {
  const raw = String(value ?? 'Member').trim().toLowerCase();
  if (raw === 'dailyadj' || raw === 'daily_adj' || raw === 'daily-adj' || raw === 'daily adj') {
    return 'DailyAdj';
  }
  if (
    raw === 'selfchit' ||
    raw === 'self_chit' ||
    raw === 'self-chit' ||
    raw === 'self chit'
  ) {
    return 'SelfChit';
  }
  if (raw === 'weekly') return 'Weekly';
  if (raw === 'advance' || raw === 'adv') return 'Advance';
  if (raw === 'daily') return 'Daily';
  return 'Member';
};

/*
 * This function is used to define the mapReceipt type.
*/
const mapReceipt = (row: RowDataPacket) => ({
  receiptId: Number(row.receipt_id),
  receiptNumber: row.receipt_number ?? '',
  receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  receiptType: (row.receipt_type as string) || 'Member',
  subscriberName: row.subscriber_name ?? '',
  subscriberCode: row.subscriber_code ?? null,
  chitGroupName: row.chit_group_name ?? null,
  ticketNumber: row.ticket_number ?? null,
  paymentMode: row.payment_mode ?? row.mode ?? null,
  mode: row.mode ?? row.payment_mode ?? null,
  transactionReference: row.transaction_reference ?? null,
  receiptAmount: Number(row.receipt_amount ?? 0),
  branchId: row.branch_id ? Number(row.branch_id) : null,
  branchName: row.branch_name ?? null,
  collectionAtBranchId: row.collection_at_branch_id
    ? Number(row.collection_at_branch_id)
    : null,
  collectionAtBranchName: row.collection_at_branch_name ?? null,
  collectionAgentId: row.collection_agent_id ? Number(row.collection_agent_id) : null,
  collectionAgentName: row.collection_agent_name ?? null,
  debitAccountId: row.debit_account_id ? Number(row.debit_account_id) : null,
  debitToLabel: row.debit_to_label ?? null,
  receiptSeries: row.receipt_series ?? null,
  receiptNo: row.receipt_no ?? null,
  trNo: row.tr_no ?? null,
  trDate: row.tr_date ? String(row.tr_date).slice(0, 10) : null,
  groupId: row.group_id ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupMemberId: row.group_member_id ? Number(row.group_member_id) : null,
  charges: Number(row.charges ?? 0),
  discount: Number(row.discount ?? 0),
  futureAmount: Number(row.future_amount ?? 0),
  incentive: Number(row.incentive ?? 0),
  totalCharges: Number(row.total_charges ?? 0),
  subscriptionAmount: Number(row.subscription_amount ?? 0),
  reason: row.reason ?? null,
  adjustedFrom: row.adjusted_from ?? null,
  adjustedTo: row.adjusted_to ?? null,
  installmentFrom: row.installment_from != null ? Number(row.installment_from) : null,
  installmentTo: row.installment_to != null ? Number(row.installment_to) : null,
  bankCharges: Number(row.bank_charges ?? 0),
  penalty: Number(row.penalty ?? 0),
  incCharge: Number(row.inc_charge ?? 0),
  verifCharge: Number(row.verif_charge ?? 0),
  enrollmentFee: Number(row.enrollment_fee ?? 0),
  otherCharges: Number(row.other_charges ?? 0),
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  chequeBank: row.cheque_bank ?? null,
  chequePlace: row.cheque_place ?? null,
  chequeAmount: row.cheque_amount != null ? Number(row.cheque_amount) : null,
  chequeNonLocal: Boolean(row.cheque_non_local),
  sameCheque: Boolean(row.same_cheque),
  lessAtCr: Number(row.less_at_cr ?? 0),
  netDue: Number(row.net_due ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const RECEIPT_SELECT = `
  SELECT r.*,
         b.branchName AS branch_name,
         cb.branchName AS collection_at_branch_name,
         a.agent_name AS collection_agent_name,
         g.group_code
  FROM tblReceipt r
  LEFT JOIN tblBranch b ON b.branchID = r.branch_id
  LEFT JOIN tblBranch cb ON cb.branchID = r.collection_at_branch_id
  LEFT JOIN tblAgent a ON a.agent_id = r.collection_agent_id
  LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
`;

/*
 * This function is used to define the buildFinancePreview type.
*/
async function buildFinancePreview(groupMemberId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number, gm.enrollment_date,
       gm.subscription_amount, gm.member_status,
       ${memberNameExpr('m')} AS subscriber_name,
       m.member_code,
       g.branch_id, g.group_code, g.group_name, g.group_start_date,
       f.total_chit_value, f.monthly_subscription_amount, f.chit_duration_months,
       f.late_payment_penalty,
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
     WHERE gm.group_member_id = ?
     LIMIT 1`,
    [groupMemberId]
  );
  if (!rows[0]) throw AppError.notFound('Chit subscriber not found.');
  const row = rows[0];
  const months = Number(row.chit_duration_months ?? 0) || 0;
  const monthly = Number(row.subscription_amount ?? row.monthly_subscription_amount ?? 0);
  const totalDues = monthly * (months || 1);
  const totalPaidAmount = 0;
  const principalOutstanding = Math.max(0, totalDues - totalPaidAmount);
  const penaltyAmount = Number(row.late_payment_penalty ?? 0);
  const paidInstallments = 0;
  const previewCount = Math.min(Math.max(months || 3, 1), 12);
  const start = new Date(row.enrollment_date || row.group_start_date || Date.now());

  const installmentHistory = Array.from({ length: previewCount }, (_, index) => {
    const d = new Date(start);
    d.setMonth(d.getMonth() + index);
    const monthLabel = d.toLocaleString('en-IN', { month: 'short', year: 'numeric' }).toUpperCase();
    return {
      instNo: index + 1,
      auctionDate: d.toISOString().slice(0, 10),
      monthLabel,
      dividend: 0,
      amount: monthly,
      paid: 0,
      due: monthly,
    };
  });

  return {
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    memberId: Number(row.member_id),
    branchId: Number(row.branch_id),
    chitNumber: row.ticket_number ?? null,
    ticketNumber: row.ticket_number ?? null,
    subscriberName: String(row.subscriber_name || ''),
    subscriberCode: row.member_code ?? null,
    memberAddress: row.member_address ? String(row.member_address) : null,
    chitGroupCode: row.group_code ?? null,
    chitGroupName: row.group_name ?? null,
    monthlySubscription: monthly,
    chitDurationMonths: months,
    payable: totalDues,
    paid: totalPaidAmount,
    paidUpTo: paidInstallments > 0 ? String(paidInstallments) : null,
    lessAtCr: 0,
    netDue: principalOutstanding,
    penalty: penaltyAmount,
    balance: principalOutstanding,
    installmentHistory,
  };
}

/*
 * This function is used to define the resolveGroupMemberContext type.
*/
async function resolveGroupMemberContext(body: Record<string, unknown>) {
  const groupMemberId = intOrNull(body.groupMemberId);
  if (groupMemberId) {
    const preview = await buildFinancePreview(groupMemberId);
    return preview;
  }

  const groupId = intOrNull(body.groupId);
  const ticketNumber = emptyToNull(body.ticketNumber);
  if (groupId && ticketNumber) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT group_member_id FROM tblChitGroupMember
       WHERE group_id = ? AND ticket_number = ?
       LIMIT 1`,
      [groupId, ticketNumber]
    );
    if (rows[0]) {
      return buildFinancePreview(Number(rows[0].group_member_id));
    }
  }

  return null;
}

/*
 * This function is used to define the composeReceiptNumber type.
*/
function composeReceiptNumber(series: string | null, receiptNo: string | null, fallbackPrefix: string) {
  if (series && receiptNo) return `${series}/${receiptNo}`;
  if (receiptNo) return String(receiptNo);
  if (series) return String(series);
  return `${fallbackPrefix}-${Date.now().toString().slice(-8)}`;
}

/*
 * This function is used to define the modesForType type.
*/
function modesForType(receiptType: ReceiptType) {
  if (receiptType === 'Daily') return DAILY_MODES as readonly string[];
  if (receiptType === 'Weekly') return WEEKLY_MODES as readonly string[];
  if (receiptType === 'Advance') return ADVANCE_MODES as readonly string[];
  if (receiptType === 'DailyAdj') return DAILY_ADJ_MODES as readonly string[];
  if (receiptType === 'SelfChit') return SELF_CHIT_MODES as readonly string[];
  return MEMBER_MODES as readonly string[];
}

/*
 * This function is used to define the receiptPrefix type.
*/
function receiptPrefix(receiptType: ReceiptType) {
  if (receiptType === 'Daily') return 'DR';
  if (receiptType === 'Weekly') return 'WR';
  if (receiptType === 'Advance') return 'AR';
  if (receiptType === 'DailyAdj') return 'DA';
  if (receiptType === 'SelfChit') return 'SC';
  return 'MR';
}

/*
 * This function is used to define the mapSelfChitLine type.
*/
function mapSelfChitLine(row: RowDataPacket) {
  return {
    lineId: Number(row.line_id),
    receiptId: Number(row.receipt_id),
    groupId: row.group_id != null ? Number(row.group_id) : null,
    groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
    groupName: row.group_name ?? null,
    chitNo: row.chit_no ?? null,
    outstanding: Number(row.outstanding ?? 0),
    adjAmount: Number(row.adj_amount ?? 0),
    bankCharges: Number(row.bank_charges ?? 0),
    penalty: Number(row.penalty ?? 0),
    adjMonths: row.adj_months ?? null,
  };
}

/*
 * This function is used to define the loadSelfChitLines type.
*/
async function loadSelfChitLines(receiptId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblReceiptSelfChitLine WHERE receipt_id = ? ORDER BY line_id ASC`,
    [receiptId]
  );
  return rows.map(mapSelfChitLine);
}

/*
 * This function is used to define the replaceSelfChitLines type.
*/
async function replaceSelfChitLines(receiptId: number, lines: unknown) {
  await pool.query(`DELETE FROM tblReceiptSelfChitLine WHERE receipt_id = ?`, [receiptId]);
  if (!Array.isArray(lines) || lines.length === 0) return;

  for (const raw of lines) {
    const line = (raw ?? {}) as Record<string, unknown>;
    await pool.query(
      `INSERT INTO tblReceiptSelfChitLine (
         receipt_id, group_id, group_member_id, group_name, chit_no,
         outstanding, adj_amount, bank_charges, penalty, adj_months
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        receiptId,
        intOrNull(line.groupId),
        intOrNull(line.groupMemberId),
        emptyToNull(line.groupName),
        emptyToNull(line.chitNo),
        numOrZero(line.outstanding),
        numOrZero(line.adjAmount),
        numOrZero(line.bankCharges),
        numOrZero(line.penalty),
        emptyToNull(line.adjMonths),
      ]
    );
  }
}

/*
 * This function is used to define the validatePayload type.
*/
function validatePayload(body: Record<string, unknown>, receiptType: ReceiptType) {
  const branchId = intOrNull(body.branchId);
  const mode = emptyToNull(body.mode) ?? emptyToNull(body.paymentMode);
  const receiptAmount = numOrZero(body.receiptAmount);
  const receiptDate = emptyToNull(body.receiptDate);
  const groupMemberId = intOrNull(body.groupMemberId);
  const groupId = intOrNull(body.groupId);
  const ticketNumber = emptyToNull(body.ticketNumber);
  const subscriberName = emptyToNull(body.subscriberName);

  if (!branchId) throw AppError.validation('Branch is required.');
  if (!mode) throw AppError.validation('Mode is required.');
  if (!receiptDate) throw AppError.validation('Receipt date is required.');
  if (!(receiptAmount > 0)) throw AppError.validation('Receipt amount is required.');

  if (receiptType === 'Advance') {
    if (!subscriberName) throw AppError.validation('Subscriber name is required.');
  } else if (!groupMemberId && !(groupId && ticketNumber) && !subscriberName) {
    throw AppError.validation('Group + Ticket / Member is required.');
  }

  const allowed = modesForType(receiptType);
  if (!allowed.includes(mode)) {
    throw AppError.validation(`Invalid mode for ${receiptType} receipts.`);
  }

  if (ADJUSTED_FROM_MODES.has(mode) && !emptyToNull(body.adjustedFrom)) {
    // Soft MVP: warn via no hard fail — leave optional for stubs
  }
  if (ADJUSTED_TO_MODES.has(mode) && !emptyToNull(body.adjustedTo)) {
    // Soft MVP stub
  }

  return { branchId, mode, receiptAmount, receiptDate };
}

router.use(requireAuthentication);

router.get(
  '/lookups/modes',
  asyncHandler(async (request, response) => {
    const type = normalizeReceiptType(request.query.type);
    sendSuccess(response, {
      type,
      modes: [...modesForType(type)],
      adjustedFromModes: [...ADJUSTED_FROM_MODES],
      adjustedToModes: [...ADJUSTED_TO_MODES],
      chequeModes: [...CHEQUE_MODES],
    });
  })
);

router.get(
  '/lookups/group-members',
  asyncHandler(async (request, response) => {
    const groupId = intOrNull(request.query.groupId);
    if (!groupId) throw AppError.validation('groupId is required.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT gm.group_member_id, gm.member_id, gm.ticket_number, gm.enrollment_date,
              gm.subscription_amount, gm.member_status, m.member_code,
              ${memberNameExpr('m')} AS subscriber_name
       FROM tblChitGroupMember gm
       INNER JOIN tblMember m ON m.member_id = gm.member_id
       WHERE gm.group_id = ?
       ORDER BY CAST(gm.ticket_number AS UNSIGNED), gm.ticket_number, gm.group_member_id
       LIMIT 500`,
      [groupId]
    );
    sendSuccess(response, {
      data: rows.map((row) => ({
        groupMemberId: Number(row.group_member_id),
        memberId: Number(row.member_id),
        memberCode: row.member_code ?? null,
        chitNumber: row.ticket_number ?? null,
        ticketNumber: row.ticket_number ?? null,
        subscriberName: String(row.subscriber_name || ''),
        enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
        subscriptionAmount: Number(row.subscription_amount ?? 0),
        memberStatus: row.member_status ?? 'Active',
      })),
    });
  })
);

router.get(
  '/lookups/self-chit-tickets',
  asyncHandler(async (request, response) => {
    const groupMemberId = intOrNull(request.query.groupMemberId);
    const memberIdParam = intOrNull(request.query.memberId);
    let memberId = memberIdParam;

    if (!memberId && groupMemberId) {
      const [gmRows] = await pool.query<RowDataPacket[]>(
        `SELECT member_id FROM tblChitGroupMember WHERE group_member_id = ? LIMIT 1`,
        [groupMemberId]
      );
      memberId = gmRows[0]?.member_id ? Number(gmRows[0].member_id) : null;
    }

    if (!memberId) {
      throw AppError.validation('groupMemberId or memberId is required.');
    }

    // Collect self-chit member sets where this person is primary or linked.
    const [selfChitRows] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT sc.self_chit_id
       FROM tblSelfChit sc
       LEFT JOIN tblSelfChitMember scm ON scm.self_chit_id = sc.self_chit_id
       WHERE sc.status <> 'Deleted'
         AND (sc.primary_member_id = ? OR scm.member_id = ?)`,
      [memberId, memberId]
    );

    const selfChitIds = selfChitRows.map((row) => Number(row.self_chit_id)).filter(Boolean);
    let linkedMemberIds = [memberId];

    if (selfChitIds.length > 0) {
      const placeholders = selfChitIds.map(() => '?').join(', ');
      const [linkedRows] = await pool.query<RowDataPacket[]>(
        `SELECT DISTINCT member_id
         FROM (
           SELECT primary_member_id AS member_id FROM tblSelfChit WHERE self_chit_id IN (${placeholders})
           UNION
           SELECT member_id FROM tblSelfChitMember WHERE self_chit_id IN (${placeholders})
         ) linked`,
        [...selfChitIds, ...selfChitIds]
      );
      linkedMemberIds = [
        ...new Set(
          linkedRows
            .map((row) => Number(row.member_id))
            .filter((id) => Number.isInteger(id) && id > 0)
        ),
      ];
      if (!linkedMemberIds.includes(memberId)) linkedMemberIds.push(memberId);
    }

    const memberPlaceholders = linkedMemberIds.map(() => '?').join(', ');
    const [ticketRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number,
         gm.subscription_amount, g.group_code, g.group_name,
         f.monthly_subscription_amount, f.chit_duration_months, f.late_payment_penalty
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
       WHERE gm.member_id IN (${memberPlaceholders})
         AND COALESCE(gm.member_status, 'Active') <> 'Removed'
       ORDER BY g.group_code, CAST(gm.ticket_number AS UNSIGNED), gm.ticket_number
       LIMIT 200`,
      linkedMemberIds
    );

    const data = ticketRows.map((row) => {
      const monthly = Number(row.subscription_amount ?? row.monthly_subscription_amount ?? 0);
      const months = Number(row.chit_duration_months ?? 0) || 1;
      const outstanding = Math.max(0, monthly * months);
      return {
        groupId: Number(row.group_id),
        groupMemberId: Number(row.group_member_id),
        memberId: Number(row.member_id),
        groupName: row.group_code || row.group_name || null,
        chitNo: row.ticket_number ?? null,
        outstanding,
        adjAmount: 0,
        bankCharges: 0,
        penalty: Number(row.late_payment_penalty ?? 0) || 0,
        adjMonths: null as string | null,
        subscriptionAmount: monthly,
      };
    });

    sendSuccess(response, { data, memberId, selfChitCount: selfChitIds.length });
  })
);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const groupMemberId = intOrNull(request.query.groupMemberId);
    if (!groupMemberId) throw AppError.validation('groupMemberId is required.');
    const preview = await buildFinancePreview(groupMemberId);
    sendSuccess(response, preview);
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 25) || 25));
    const offset = (page - 1) * pageSize;
    const filters = ['1=1'];
    const params: Array<string | number> = [];

    const receiptType = emptyToNull(request.query.receiptType);
    if (receiptType) {
      filters.push(`COALESCE(r.receipt_type, 'Member') = ?`);
      params.push(normalizeReceiptType(receiptType));
    }

    const branchId = intOrNull(request.query.branchId);
    if (branchId) {
      filters.push('r.branch_id = ?');
      params.push(branchId);
    }

    const chitGroupId = intOrNull(request.query.chitGroupId ?? request.query.groupId);
    if (chitGroupId) {
      filters.push('r.group_id = ?');
      params.push(chitGroupId);
    }

    const mode = emptyToNull(request.query.mode);
    if (mode && mode.toLowerCase() !== 'all') {
      filters.push(`COALESCE(r.mode, r.payment_mode) = ?`);
      params.push(mode);
    }

    const dateFrom = emptyToNull(request.query.dateFrom);
    if (dateFrom) {
      filters.push('r.receipt_date >= ?');
      params.push(dateFrom);
    }
    const dateTo = emptyToNull(request.query.dateTo);
    if (dateTo) {
      filters.push('r.receipt_date <= ?');
      params.push(dateTo);
    }

    const receiptSeries = emptyToNull(request.query.receiptSeries);
    if (receiptSeries) {
      filters.push('r.receipt_series = ?');
      params.push(receiptSeries);
    }

    const receiptFrom = emptyToNull(request.query.receiptFrom);
    const receiptTo = emptyToNull(request.query.receiptTo);
    if (receiptFrom) {
      filters.push(`CAST(COALESCE(r.receipt_no, r.receipt_number) AS CHAR) >= ?`);
      params.push(receiptFrom);
    }
    if (receiptTo) {
      filters.push(`CAST(COALESCE(r.receipt_no, r.receipt_number) AS CHAR) <= ?`);
      params.push(receiptTo);
    }

    const search = emptyToNull(request.query.search);
    if (search) {
      filters.push(
        `(r.receipt_number LIKE ? OR r.subscriber_name LIKE ? OR r.ticket_number LIKE ? OR r.chit_group_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblReceipt r WHERE ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `${RECEIPT_SELECT}
       WHERE ${where}
       ORDER BY r.receipt_date DESC, r.receipt_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map(mapReceipt);
    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No receipts found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const receiptId = Number(request.params.id);
    if (!Number.isInteger(receiptId) || receiptId < 1) throw AppError.invalid('Invalid receipt id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${RECEIPT_SELECT} WHERE r.receipt_id = ? LIMIT 1`,
      [receiptId]
    );
    if (!rows[0]) throw AppError.notFound('Receipt not found.');
    const mapped = mapReceipt(rows[0]);
    if (normalizeReceiptType(mapped.receiptType) === 'SelfChit') {
      sendSuccess(response, {
        ...mapped,
        selfChitLines: await loadSelfChitLines(receiptId),
      });
      return;
    }
    sendSuccess(response, mapped);
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const receiptType = normalizeReceiptType(body.receiptType);
    const { branchId, mode, receiptAmount, receiptDate } = validatePayload(body, receiptType);
    const context = await resolveGroupMemberContext(body);

    const series = emptyToNull(body.receiptSeries);
    const receiptNo = emptyToNull(body.receiptNo);
    const receiptNumber =
      emptyToNull(body.receiptNumber) ||
      composeReceiptNumber(series, receiptNo, receiptPrefix(receiptType));

    const bankCharges = numOrZero(body.bankCharges);
    const penalty = numOrZero(body.penalty);
    const incCharge = numOrZero(body.incCharge);
    const verifCharge = numOrZero(body.verifCharge);
    const enrollmentFee = numOrZero(body.enrollmentFee);
    const otherCharges = numOrZero(body.otherCharges);
    const totalCharges =
      numOrZero(body.totalCharges) ||
      bankCharges + penalty + incCharge + verifCharge + enrollmentFee + otherCharges;
    const subscriptionAmount =
      numOrZero(body.subscriptionAmount) || Math.max(0, receiptAmount - totalCharges + numOrZero(body.discount));

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblReceipt (
         receipt_number, receipt_date, receipt_type, subscriber_name, subscriber_code,
         chit_group_name, ticket_number, payment_mode, mode, transaction_reference,
         receipt_amount, branch_id, collection_at_branch_id, collection_agent_id,
         debit_account_id, debit_to_label, receipt_series, receipt_no, tr_no, tr_date,
         group_id, group_member_id, charges, discount, future_amount, incentive,
         total_charges, subscription_amount, reason, adjusted_from, adjusted_to,
         installment_from, installment_to, bank_charges, penalty, inc_charge,
         verif_charge, enrollment_fee, other_charges, cheque_number, cheque_date,
         cheque_bank, cheque_place, cheque_amount, cheque_non_local, same_cheque,
         less_at_cr, net_due, status
       ) VALUES (
         ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?,
         ?, ?, ?, ?,
         ?, ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?,
         ?, ?, ?, ?, ?,
         ?, ?, 'Active'
       )`,
      [
        receiptNumber,
        receiptDate,
        receiptType,
        emptyToNull(body.subscriberName) ?? context?.subscriberName ?? 'Subscriber',
        emptyToNull(body.subscriberCode) ?? context?.subscriberCode ?? null,
        emptyToNull(body.chitGroupName) ?? context?.chitGroupName ?? null,
        emptyToNull(body.ticketNumber) ?? context?.ticketNumber ?? null,
        mode,
        mode,
        emptyToNull(body.transactionReference) ?? emptyToNull(body.trNo),
        receiptAmount,
        branchId,
        intOrNull(body.collectionAtBranchId) ?? branchId,
        intOrNull(body.collectionAgentId),
        intOrNull(body.debitAccountId),
        emptyToNull(body.debitToLabel) ?? (mode === 'Cash' ? 'CASH ON HAND' : null),
        series,
        receiptNo,
        emptyToNull(body.trNo),
        emptyToNull(body.trDate),
        intOrNull(body.groupId) ?? context?.groupId ?? null,
        intOrNull(body.groupMemberId) ?? context?.groupMemberId ?? null,
        numOrZero(body.charges) || totalCharges,
        numOrZero(body.discount),
        numOrZero(body.futureAmount),
        numOrZero(body.incentive),
        totalCharges,
        subscriptionAmount,
        emptyToNull(body.reason),
        emptyToNull(body.adjustedFrom),
        emptyToNull(body.adjustedTo),
        intOrNull(body.installmentFrom),
        intOrNull(body.installmentTo),
        bankCharges,
        penalty,
        incCharge,
        verifCharge,
        enrollmentFee,
        otherCharges,
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        emptyToNull(body.chequeBank),
        emptyToNull(body.chequePlace),
        body.chequeAmount === undefined || body.chequeAmount === null || body.chequeAmount === ''
          ? null
          : numOrZero(body.chequeAmount),
        bool01(body.chequeNonLocal),
        bool01(body.sameCheque),
        numOrZero(body.lessAtCr) || context?.lessAtCr || 0,
        numOrZero(body.netDue) || context?.netDue || 0,
      ]
    );

    if (receiptType === 'SelfChit') {
      await replaceSelfChitLines(result.insertId, body.selfChitLines);
    }

    const createdMessage =
      receiptType === 'Daily'
        ? 'Daily Receipts Entered successfully.'
        : receiptType === 'Weekly'
          ? 'Member Receipts Entered successfully.'
          : receiptType === 'Advance'
            ? 'Advance Receipt Entry is inserted successfully'
            : receiptType === 'DailyAdj'
              ? 'Daily Adjustment Receipts Entered successfully.'
              : receiptType === 'SelfChit'
                ? 'Self Chit Member Receipts Entered successfully.'
                : mode === 'Adv. Rct. Adj' || mode === 'Adv.Rct.Adj'
                  ? 'Advance Receipt Adjustment in Receipt entry is inserted successfully'
                  : 'Member Receipts Entered successfully.';
    await stampUniqueCode('memberReceipt', Number(result.insertId));
    sendSuccess(response, { receiptId: result.insertId, receiptNumber }, createdMessage, 201);
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const receiptId = Number(request.params.id);
    if (!Number.isInteger(receiptId) || receiptId < 1) throw AppError.invalid('Invalid receipt id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReceipt WHERE receipt_id = ? LIMIT 1`,
      [receiptId]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Receipt not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled receipts cannot be updated.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const receiptType = normalizeReceiptType(body.receiptType ?? existing.receipt_type);
    const { branchId, mode, receiptAmount, receiptDate } = validatePayload(
      {
        ...body,
        branchId: body.branchId ?? existing.branch_id,
        mode: body.mode ?? existing.mode ?? existing.payment_mode,
        receiptAmount: body.receiptAmount ?? existing.receipt_amount,
        receiptDate: body.receiptDate ?? existing.receipt_date,
        groupMemberId: body.groupMemberId ?? existing.group_member_id,
        groupId: body.groupId ?? existing.group_id,
        ticketNumber: body.ticketNumber ?? existing.ticket_number,
        subscriberName: body.subscriberName ?? existing.subscriber_name,
      },
      receiptType
    );
    const context = await resolveGroupMemberContext(body);

    const series = emptyToNull(body.receiptSeries) ?? existing.receipt_series;
    const receiptNo = emptyToNull(body.receiptNo) ?? existing.receipt_no;
    const receiptNumber =
      emptyToNull(body.receiptNumber) ||
      (series && receiptNo ? `${series}/${receiptNo}` : existing.receipt_number);

    const bankCharges = numOrZero(body.bankCharges ?? existing.bank_charges);
    const penalty = numOrZero(body.penalty ?? existing.penalty);
    const incCharge = numOrZero(body.incCharge ?? existing.inc_charge);
    const verifCharge = numOrZero(body.verifCharge ?? existing.verif_charge);
    const enrollmentFee = numOrZero(body.enrollmentFee ?? existing.enrollment_fee);
    const otherCharges = numOrZero(body.otherCharges ?? existing.other_charges);
    const totalCharges =
      body.totalCharges !== undefined
        ? numOrZero(body.totalCharges)
        : bankCharges + penalty + incCharge + verifCharge + enrollmentFee + otherCharges;
    const subscriptionAmount =
      body.subscriptionAmount !== undefined
        ? numOrZero(body.subscriptionAmount)
        : Math.max(0, receiptAmount - totalCharges + numOrZero(body.discount ?? existing.discount));

    await pool.query(
      `UPDATE tblReceipt SET
         receipt_number = ?, receipt_date = ?, receipt_type = ?, subscriber_name = ?,
         subscriber_code = ?, chit_group_name = ?, ticket_number = ?, payment_mode = ?, mode = ?,
         transaction_reference = ?, receipt_amount = ?, branch_id = ?, collection_at_branch_id = ?,
         collection_agent_id = ?, debit_account_id = ?, debit_to_label = ?, receipt_series = ?,
         receipt_no = ?, tr_no = ?, tr_date = ?, group_id = ?, group_member_id = ?,
         charges = ?, discount = ?, future_amount = ?, incentive = ?, total_charges = ?,
         subscription_amount = ?, reason = ?, adjusted_from = ?, adjusted_to = ?,
         installment_from = ?, installment_to = ?, bank_charges = ?, penalty = ?,
         inc_charge = ?, verif_charge = ?, enrollment_fee = ?, other_charges = ?,
         cheque_number = ?, cheque_date = ?, cheque_bank = ?, cheque_place = ?,
         cheque_amount = ?, cheque_non_local = ?, same_cheque = ?, less_at_cr = ?, net_due = ?
       WHERE receipt_id = ?`,
      [
        receiptNumber,
        receiptDate,
        receiptType,
        emptyToNull(body.subscriberName) ?? context?.subscriberName ?? existing.subscriber_name,
        emptyToNull(body.subscriberCode) ?? context?.subscriberCode ?? existing.subscriber_code,
        emptyToNull(body.chitGroupName) ?? context?.chitGroupName ?? existing.chit_group_name,
        emptyToNull(body.ticketNumber) ?? context?.ticketNumber ?? existing.ticket_number,
        mode,
        mode,
        emptyToNull(body.transactionReference) ?? emptyToNull(body.trNo) ?? existing.transaction_reference,
        receiptAmount,
        branchId,
        intOrNull(body.collectionAtBranchId) ?? existing.collection_at_branch_id ?? branchId,
        intOrNull(body.collectionAgentId) ?? existing.collection_agent_id,
        intOrNull(body.debitAccountId) ?? existing.debit_account_id,
        emptyToNull(body.debitToLabel) ??
          existing.debit_to_label ??
          (mode === 'Cash' ? 'CASH ON HAND' : null),
        series,
        receiptNo,
        emptyToNull(body.trNo) ?? existing.tr_no,
        emptyToNull(body.trDate) ??
          (existing.tr_date ? String(existing.tr_date).slice(0, 10) : null),
        intOrNull(body.groupId) ?? context?.groupId ?? existing.group_id,
        intOrNull(body.groupMemberId) ?? context?.groupMemberId ?? existing.group_member_id,
        numOrZero(body.charges ?? existing.charges) || totalCharges,
        numOrZero(body.discount ?? existing.discount),
        numOrZero(body.futureAmount ?? existing.future_amount),
        numOrZero(body.incentive ?? existing.incentive),
        totalCharges,
        subscriptionAmount,
        emptyToNull(body.reason) ?? existing.reason,
        emptyToNull(body.adjustedFrom) ?? existing.adjusted_from,
        emptyToNull(body.adjustedTo) ?? existing.adjusted_to,
        intOrNull(body.installmentFrom) ?? existing.installment_from,
        intOrNull(body.installmentTo) ?? existing.installment_to,
        bankCharges,
        penalty,
        incCharge,
        verifCharge,
        enrollmentFee,
        otherCharges,
        emptyToNull(body.chequeNumber) ?? existing.cheque_number,
        emptyToNull(body.chequeDate) ??
          (existing.cheque_date ? String(existing.cheque_date).slice(0, 10) : null),
        emptyToNull(body.chequeBank) ?? existing.cheque_bank,
        emptyToNull(body.chequePlace) ?? existing.cheque_place,
        body.chequeAmount !== undefined
          ? body.chequeAmount === null || body.chequeAmount === ''
            ? null
            : numOrZero(body.chequeAmount)
          : existing.cheque_amount,
        body.chequeNonLocal !== undefined ? bool01(body.chequeNonLocal) : bool01(existing.cheque_non_local),
        body.sameCheque !== undefined ? bool01(body.sameCheque) : bool01(existing.same_cheque),
        numOrZero(body.lessAtCr ?? existing.less_at_cr),
        numOrZero(body.netDue ?? existing.net_due),
        receiptId,
      ]
    );

    if (receiptType === 'SelfChit' && body.selfChitLines !== undefined) {
      await replaceSelfChitLines(receiptId, body.selfChitLines);
    }

    sendSuccess(
      response,
      { receiptId },
      receiptType === 'SelfChit'
        ? 'Self Chit Member Receipts updated successfully.'
        : 'Receipt updated successfully.'
    );
  })
);

router.patch(
  '/:id/cancel',
  asyncHandler(async (request, response) => {
    const receiptId = Number(request.params.id);
    if (!Number.isInteger(receiptId) || receiptId < 1) throw AppError.invalid('Invalid receipt id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT receipt_id, status FROM tblReceipt WHERE receipt_id = ? LIMIT 1`,
      [receiptId]
    );
    if (!rows[0]) throw AppError.notFound('Receipt not found.');
    if (rows[0].status === 'Cancelled') {
      throw AppError.validation('Receipt is already cancelled.');
    }
    await pool.query(`UPDATE tblReceipt SET status = 'Cancelled' WHERE receipt_id = ?`, [receiptId]);
    sendSuccess(response, { receiptId, status: 'Cancelled' }, 'Receipt cancelled successfully.');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const receiptId = Number(request.params.id);
    if (!Number.isInteger(receiptId) || receiptId < 1) throw AppError.invalid('Invalid receipt id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT receipt_id, status FROM tblReceipt WHERE receipt_id = ? LIMIT 1`,
      [receiptId]
    );
    if (!rows[0]) throw AppError.notFound('Receipt not found.');
    if (rows[0].status === 'Cancelled') {
      throw AppError.validation('Receipt is already cancelled.');
    }
    await pool.query(`UPDATE tblReceipt SET status = 'Cancelled' WHERE receipt_id = ?`, [receiptId]);
    sendSuccess(response, { receiptId, status: 'Cancelled' }, 'Receipt cancelled successfully.');
  })
);

export default router;
