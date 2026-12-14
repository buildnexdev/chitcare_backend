/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the agent report routes for the agent reports.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/*
 * This function is used to define the strOrNull type.
*/
const strOrNull = (value: unknown) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text : null;
};

/*
 * This function is used to define the dateOrNull type.
*/
const dateOrNull = (value: unknown) => {
  const text = strOrNull(value);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const m = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
};

/*
 * This function is used to define the num type.
*/
const num = (value: unknown) => Number(value ?? 0);

/*
 * This function is used to define the isoDate type.
*/
const isoDate = (value: unknown) => (value ? String(value).slice(0, 10) : null);

/*
 * This function is used to define the applyDateRangeFilter type.
*/
const applyDateRangeFilter = (
  where: string,
  params: Array<string | number>,
  dateRange: string | null,
  column: string
) => {
  const range = (dateRange ?? 'All').toLowerCase();
  if (range === 'current month' || range === 'this month') {
    return {
      where: `${where} AND ${column} >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`,
      params,
    };
  }
  if (range === 'current year' || range === 'this year') {
    return {
      where: `${where} AND ${column} >= DATE_FORMAT(CURDATE(), '%Y-01-01')`,
      params,
    };
  }
  return { where, params };
};

/*
 * This function is used to define the isPartTwo type.
*/
const isPartTwo = (partNo: string | null | undefined) => {
  const p = String(partNo ?? '')
    .trim()
    .toLowerCase();
  return p === '2' || p === 'ii' || p === '2nd' || p === 'second' || p === 'inst2';
};

/*
 * This function is used to define the isPartOne type.
*/
const isPartOne = (partNo: string | null | undefined) => {
  const p = String(partNo ?? '')
    .trim()
    .toLowerCase();
  if (!p) return true;
  return p === '1' || p === 'i' || p === '1st' || p === 'first' || p === 'inst1';
};

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );

    const agentParams: Array<string | number> = [];
    let agentSql = `
      SELECT DISTINCT a.agent_id, a.agent_name, aba.branch_id
      FROM tblAgent a
      LEFT JOIN tblAgentBranchAssignment aba
        ON aba.agent_id = a.agent_id AND aba.is_current = 1
      WHERE a.agent_status = 'Active'`;
    if (branchId) {
      agentSql += ` AND (aba.branch_id = ? OR aba.branch_id IS NULL)`;
      agentParams.push(branchId);
    }
    agentSql += ` ORDER BY a.agent_name ASC LIMIT 1000`;
    const [agents] = await pool.query<RowDataPacket[]>(agentSql, agentParams);

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
      })),
      agents: agents.map((row) => ({
        agentId: Number(row.agent_id),
        agentName: row.agent_name,
        branchId: row.branch_id != null ? Number(row.branch_id) : null,
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
    });
  })
);

