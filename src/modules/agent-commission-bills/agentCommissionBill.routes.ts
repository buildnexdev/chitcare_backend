/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the agent commission bill routes for the agent commission bills.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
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
 * This function is used to define the bool01 type.
*/
const bool01 = (value: unknown) => {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  return 0;
};

/*
 * This function is used to define the isStaffAgent type.
*/
const isStaffAgent = (remarks: string | null | undefined) =>
  Boolean(remarks && remarks.includes('"introducedAsStaff":true'));

/*
 * This function is used to define the LineInput type.
*/
type LineInput = {
  selected: number;
  groupId: number | null;
  groupCode: string | null;
  ticketNumber: string | null;
  memberName: string | null;
  receiptDate: string | null;
  receiptSeries: string | null;
  receiptNo: string | null;
  mode: string | null;
  chitAmount: number;
  partNo: string | null;
  amount: number;
  tdsAmount: number;
};

/*
 * This function is used to define the normalizeLines type.
*/
const normalizeLines = (value: unknown): LineInput[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const row = item as Record<string, unknown>;
      const memberName = emptyToNull(row.memberName ?? row.member_name);
      const groupCode = emptyToNull(row.groupCode ?? row.group_code);
      const ticketNumber = emptyToNull(row.ticketNumber ?? row.ticket_number);
      if (!memberName && !groupCode && !ticketNumber) return null;
      return {
        selected: bool01(row.selected),
        groupId: intOrNull(row.groupId ?? row.group_id),
        groupCode,
        ticketNumber,
        memberName: memberName || null,
        receiptDate: emptyToNull(row.receiptDate ?? row.receipt_date ?? row.rectDate),
        receiptSeries: emptyToNull(row.receiptSeries ?? row.receipt_series),
        receiptNo: emptyToNull(row.receiptNo ?? row.receipt_no ?? row.rectSrNo),
        mode: emptyToNull(row.mode),
        chitAmount: numOrZero(row.chitAmount ?? row.chit_amount ?? row.chitAmt),
        partNo: emptyToNull(row.partNo ?? row.part_no ?? row.part),
        amount: numOrZero(row.amount),
        tdsAmount: numOrZero(row.tdsAmount ?? row.tds_amount ?? row.tds),
      };
    })
    .filter((row): row is LineInput => row !== null);
};

/*
 * This function is used to define the sumSelectedLines type.
*/
const sumSelectedLines = (lines: LineInput[]) => {
  let totalBillAmount = 0;
  let tdsAmount = 0;
  for (const line of lines) {
    if (!line.selected) continue;
    totalBillAmount += line.amount;
    tdsAmount += line.tdsAmount;
  }
  return {
    totalBillAmount,
    tdsAmount,
    finalBillAmount: totalBillAmount - tdsAmount,
  };
};

/*
 * This function is used to define the mapLineRow type.
*/
const mapLineRow = (row: RowDataPacket) => ({
  lineId: Number(row.line_id),
  billId: Number(row.bill_id),
  selected: Boolean(row.selected),
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  ticketNumber: row.ticket_number ?? null,
  chitRef: [row.group_code, row.ticket_number].filter(Boolean).join(' ') || null,
  memberName: row.member_name ?? '',
  receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  rectDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
  receiptSeries: row.receipt_series ?? null,
  receiptNo: row.receipt_no ?? null,
  rectSrNo:
    row.receipt_series && row.receipt_no
      ? `${row.receipt_series} ${row.receipt_no}`
      : row.receipt_no ?? row.receipt_series ?? null,
  mode: row.mode ?? null,
  chitAmount: Number(row.chit_amount ?? 0),
  chitAmt: Number(row.chit_amount ?? 0),
  partNo: row.part_no ?? null,
  part: row.part_no ?? null,
  amount: Number(row.amount ?? 0),
  tdsAmount: Number(row.tds_amount ?? 0),
  tds: Number(row.tds_amount ?? 0),
});

