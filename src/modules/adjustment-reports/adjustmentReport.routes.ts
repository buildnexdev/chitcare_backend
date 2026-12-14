/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the adjustment report routes for the adjustment reports.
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

const receiptNoExpr = `CASE
  WHEN r.receipt_series IS NOT NULL AND r.receipt_no IS NOT NULL
    THEN CONCAT(r.receipt_series, '/', r.receipt_no)
  ELSE COALESCE(r.receipt_no, r.receipt_number, CAST(r.receipt_id AS CHAR))
END`;

const chitRefExpr = `TRIM(CONCAT(
  COALESCE(g.group_code, r.chit_group_name, ''),
  ' ',
  COALESCE(r.ticket_number, gm.ticket_number, '')
))`;

const subscriberExpr = `COALESCE(
  NULLIF(TRIM(r.subscriber_name), ''),
  m.member_name,
  ''
)`;

const modeExpr = `UPPER(COALESCE(r.mode, r.payment_mode, ''))`;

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
    let agentSql = `SELECT a.agent_id, a.agent_code, a.agent_name, ba.branch_id
                    FROM tblAgent a
                    LEFT JOIN tblAgentBranchAssignment ba
                      ON ba.agent_id = a.agent_id AND ba.is_current = 1
                    WHERE a.agent_status = 'Active'`;
    if (branchId) {
      agentSql += ` AND ba.branch_id = ?`;
      agentParams.push(branchId);
    }
    agentSql += ` ORDER BY a.agent_name ASC LIMIT 500`;
    const [agents] = await pool.query<RowDataPacket[]>(agentSql, agentParams);

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
      })),
      agents: agents.map((row) => ({
        agentId: Number(row.agent_id),
        agentCode: row.agent_code,
        agentName: row.agent_name,
        branchId: row.branch_id ? Number(row.branch_id) : null,
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
      reportOrders: ['Date', 'Chit Reference', 'Subscriber Name', 'Amount'],
    });
  })
);