router.get(
  '/commission-payable',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE b.branch_id = ? AND b.status IN ('Pending', 'Active')`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'b.billing_date'));

    const [billRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         b.bill_id,
         b.agent_id,
         COALESCE(b.agent_name, a.agent_name, 'Direct') AS agent_name,
         b.final_bill_amount,
         COALESCE(pay.paid, 0) AS paid
       FROM tblAgentCommissionBill b
       LEFT JOIN tblAgent a ON a.agent_id = b.agent_id
       LEFT JOIN (
         SELECT bill_id, SUM(amount) AS paid
         FROM tblAgentCommissionPayment
         WHERE status = 'Active'
         GROUP BY bill_id
       ) pay ON pay.bill_id = b.bill_id
       ${where}`,
      params
    );

    const outstandingBills = billRows
      .map((row) => ({
        billId: Number(row.bill_id),
        agentId: row.agent_id != null ? Number(row.agent_id) : 0,
        agentName: row.agent_name ?? 'Direct',
        finalBillAmount: num(row.final_bill_amount),
        paid: num(row.paid),
        outstanding: Math.max(num(row.final_bill_amount) - num(row.paid), 0),
      }))
      .filter((row) => row.outstanding > 0.005);

    const billIds = outstandingBills.map((b) => b.billId);
    const lineSplit = new Map<number, { hasSplit: boolean; inst1Base: number; inst2Base: number }>();

    if (billIds.length) {
      const placeholders = billIds.map(() => '?').join(',');
      const [lineRows] = await pool.query<RowDataPacket[]>(
        `SELECT bill_id, part_no, amount
         FROM tblAgentCommissionBillLine
         WHERE selected = 1 AND bill_id IN (${placeholders})`,
        billIds
      );

      for (const billId of billIds) {
        const lines = lineRows.filter((l) => Number(l.bill_id) === billId);
        let inst1Base = 0;
        let inst2Base = 0;
        let hasSplit = false;
        for (const line of lines) {
          if (isPartTwo(line.part_no)) {
            hasSplit = true;
            inst2Base += num(line.amount);
          } else if (isPartOne(line.part_no)) {
            inst1Base += num(line.amount);
          } else {
            inst1Base += num(line.amount);
          }
        }
        if (!hasSplit) {
          const bill = outstandingBills.find((b) => b.billId === billId);
          inst1Base = bill?.finalBillAmount ?? inst1Base;
          inst2Base = 0;
        }
        lineSplit.set(billId, { hasSplit, inst1Base, inst2Base });
      }
    }

    const agentMap = new Map<
      string,
      { agentName: string; inst1: number; inst2: number; total: number }
    >();

    for (const bill of outstandingBills) {
      const key = `${bill.agentId}:${bill.agentName}`;
      if (!agentMap.has(key)) {
        agentMap.set(key, { agentName: bill.agentName, inst1: 0, inst2: 0, total: 0 });
      }
      const bucket = agentMap.get(key)!;
      const split = lineSplit.get(bill.billId);
      const finalAmt = bill.finalBillAmount > 0 ? bill.finalBillAmount : bill.outstanding;

      if (split?.hasSplit && split.inst1Base + split.inst2Base > 0) {
        const ratio = bill.outstanding / finalAmt;
        bucket.inst1 += split.inst1Base * ratio;
        bucket.inst2 += split.inst2Base * ratio;
      } else {
        bucket.inst1 += bill.outstanding;
      }
      bucket.total += bill.outstanding;
    }

    const data = [...agentMap.values()]
      .map((row) => ({
        agentName: row.agentName,
        inst1: Math.round(row.inst1 * 100) / 100,
        inst2: Math.round(row.inst2 * 100) / 100,
        total: Math.round(row.total * 100) / 100,
      }))
      .sort((a, b) => a.agentName.localeCompare(b.agentName));

    const totals = data.reduce(
      (acc, row) => ({
        inst1: acc.inst1 + row.inst1,
        inst2: acc.inst2 + row.inst2,
        total: acc.total + row.total,
      }),
      { inst1: 0, inst2: 0, total: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No commission payable records found');
      return;
    }

    sendSuccess(response, { data, totals, filters: { branchId, dateRange } });
  })
);

router.get(
  '/agent-wise-enroll',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const agentId = intOrNull(request.query.agentId);

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE g.branch_id = ? AND gm.member_status NOT IN ('Cancelled', 'Withdrawn')`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(
      where,
      params,
      dateRange,
      'COALESCE(gm.enrollment_date, DATE(gm.created_at))'
    ));

    if (agentId) {
      where += ` AND gm.agent_id = ?`;
      params.push(agentId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         gm.ticket_number,
         COALESCE(m.member_name, CONCAT('Member #', gm.member_id)) AS subscriber_name,
         COALESCE(gm.enrollment_date, DATE(gm.created_at)) AS enroll_date,
         COALESCE(NULLIF(gf.total_chit_value, 0), gm.subscription_amount, 0) AS chit_amount,
         a.agent_name
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblAgent a ON a.agent_id = gm.agent_id
       ${where}
       ORDER BY enroll_date ASC, g.group_code ASC, gm.ticket_number ASC`,
      params
    );

    const data = rows.map((row) => ({
      chitReference: `${row.group_code ?? ''}-${row.ticket_number ?? ''}`,
      subscriberName: row.subscriber_name ?? '',
      enrollDate: isoDate(row.enroll_date),
      chitAmount: num(row.chit_amount),
      agentName: row.agent_name ?? 'Direct',
    }));

    const totals = { chitAmount: data.reduce((s, r) => s + r.chitAmount, 0) };

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No agent wise enrollment records found');
      return;
    }

    sendSuccess(response, { data, totals, filters: { branchId, dateRange, agentId } });
  })
);