/*
 * This function is used to define the mapBillRow type.
*/
const mapBillRow = (row: RowDataPacket, lines: ReturnType<typeof mapLineRow>[]) => ({
  billId: Number(row.bill_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  agentId: row.agent_id != null ? Number(row.agent_id) : null,
  agentName: row.agent_name ?? '',
  agentPan: row.agent_pan ?? null,
  includeStaff: Boolean(row.include_staff),
  billingDate: row.billing_date ? String(row.billing_date).slice(0, 10) : null,
  voucherSeries: row.voucher_series ?? 'AGCOM',
  voucherNo: Number(row.voucher_no ?? 0),
  businessFrom: row.business_from ? String(row.business_from).slice(0, 10) : null,
  businessTo: row.business_to ? String(row.business_to).slice(0, 10) : null,
  tdsPercent: Number(row.tds_percent ?? 0),
  totalBillAmount: Number(row.total_bill_amount ?? 0),
  tdsAmount: Number(row.tds_amount ?? 0),
  finalBillAmount: Number(row.final_bill_amount ?? 0),
  status: (row.status as 'Active' | 'Cancelled' | 'Pending') || 'Pending',
  lines,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const HEADER_SELECT = `
  SELECT b.*, br.branchName AS branch_name
  FROM tblAgentCommissionBill b
  LEFT JOIN tblBranch br ON br.branchID = b.branch_id
`;

/*
 * This function is used to define the loadLines type.
*/
const loadLines = async (connection: PoolConnection | typeof pool, billId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT * FROM tblAgentCommissionBillLine WHERE bill_id = ? ORDER BY line_id ASC`,
    [billId]
  );
  return rows.map(mapLineRow);
};

/*
 * This function is used to define the replaceLines type.
*/
const replaceLines = async (
  connection: PoolConnection,
  billId: number,
  lines: LineInput[]
) => {
  await connection.query(`DELETE FROM tblAgentCommissionBillLine WHERE bill_id = ?`, [billId]);
  for (const line of lines) {
    await connection.query(
      `INSERT INTO tblAgentCommissionBillLine (
         bill_id, selected, group_id, group_code, ticket_number, member_name,
         receipt_date, receipt_series, receipt_no, mode, chit_amount, part_no, amount, tds_amount
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        billId,
        line.selected,
        line.groupId,
        line.groupCode,
        line.ticketNumber,
        line.memberName,
        line.receiptDate,
        line.receiptSeries,
        line.receiptNo,
        line.mode,
        line.chitAmount,
        line.partNo,
        line.amount,
        line.tdsAmount,
      ]
    );
  }
};

/*
 * This function is used to define the nextVoucherNo type.
*/
async function nextVoucherNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(voucher_no), 0) + 1 AS next_no
     FROM tblAgentCommissionBill WHERE branch_id = ? AND voucher_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the roundMoney type.
*/
const roundMoney = (value: number) => Math.round(value * 100) / 100;