/*
 * This function is used to define the loadAdjustmentRows type.
*/
const loadAdjustmentRows = async (args: {
  branchId: number;
  dateRange: string;
  reportOrder?: string | null;
  modeLike: string[];
  agentId?: number | null;
}) => {
  let where = `WHERE r.branch_id = ?
                 AND COALESCE(r.status, 'Active') <> 'Cancelled'
                 AND (
                   ${args.modeLike.map(() => `${modeExpr} LIKE ?`).join(' OR ')}
                 )`;
  let params: Array<string | number> = [
    args.branchId,
    ...args.modeLike.map((m) => `%${m.toUpperCase()}%`),
  ];

  if (args.agentId) {
    where += ` AND COALESCE(r.collection_agent_id, gm.agent_id) = ?`;
    params.push(args.agentId);
  }

  ({ where, params } = applyDateRangeFilter(where, params, args.dateRange, 'r.receipt_date'));

  let orderBy = `r.receipt_date ASC, r.receipt_id ASC`;
  const order = (args.reportOrder ?? 'Date').toLowerCase();
  if (order.includes('chit')) orderBy = `${chitRefExpr} ASC, ${orderBy}`;
  else if (order.includes('subscriber') || order.includes('name')) {
    orderBy = `${subscriberExpr} ASC, ${orderBy}`;
  } else if (order === 'amount') {
    orderBy = `COALESCE(r.receipt_amount, 0) DESC, ${orderBy}`;
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       r.receipt_date,
       ${receiptNoExpr} AS receipt_no,
       ${chitRefExpr} AS chit_ref,
       ${subscriberExpr} AS subscriber_name,
       COALESCE(r.receipt_amount, 0) AS receipt_amount,
       r.adjusted_from,
       r.adjusted_to,
       COALESCE(r.subscription_amount, 0) AS subscription_amount,
       COALESCE(r.penalty, 0) AS penalty,
       COALESCE(r.charges, 0) AS charges,
       COALESCE(r.incentive, 0) AS incentive,
       COALESCE(r.total_charges, 0) AS total_charges,
       a.agent_name
     FROM tblReceipt r
     LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
     LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
     LEFT JOIN tblMember m ON m.member_id = gm.member_id
     LEFT JOIN tblAgent a ON a.agent_id = COALESCE(r.collection_agent_id, gm.agent_id)
     ${where}
     ORDER BY ${orderBy}`,
    params
  );

  return rows;
};

router.get(
  '/bp-adjustment',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Date';

    if (!branchId) throw AppError.validation('Branch is required.');

    const rows = await loadAdjustmentRows({
      branchId,
      dateRange,
      reportOrder,
      modeLike: ['B.P', 'BP ADJUST', 'BID PAY'],
    });

    const data = rows.map((row) => ({
      receiptDate: isoDate(row.receipt_date),
      receiptNo: row.receipt_no ?? '',
      chitReference: row.chit_ref ?? '',
      subscriberName: row.subscriber_name ?? '',
      rectAmt: num(row.receipt_amount),
      bidderChitRef: row.adjusted_from ?? '',
      subAmt: num(row.subscription_amount),
      penalty: num(row.penalty),
      verifCharges: num(row.charges) || num(row.total_charges),
    }));

    const totals = data.reduce(
      (acc, row) => ({
        rectAmt: acc.rectAmt + row.rectAmt,
        subAmt: acc.subAmt + row.subAmt,
        penalty: acc.penalty + row.penalty,
        verifCharges: acc.verifCharges + row.verifCharges,
      }),
      { rectAmt: 0, subAmt: 0, penalty: 0, verifCharges: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No BP adjustment records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, dateRange, reportOrder },
    });
  })
);

router.get(
  '/agent-commission',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Date';

    if (!branchId) throw AppError.validation('Branch is required.');

    const rows = await loadAdjustmentRows({
      branchId,
      dateRange,
      reportOrder,
      agentId,
      modeLike: ['AGENT COMMISSION', 'COMMISSION'],
    });

    const data = rows.map((row, index) => ({
      sno: index + 1,
      receiptDate: isoDate(row.receipt_date),
      receiptNo: row.receipt_no ?? '',
      chitReference: row.chit_ref ?? '',
      subscriberName: row.subscriber_name ?? '',
      agentName: row.agent_name ?? '',
      rectAmt: num(row.receipt_amount),
      subAmt: num(row.subscription_amount),
      penalty: num(row.penalty),
      charges: num(row.charges) || num(row.incentive),
    }));

    const totals = data.reduce(
      (acc, row) => ({
        rectAmt: acc.rectAmt + row.rectAmt,
        subAmt: acc.subAmt + row.subAmt,
        penalty: acc.penalty + row.penalty,
        charges: acc.charges + row.charges,
      }),
      { rectAmt: 0, subAmt: 0, penalty: 0, charges: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No agent commission adjustment records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, agentId, dateRange, reportOrder },
    });
  })
);

router.get(
  '/transfer-adjustments',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Date';

    if (!branchId) throw AppError.validation('Branch is required.');

    const rows = await loadAdjustmentRows({
      branchId,
      dateRange,
      reportOrder,
      modeLike: ['TRANSFER'],
    });

    const data = rows.map((row, index) => ({
      sno: index + 1,
      receiptDate: isoDate(row.receipt_date),
      receiptNo: row.receipt_no ?? '',
      chitReference: row.chit_ref ?? '',
      subName: row.subscriber_name ?? '',
      rectAmt: num(row.receipt_amount),
      transferFrom: row.adjusted_from ?? '',
      subAmt: num(row.subscription_amount),
      penalty: num(row.penalty),
      incCharges: num(row.incentive) || num(row.charges),
    }));

    const totals = data.reduce(
      (acc, row) => ({
        rectAmt: acc.rectAmt + row.rectAmt,
        subAmt: acc.subAmt + row.subAmt,
        penalty: acc.penalty + row.penalty,
        incCharges: acc.incCharges + row.incCharges,
      }),
      { rectAmt: 0, subAmt: 0, penalty: 0, incCharges: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals, count: 0 }, 'No transfer adjustment records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      count: data.length,
      filters: { branchId, dateRange, reportOrder },
    });
  })
);

router.get(
  '/removal-adjustments',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Date';

    if (!branchId) throw AppError.validation('Branch is required.');

    const rows = await loadAdjustmentRows({
      branchId,
      dateRange,
      reportOrder,
      modeLike: ['CANCELLED ADJUSTMENT', 'REMOVAL', 'CANCEL ADJUST'],
    });

    const data = rows.map((row) => ({
      receiptDate: isoDate(row.receipt_date),
      receiptNo: row.receipt_no ?? '',
      chitReference: row.chit_ref ?? '',
      subscriberName: row.subscriber_name ?? '',
      adjustmentChitRef: row.adjusted_from || row.adjusted_to || '',
      subAmt: num(row.subscription_amount),
      penalty: num(row.penalty),
      incCharges: num(row.incentive),
      others: num(row.charges) || num(row.total_charges),
      rectAmt: num(row.receipt_amount),
    }));

    const totals = data.reduce(
      (acc, row) => ({
        subAmt: acc.subAmt + row.subAmt,
        penalty: acc.penalty + row.penalty,
        incCharges: acc.incCharges + row.incCharges,
        others: acc.others + row.others,
        rectAmt: acc.rectAmt + row.rectAmt,
      }),
      { subAmt: 0, penalty: 0, incCharges: 0, others: 0, rectAmt: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No removal adjustment records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, dateRange, reportOrder },
    });
  })
);

export default router;