/*
 * This function is used to define the resolveDateWindow type.
*/
const resolveDateWindow = (dateRange: string | null) => {
  const range = (dateRange ?? 'Current Year').toLowerCase();
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  if (range === 'current month' || range === 'this month') {
    const from = new Date(today.getFullYear(), today.getMonth(), 1);
    return { fromDate: iso(from), toDate: iso(today) };
  }
  if (range === 'all') {
    return { fromDate: null as string | null, toDate: iso(today) };
  }
  const from = new Date(today.getFullYear(), 0, 1);
  return { fromDate: iso(from), toDate: iso(today) };
};

router.get(
  '/ledger-summary',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    if (!branchId) throw AppError.validation('Branch is required.');

    const { fromDate, toDate } = resolveDateWindow(dateRange);

    const [agents] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT a.agent_id, a.agent_name
       FROM tblAgent a
       LEFT JOIN tblAgentBranchAssignment aba
         ON aba.agent_id = a.agent_id AND aba.is_current = 1
       WHERE a.agent_status = 'Active'
         AND (aba.branch_id = ? OR aba.branch_id IS NULL)
       ORDER BY a.agent_name ASC`,
      [branchId]
    );

    const data = [];
    for (const agent of agents) {
      const agentId = Number(agent.agent_id);
      const agentName = agent.agent_name ?? '';

      const [billAgg] = await pool.query<RowDataPacket[]>(
        `SELECT
           COALESCE(SUM(CASE WHEN (? IS NOT NULL AND b.billing_date < ?) THEN b.total_bill_amount ELSE 0 END), 0) AS opening_billing,
           COALESCE(SUM(CASE WHEN (? IS NOT NULL AND b.billing_date < ?) THEN b.final_bill_amount ELSE 0 END), 0) AS opening_provision,
           COALESCE(SUM(CASE
             WHEN (? IS NULL OR b.billing_date >= ?) AND (? IS NULL OR b.billing_date <= ?)
             THEN b.total_bill_amount ELSE 0 END), 0) AS current_billing,
           COALESCE(SUM(CASE
             WHEN (? IS NULL OR b.billing_date >= ?) AND (? IS NULL OR b.billing_date <= ?)
             THEN b.tds_amount ELSE 0 END), 0) AS tds,
           COALESCE(SUM(CASE
             WHEN (? IS NULL OR b.billing_date >= ?) AND (? IS NULL OR b.billing_date <= ?)
             THEN b.final_bill_amount ELSE 0 END), 0) AS billing
         FROM tblAgentCommissionBill b
         WHERE b.branch_id = ? AND b.agent_id = ? AND b.status IN ('Pending', 'Active')`,
        [
          fromDate,
          fromDate,
          fromDate,
          fromDate,
          fromDate,
          fromDate,
          toDate,
          toDate,
          fromDate,
          fromDate,
          toDate,
          toDate,
          fromDate,
          fromDate,
          toDate,
          toDate,
          branchId,
          agentId,
        ]
      );

      const [payAgg] = await pool.query<RowDataPacket[]>(
        `SELECT
           COALESCE(SUM(CASE WHEN (? IS NOT NULL AND p.payment_date < ?) THEN p.amount ELSE 0 END), 0) AS opening_payments,
           COALESCE(SUM(CASE
             WHEN (? IS NULL OR p.payment_date >= ?) AND (? IS NULL OR p.payment_date <= ?)
             THEN p.amount ELSE 0 END), 0) AS payments
         FROM tblAgentCommissionPayment p
         WHERE p.branch_id = ? AND p.agent_id = ? AND p.status = 'Active'`,
        [fromDate, fromDate, fromDate, fromDate, toDate, toDate, branchId, agentId]
      );

      const openingBilling = num(billAgg[0]?.opening_billing);
      const openingProvision = num(billAgg[0]?.opening_provision) - num(payAgg[0]?.opening_payments);
      const currentProvision = num(billAgg[0]?.billing);
      const tds = num(billAgg[0]?.tds);
      const billing = num(billAgg[0]?.billing);
      const payments = num(payAgg[0]?.payments);
      const closingBilling = openingBilling + num(billAgg[0]?.current_billing) - payments;
      const closingProvision = openingProvision + currentProvision - payments;

      if (
        Math.abs(openingProvision) < 0.005 &&
        Math.abs(openingBilling) < 0.005 &&
        Math.abs(currentProvision) < 0.005 &&
        Math.abs(billing) < 0.005 &&
        Math.abs(payments) < 0.005
      ) {
        continue;
      }

      data.push({
        sno: data.length + 1,
        agentName,
        openingBalanceProvision: Math.round(openingProvision * 100) / 100,
        openingBilling: Math.round(openingBilling * 100) / 100,
        currentProvision: Math.round(currentProvision * 100) / 100,
        tds: Math.round(tds * 100) / 100,
        billing: Math.round(billing * 100) / 100,
        payments: Math.round(payments * 100) / 100,
        closingProvision: Math.round(closingProvision * 100) / 100,
        closingBilling: Math.round(closingBilling * 100) / 100,
      });
    }

    if (!data.length) {
      sendNoData(response, { data, fromDate, toDate }, 'No agent ledger summary found');
      return;
    }

    sendSuccess(response, {
      data,
      fromDate,
      toDate,
      filters: { branchId, dateRange },
    });
  })
);

router.get(
  '/business-agent',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const reportDate = dateOrNull(request.query.reportDate) ?? isoDate(new Date().toISOString());
    const businessFrom = dateOrNull(request.query.businessFrom);
    const businessTo = dateOrNull(request.query.businessTo) ?? reportDate;
    const tdsPercent = Number(request.query.tdsPercent ?? 0) || 0;

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Agent is required.');

    const [agentRows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_name FROM tblAgent WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );
    const agentName = agentRows[0]?.agent_name ?? '';

    const params: Array<string | number> = [branchId, agentId];
    let where = `WHERE l.selected = 1 AND b.branch_id = ? AND b.agent_id = ? AND b.status IN ('Pending', 'Active')`;
    if (businessFrom) {
      where += ` AND COALESCE(l.receipt_date, b.billing_date) >= ?`;
      params.push(businessFrom);
    }
    if (businessTo) {
      where += ` AND COALESCE(l.receipt_date, b.billing_date) <= ?`;
      params.push(businessTo);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         l.group_code,
         l.ticket_number,
         l.member_name,
         l.receipt_date,
         l.receipt_series,
         l.receipt_no,
         l.mode,
         l.chit_amount,
         l.part_no,
         l.amount,
         l.tds_amount,
         b.tds_percent
       FROM tblAgentCommissionBillLine l
       INNER JOIN tblAgentCommissionBill b ON b.bill_id = l.bill_id
       ${where}
       ORDER BY COALESCE(l.receipt_date, b.billing_date) ASC, l.line_id ASC`,
      params
    );

    const data = rows.map((row) => {
      const amount = num(row.amount);
      const tds =
        num(row.tds_amount) > 0
          ? num(row.tds_amount)
          : Math.round(amount * (tdsPercent || num(row.tds_percent)) * 100) / 10000;
      const netAmt = Math.round((amount - tds) * 100) / 100;
      return {
        chitRef: `${row.group_code ?? ''} / ${row.ticket_number ?? ''}`.trim(),
        memberName: row.member_name ?? '',
        rectDate: isoDate(row.receipt_date),
        rectRef: [row.receipt_series, row.receipt_no].filter(Boolean).join(' / '),
        mode: row.mode ?? '',
        chitAmt: num(row.chit_amount),
        part: row.part_no ?? '',
        amount,
        tds: Math.round(tds * 100) / 100,
        netAmt,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        chitAmt: acc.chitAmt + row.chitAmt,
        amount: acc.amount + row.amount,
        tds: acc.tds + row.tds,
        netAmt: acc.netAmt + row.netAmt,
      }),
      { chitAmt: 0, amount: 0, tds: 0, netAmt: 0 }
    );

    if (!data.length) {
      sendNoData(
        response,
        { data, totals, agentName, reportDate, businessFrom, businessTo },
        'No business agent commission lines found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      agentName,
      reportDate,
      businessFrom,
      businessTo,
      tdsPercent,
      filters: { branchId, agentId },
    });
  })
);

export default router;