/*
 * This function is used to define the buildRetrieveLines type.
*/
async function buildRetrieveLines(
  branchId: number,
  agentId: number,
  from: string,
  to: string,
  tdsPercent: number,
  includeStaff: boolean
) {
  const [agentRows] = await pool.query<RowDataPacket[]>(
    `SELECT agent_id, agent_name, remarks FROM tblAgent WHERE agent_id = ? LIMIT 1`,
    [agentId]
  );
  if (!agentRows[0]) return [];

  if (!includeStaff && isStaffAgent(agentRows[0].remarks)) {
    return [];
  }

  const [receiptRows] = await pool.query<RowDataPacket[]>(
    `SELECT
       r.receipt_id, r.group_id, r.group_member_id, r.ticket_number, r.receipt_date,
       r.receipt_series, r.receipt_no, r.mode, r.payment_mode, r.subscriber_name,
       r.installment_from, r.installment_to,
       g.group_code,
       ${memberNameExpr('m')} AS member_name,
       COALESCE(f.total_chit_value, ae.chit_value, r.subscription_amount, gm.subscription_amount, 0) AS chit_amount
     FROM tblReceipt r
     LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
     LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
     LEFT JOIN tblMember m ON m.member_id = gm.member_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = r.group_id
     LEFT JOIN tblAuctionEntry ae ON ae.branch_id = r.branch_id
       AND ae.group_id = r.group_id
       AND ae.ticket_number = r.ticket_number
       AND ae.status = 'Active'
     WHERE r.status = 'Active'
       AND r.branch_id = ?
       AND r.receipt_date >= ?
       AND r.receipt_date <= ?
       AND (
         r.collection_agent_id = ?
         OR m.agent_id = ?
       )
     ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
    [branchId, from, to, agentId, agentId]
  );

  const lines = receiptRows.map((row) => {
    const chitAmount = Number(row.chit_amount ?? 0);
    const amount = roundMoney(chitAmount * 0.005);
    const tds = roundMoney((amount * tdsPercent) / 100);
    const partFrom = row.installment_from != null ? String(row.installment_from) : '';
    const partTo = row.installment_to != null ? String(row.installment_to) : '';
    const partNo =
      partFrom && partTo && partFrom !== partTo
        ? `${partFrom}-${partTo}`
        : partFrom || partTo || null;
    const mode = emptyToNull(row.mode) || emptyToNull(row.payment_mode);
    const memberName =
      emptyToNull(row.subscriber_name) || emptyToNull(row.member_name) || '';
    return {
      selected: true,
      groupId: row.group_id != null ? Number(row.group_id) : null,
      groupCode: row.group_code ?? null,
      ticketNumber: row.ticket_number ?? null,
      chitRef: [row.group_code, row.ticket_number].filter(Boolean).join(' ') || null,
      memberName,
      receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
      rectDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
      receiptSeries: row.receipt_series ?? null,
      receiptNo: row.receipt_no != null ? String(row.receipt_no) : null,
      rectSrNo:
        row.receipt_series && row.receipt_no != null
          ? `${row.receipt_series} ${row.receipt_no}`
          : row.receipt_no != null
            ? String(row.receipt_no)
            : row.receipt_series ?? null,
      mode,
      chitAmount,
      chitAmt: chitAmount,
      partNo,
      part: partNo,
      amount,
      tdsAmount: tds,
      tds,
    };
  });

  if (lines.length) return lines;

  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_id, gm.ticket_number, gm.enrollment_date, gm.subscription_amount,
       g.group_code,
       ${memberNameExpr('m')} AS member_name,
       COALESCE(f.total_chit_value, 0) AS chit_amount
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE g.branch_id = ?
       AND m.agent_id = ?
       AND gm.member_status = 'Active'
     ORDER BY gm.enrollment_date ASC, gm.group_member_id ASC
     LIMIT 100`,
    [branchId, agentId]
  );

  return memberRows.map((row) => {
    const chitAmount = Number(row.chit_amount ?? row.subscription_amount ?? 0);
    const amount = roundMoney(chitAmount * 0.005);
    const tds = roundMoney((amount * tdsPercent) / 100);
    const enrollment = row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null;
    return {
      selected: true,
      groupId: row.group_id != null ? Number(row.group_id) : null,
      groupCode: row.group_code ?? null,
      ticketNumber: row.ticket_number ?? null,
      chitRef: [row.group_code, row.ticket_number].filter(Boolean).join(' ') || null,
      memberName: row.member_name ?? '',
      receiptDate: enrollment,
      rectDate: enrollment,
      receiptSeries: null,
      receiptNo: null,
      rectSrNo: null,
      mode: null,
      chitAmount,
      chitAmt: chitAmount,
      partNo: null,
      part: null,
      amount,
      tdsAmount: tds,
      tds,
    };
  });
}

router.use(requireAuthentication);

router.get(
  '/agents-lookup',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const includeStaff =
      request.query.includeStaff === '1' ||
      request.query.includeStaff === 'true';
    const filters: string[] = [`a.agent_status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblAgentBranchAssignment ba
           WHERE ba.agent_id = a.agent_id AND ba.is_current = 1 AND ba.branch_id = ?
         )`
      );
      params.push(branchId);
    }
    if (!includeStaff) {
      filters.push(
        `(a.remarks IS NULL OR a.remarks NOT LIKE '%"introducedAsStaff":true%' OR a.remarks LIKE '%"introducedAsAgent":true%')`
      );
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT a.agent_id, a.agent_code, a.agent_name, a.remarks,
              k.pan_last4
       FROM tblAgent a
       LEFT JOIN tblAgentKyc k ON k.agent_id = a.agent_id
       WHERE ${filters.join(' AND ')}
       ORDER BY a.agent_name ASC
       LIMIT 500`,
      params
    );
    const data = rows.map((row) => ({
      agentId: Number(row.agent_id),
      agentCode: row.agent_code,
      agentName: row.agent_name,
      agentPan: row.pan_last4 ? `XXXXXX${row.pan_last4}` : null,
      panLast4: row.pan_last4 ?? null,
      isStaff: isStaffAgent(row.remarks),
    }));
    sendSuccess(response, data);
  })
);

router.get(
  '/retrieve',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const from = emptyToNull(request.query.from);
    const to = emptyToNull(request.query.to);
    const tdsPercent = numOrZero(request.query.tdsPercent);
    const includeStaff =
      request.query.includeStaff === '1' ||
      request.query.includeStaff === 'true';
    if (!branchId || !agentId) {
      throw AppError.validation('branchId and agentId are required.');
    }
    if (!from || !to) {
      throw AppError.validation('from and to business dates are required.');
    }
    const lines = await buildRetrieveLines(
      branchId,
      agentId,
      from,
      to,
      tdsPercent,
      includeStaff
    );
    sendSuccess(response, { lines });
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'AGCOM';
    if (!branchId) throw AppError.validation('branchId is required.');
    sendSuccess(response, {
      voucherSeries: series,
      voucherNo: await nextVoucherNo(branchId, series),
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
    const agentId = intOrNull(request.query.agentId);
    const statusFilter = emptyToNull(request.query.status);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`b.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('b.branch_id = ?');
      params.push(branchId);
    }
    if (agentId) {
      filters.push('b.agent_id = ?');
      params.push(agentId);
    }
    if (statusFilter && statusFilter.toLowerCase() === 'pending') {
      filters.push(`b.status = 'Pending'`);
    }
    if (dateFrom) {
      filters.push('b.billing_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('b.billing_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAgentCommissionBill b ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} ${where}
       ORDER BY b.billing_date DESC, b.bill_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = [];
    for (const row of rows) {
      const lines = await loadLines(pool, Number(row.bill_id));
      data.push(mapBillRow(row, lines));
    }
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No agent commission bills found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bill id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} WHERE b.bill_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Agent commission bill not found.');
    const lines = await loadLines(pool, id);
    sendSuccess(response, mapBillRow(rows[0], lines));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const agentId = intOrNull(body.agentId);
    const billingDate = emptyToNull(body.billingDate);
    const businessFrom = emptyToNull(body.businessFrom);
    const businessTo = emptyToNull(body.businessTo);
    const series = emptyToNull(body.voucherSeries) || 'AGCOM';
    const lines = normalizeLines(body.lines);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Agent is required.');
    if (!billingDate) throw AppError.validation('Billing date is required.');
    if (!businessFrom || !businessTo) {
      throw AppError.validation('Business from and to dates are required.');
    }

    const tdsPercent = numOrZero(body.tdsPercent);
    let voucherNo = intOrNull(body.voucherNo);
    if (!voucherNo || voucherNo < 1) voucherNo = await nextVoucherNo(branchId, series);

    let agentName = emptyToNull(body.agentName);
    let agentPan = emptyToNull(body.agentPan);
    if (!agentName || !agentPan) {
      const [agentRows] = await pool.query<RowDataPacket[]>(
        `SELECT a.agent_name, k.pan_last4
         FROM tblAgent a
         LEFT JOIN tblAgentKyc k ON k.agent_id = a.agent_id
         WHERE a.agent_id = ? LIMIT 1`,
        [agentId]
      );
      if (!agentName) agentName = agentRows[0]?.agent_name ?? null;
      if (!agentPan && agentRows[0]?.pan_last4) {
        agentPan = `XXXXXX${agentRows[0].pan_last4}`;
      }
    }

    const totals =
      body.totalBillAmount !== undefined
        ? {
            totalBillAmount: numOrZero(body.totalBillAmount),
            tdsAmount: numOrZero(body.tdsAmount),
            finalBillAmount: numOrZero(body.finalBillAmount),
          }
        : sumSelectedLines(lines);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblAgentCommissionBill (
           branch_id, agent_id, agent_name, agent_pan, include_staff, billing_date,
           voucher_series, voucher_no, business_from, business_to, tds_percent,
           total_bill_amount, tds_amount, final_bill_amount, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)`,
        [
          branchId,
          agentId,
          agentName,
          agentPan,
          bool01(body.includeStaff),
          billingDate,
          series,
          voucherNo,
          businessFrom,
          businessTo,
          tdsPercent,
          totals.totalBillAmount,
          totals.tdsAmount,
          totals.finalBillAmount,
          intOrNull(body.createdBy),
        ]
      );
      const billId = Number(result.insertId);
      await stampUniqueCode('commissionBill', billId, connection);
      if (lines.length) await replaceLines(connection, billId, lines);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE b.bill_id = ? LIMIT 1`,
        [billId]
      );
      const savedLines = await loadLines(connection, billId);
      sendSuccess(
        response,
        mapBillRow(headerRows[0], savedLines),
        'agent commission bill entry is inserted successfully.'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bill id.');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const lines = normalizeLines(body.lines);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM tblAgentCommissionBill WHERE bill_id = ? LIMIT 1`,
        [id]
      );
      const existing = existingRows[0];
      if (!existing) throw AppError.notFound('Agent commission bill not found.');
      if (existing.status === 'Cancelled') {
        throw AppError.validation('Cancelled bill cannot be edited.');
      }

      const tdsPercent =
        body.tdsPercent !== undefined ? numOrZero(body.tdsPercent) : Number(existing.tds_percent);
      const totals =
        body.totalBillAmount !== undefined
          ? {
              totalBillAmount: numOrZero(body.totalBillAmount),
              tdsAmount: numOrZero(body.tdsAmount),
              finalBillAmount: numOrZero(body.finalBillAmount),
            }
          : sumSelectedLines(lines);

      await connection.query(
        `UPDATE tblAgentCommissionBill SET
           agent_id = COALESCE(?, agent_id),
           agent_name = COALESCE(?, agent_name),
           agent_pan = COALESCE(?, agent_pan),
           include_staff = ?,
           billing_date = COALESCE(?, billing_date),
           voucher_series = COALESCE(?, voucher_series),
           voucher_no = COALESCE(?, voucher_no),
           business_from = COALESCE(?, business_from),
           business_to = COALESCE(?, business_to),
           tds_percent = ?,
           total_bill_amount = ?,
           tds_amount = ?,
           final_bill_amount = ?
         WHERE bill_id = ?`,
        [
          intOrNull(body.agentId),
          emptyToNull(body.agentName),
          emptyToNull(body.agentPan),
          body.includeStaff !== undefined ? bool01(body.includeStaff) : existing.include_staff,
          emptyToNull(body.billingDate),
          emptyToNull(body.voucherSeries),
          intOrNull(body.voucherNo),
          emptyToNull(body.businessFrom),
          emptyToNull(body.businessTo),
          tdsPercent,
          totals.totalBillAmount,
          totals.tdsAmount,
          totals.finalBillAmount,
          id,
        ]
      );
      await replaceLines(connection, id, lines);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE b.bill_id = ? LIMIT 1`,
        [id]
      );
      const savedLines = await loadLines(connection, id);
      sendSuccess(response, mapBillRow(headerRows[0], savedLines), 'Agent commission bill updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bill id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAgentCommissionBill SET status = 'Cancelled' WHERE bill_id = ? AND status <> 'Cancelled'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Agent commission bill not found.');
    sendSuccess(response, { billId: id, status: 'Cancelled' });
  })
);

export default router;