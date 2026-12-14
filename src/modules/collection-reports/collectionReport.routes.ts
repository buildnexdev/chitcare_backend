/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the collection report routes for the collection reports.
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

const modeExpr = `UPPER(COALESCE(r.mode, r.payment_mode, ''))`;

/*
 * This function is used to define the isCashMode type.
*/
const isCashMode = (mode: string) =>
  !mode || mode.includes('CASH') || mode === 'C';

/*
 * This function is used to define the isChequeMode type.
*/
const isChequeMode = (mode: string) =>
  mode.includes('CHEQUE') || mode.includes('DD') || mode.includes('DEMAND');

/*
 * This function is used to define the applyDateRangeFilter type.
*/
const applyDateRangeFilter = (
  where: string,
  params: Array<string | number>,
  dateRange: string | null,
  column: string,
  fromDate?: string | null,
  toDate?: string | null
) => {
  if (fromDate && toDate) {
    return {
      where: `${where} AND ${column} BETWEEN ? AND ?`,
      params: [...params, fromDate, toDate],
    };
  }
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

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );

    const groupParams: Array<string | number> = [];
    let groupSql = `SELECT group_id, group_code, group_name, branch_id, chit_type, group_status
                    FROM tblChitGroup WHERE 1=1`;
    if (branchId) {
      groupSql += ` AND branch_id = ?`;
      groupParams.push(branchId);
    }
    groupSql += ` ORDER BY group_code ASC LIMIT 500`;
    const [groups] = await pool.query<RowDataPacket[]>(groupSql, groupParams);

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
      groups: groups.map((row) => ({
        groupId: Number(row.group_id),
        groupCode: row.group_code,
        groupName: row.group_name,
        branchId: Number(row.branch_id),
        chitType: row.chit_type,
        groupStatus: row.group_status,
      })),
      agents: agents.map((row) => ({
        agentId: Number(row.agent_id),
        agentCode: row.agent_code,
        agentName: row.agent_name,
        branchId: row.branch_id ? Number(row.branch_id) : null,
      })),
      reportOrders: ['Receipts', 'Chit Ref', 'Subscriber'],
      collectionModes: ['ALL', 'Cash', 'Cheque', 'Adjust', 'Online'],
      dateRanges: ['All', 'Current Month', 'Current Year'],
      groupTypes: ['All', 'Monthly', 'Daily', 'Weekly'],
    });
  })
);

/*
 * This function is used to define the mapReceiptMoney type.
*/
const mapReceiptMoney = (row: RowDataPacket) => {
  const mode = String(row.mode_value ?? '').toUpperCase();
  const amount = num(row.receipt_amount);
  const subscription = num(row.subscription_amount) || amount;
  const penalty = num(row.penalty);
  const discount = num(row.discount);
  const others =
    num(row.charges) +
    num(row.bank_charges) +
    num(row.other_charges) +
    num(row.enrollment_fee) +
    num(row.inc_charge) +
    num(row.verif_charge);
  const adjust = num(row.future_amount) + num(row.less_at_cr);
  const cash = isCashMode(mode) ? amount : 0;
  const chequeDd = isChequeMode(mode) ? amount : 0;
  return { amount, subscription, penalty, discount, others, adjust, cash, chequeDd, mode };
};

router.get(
  '/daily-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const reportDate = dateOrNull(request.query.date);
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Receipts';
    const collectionMode = strOrNull(request.query.collectionMode) ?? 'ALL';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!reportDate) throw AppError.validation('Date is required.');

    const params: Array<string | number> = [branchId, reportDate];
    let where = `WHERE r.branch_id = ? AND r.receipt_date = ? AND r.status = 'Active'`;

    if (collectionMode && collectionMode !== 'ALL') {
      if (collectionMode.toLowerCase() === 'cash') {
        where += ` AND (${modeExpr} LIKE '%CASH%' OR ${modeExpr} = '' OR ${modeExpr} = 'C')`;
      } else if (collectionMode.toLowerCase() === 'cheque') {
        where += ` AND (${modeExpr} LIKE '%CHEQUE%' OR ${modeExpr} LIKE '%DD%')`;
      } else if (collectionMode.toLowerCase() === 'adjust') {
        where += ` AND (COALESCE(r.future_amount,0) > 0 OR COALESCE(r.adjusted_from,'') <> '')`;
      } else if (collectionMode.toLowerCase() === 'online') {
        where += ` AND (${modeExpr} LIKE '%ONLINE%' OR ${modeExpr} LIKE '%RTGS%' OR ${modeExpr} LIKE '%NEFT%' OR ${modeExpr} LIKE '%UPI%')`;
      }
    }

    const orderBy =
      reportOrder === 'Chit Ref'
        ? 'g.group_code ASC, r.ticket_number ASC, r.receipt_id ASC'
        : reportOrder === 'Subscriber'
          ? 'r.subscriber_name ASC, r.receipt_id ASC'
          : 'r.receipt_id ASC';

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_id,
         r.tr_no,
         r.receipt_number,
         r.receipt_no,
         r.ticket_number,
         r.subscriber_name,
         r.receipt_amount,
         r.subscription_amount,
         r.penalty,
         r.discount,
         r.charges,
         r.bank_charges,
         r.other_charges,
         r.enrollment_fee,
         r.inc_charge,
         r.verif_charge,
         r.future_amount,
         r.less_at_cr,
         r.cheque_number,
         r.group_member_id,
         g.group_code,
         ${modeExpr} AS mode_value,
         CASE
           WHEN EXISTS (
             SELECT 1 FROM tblAuctionEntry ae
             WHERE ae.group_member_id = r.group_member_id AND ae.status = 'Active'
           ) THEN 'PS' ELSE 'NPS'
         END AS position
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       ${where}
       ORDER BY ${orderBy}`,
      params
    );

    const data = rows.map((row) => {
      const money = mapReceiptMoney(row);
      const chitRef = [row.group_code, row.ticket_number].filter(Boolean).join('/');
      const subName = `(${row.position || 'NPS'}) ${row.subscriber_name || ''}`.trim();
      return {
        trNo: row.tr_no ?? '',
        rectNo: row.receipt_no || row.receipt_number,
        chitRef,
        subName,
        cash: money.cash,
        chequeDd: money.chequeDd,
        adjust: money.adjust,
        chqNo: row.cheque_number ?? '',
        discount: money.discount,
        subscription: money.subscription,
        penalty: money.penalty,
        others: money.others,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        cash: acc.cash + row.cash,
        chequeDd: acc.chequeDd + row.chequeDd,
        adjust: acc.adjust + row.adjust,
        discount: acc.discount + row.discount,
        subscription: acc.subscription + row.subscription,
        penalty: acc.penalty + row.penalty,
        others: acc.others + row.others,
        grand: acc.grand + row.cash + row.chequeDd + row.adjust,
      }),
      {
        cash: 0,
        chequeDd: 0,
        adjust: 0,
        discount: 0,
        subscription: 0,
        penalty: 0,
        others: 0,
        grand: 0,
      }
    );

    if (!data.length) {
      sendNoData(response, { data, totals, count: 0 }, 'No collections found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      count: data.length,
      filters: { branchId, date: reportDate, reportOrder, collectionMode },
    });
  })
);

router.get(
  '/day-to-day-form2',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate);

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(
      where,
      params,
      dateRange,
      'r.receipt_date',
      fromDate,
      toDate
    ));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_date,
         SUM(r.receipt_amount) AS chit_collection,
         SUM(COALESCE(r.penalty, 0)) AS penalty,
         SUM(COALESCE(r.bank_charges, 0)) AS bank_charges,
         SUM(COALESCE(r.enrollment_fee, 0)) AS chit_regn_receipt,
         SUM(
           CASE
             WHEN UPPER(COALESCE(g.chit_type, '')) = 'DAILY'
             THEN COALESCE(r.future_amount, 0) ELSE 0
           END
         ) AS daily_suspense,
         SUM(
           CASE
             WHEN UPPER(COALESCE(g.chit_type, '')) <> 'DAILY'
             THEN COALESCE(r.future_amount, 0) ELSE 0
           END
         ) AS monthly_suspense,
         SUM(
           COALESCE((
             SELECT ae.dividend
             FROM tblAuctionEntry ae
             WHERE ae.group_id = r.group_id
               AND ae.installment_no = r.installment_to
               AND ae.status = 'Active'
             ORDER BY ae.auction_entry_id DESC
             LIMIT 1
           ), 0)
         ) AS dividend
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       ${where}
       GROUP BY r.receipt_date
       ORDER BY r.receipt_date ASC`,
      params
    );

    const data = rows.map((row) => {
      const chitCollection = num(row.chit_collection);
      const penalty = num(row.penalty);
      const postage = 0;
      const bankCharges = num(row.bank_charges);
      const chitRegnReceipt = num(row.chit_regn_receipt);
      return {
        rectDate: isoDate(row.receipt_date),
        chitCollection,
        penalty,
        postage,
        bankCharges,
        chitRegnReceipt,
        total: chitCollection + penalty + postage + bankCharges + chitRegnReceipt,
        dailyChitSuspense: num(row.daily_suspense),
        monthlyChitSuspense: num(row.monthly_suspense),
        dividend: num(row.dividend),
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        chitCollection: acc.chitCollection + row.chitCollection,
        penalty: acc.penalty + row.penalty,
        postage: acc.postage + row.postage,
        bankCharges: acc.bankCharges + row.bankCharges,
        chitRegnReceipt: acc.chitRegnReceipt + row.chitRegnReceipt,
        total: acc.total + row.total,
        dailyChitSuspense: acc.dailyChitSuspense + row.dailyChitSuspense,
        monthlyChitSuspense: acc.monthlyChitSuspense + row.monthlyChitSuspense,
        dividend: acc.dividend + row.dividend,
      }),
      {
        chitCollection: 0,
        penalty: 0,
        postage: 0,
        bankCharges: 0,
        chitRegnReceipt: 0,
        total: 0,
        dailyChitSuspense: 0,
        monthlyChitSuspense: 0,
        dividend: 0,
      }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No day-to-day collections found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, dateRange, fromDate, toDate },
    });
  })
);

router.get(
  '/monthly-analysis',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Month';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.receipt_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ${modeExpr} AS mode_value,
         r.receipt_amount,
         r.receipt_type,
         r.future_amount,
         r.adjusted_from,
         r.cheque_status
       FROM tblReceipt r
       ${where}`,
      params
    );

    let cash = 0;
    let cheque = 0;
    let chequeReturns = 0;
    let sf = 0;
    let bpAdjust = 0;
    let bpAdvance = 0;
    let general = 0;
    let agentCommissionAdj = 0;
    let srdAdj = 0;
    let rtgsNeft = 0;

    for (const row of rows) {
      const mode = String(row.mode_value ?? '').toUpperCase();
      const amount = num(row.receipt_amount);
      const type = String(row.receipt_type ?? '').toUpperCase();
      if (isCashMode(mode)) cash += amount;
      else if (isChequeMode(mode)) {
        if (String(row.cheque_status ?? '').toLowerCase().includes('return')) {
          chequeReturns += amount;
        } else {
          cheque += amount;
        }
      } else if (mode.includes('RTGS') || mode.includes('NEFT') || mode.includes('UPI') || mode.includes('ONLINE')) {
        rtgsNeft += amount;
      } else {
        general += amount;
      }

      if (type.includes('SELF') || type.includes('SF')) sf += amount;
      if (String(row.adjusted_from ?? '').toUpperCase().includes('BP') || type.includes('BID')) {
        bpAdjust += num(row.future_amount) || amount * 0;
      }
      if (type.includes('ADVANCE') || String(row.adjusted_from ?? '').toUpperCase().includes('ADV')) {
        bpAdvance += amount;
      }
      if (String(row.adjusted_from ?? '').toUpperCase().includes('COMM')) {
        agentCommissionAdj += amount;
      }
      if (String(row.adjusted_from ?? '').toUpperCase().includes('SRD')) {
        srdAdj += amount;
      }
    }

    const chequeNet = cheque - chequeReturns;
    const totalCollection =
      cash + chequeNet + sf + bpAdjust + bpAdvance + general + agentCommissionAdj + srdAdj + rtgsNeft;

    const lines = [
      { sno: 1, particular: 'Cash Collection', midAmount: null, amount: cash },
      { sno: 2, particular: 'Cheque Collection', midAmount: cheque, amount: null },
      { sno: null, particular: 'LESS :- Cheque Returns', midAmount: chequeReturns, amount: chequeNet },
      { sno: 3, particular: 'S.F. Collection', midAmount: null, amount: sf },
      { sno: 4, particular: 'B.P. Adjustments', midAmount: null, amount: bpAdjust },
      { sno: 5, particular: 'B.P. Advance', midAmount: null, amount: bpAdvance },
      { sno: 6, particular: 'General Collection', midAmount: null, amount: general },
      { sno: 7, particular: 'Agent Commission Adjust', midAmount: null, amount: agentCommissionAdj },
      { sno: 8, particular: 'S.R.D. Adjustment', midAmount: null, amount: srdAdj },
      { sno: 9, particular: 'RTGS / NEFT', midAmount: null, amount: rtgsNeft },
      { sno: null, particular: 'Total Collection', midAmount: null, amount: totalCollection, isTotal: true },
      {
        sno: null,
        particular: 'Collection In %',
        midAmount: null,
        amount: totalCollection > 0 ? 100 : 0,
        isPercent: true,
      },
    ];

    sendSuccess(response, {
      lines,
      totalCollection,
      filters: { branchId, dateRange },
    });
  })
);

router.get(
  '/agent-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const modeFilter = strOrNull(request.query.mode) ?? 'ALL';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Collection agent is required.');

    let where = `WHERE r.branch_id = ? AND r.collection_agent_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId, agentId];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.receipt_date'));

    if (modeFilter && modeFilter !== 'ALL') {
      if (modeFilter.toLowerCase() === 'cash') {
        where += ` AND (${modeExpr} LIKE '%CASH%' OR ${modeExpr} = '' OR ${modeExpr} = 'C')`;
      } else if (modeFilter.toLowerCase() === 'cheque') {
        where += ` AND (${modeExpr} LIKE '%CHEQUE%' OR ${modeExpr} LIKE '%DD%')`;
      }
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_date,
         r.receipt_number,
         r.receipt_no,
         r.ticket_number,
         r.subscriber_name,
         r.receipt_amount,
         r.subscription_amount,
         r.penalty,
         r.charges,
         r.other_charges,
         r.bank_charges,
         r.cheque_number,
         g.group_code
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       ${where}
       ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
      params
    );

    const data = rows.map((row) => {
      const receiptAmt = num(row.receipt_amount);
      const subAmt = num(row.subscription_amount) || receiptAmt;
      const stampMisc = num(row.charges) + num(row.bank_charges);
      const others = num(row.other_charges);
      return {
        receiptDate: isoDate(row.receipt_date),
        receiptNo: row.receipt_no || row.receipt_number,
        chitRef: [row.group_code, row.ticket_number].filter(Boolean).join(' '),
        subName: row.subscriber_name ?? '',
        receiptAmt,
        chqNo: row.cheque_number ?? '',
        subAmt,
        penalty: num(row.penalty),
        stampMisc,
        others,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        receiptAmt: acc.receiptAmt + row.receiptAmt,
        subAmt: acc.subAmt + row.subAmt,
        penalty: acc.penalty + row.penalty,
        stampMisc: acc.stampMisc + row.stampMisc,
        others: acc.others + row.others,
      }),
      { receiptAmt: 0, subAmt: 0, penalty: 0, stampMisc: 0, others: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No agent collections found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, agentId, dateRange, mode: modeFilter },
    });
  })
);

router.get(
  '/group-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const groupCode = strOrNull(request.query.groupCode);
    const groupType = strOrNull(request.query.groupType) ?? 'All';
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId];

    if (groupId) {
      where += ` AND r.group_id = ?`;
      params.push(groupId);
    } else if (groupCode) {
      where += ` AND g.group_code = ?`;
      params.push(groupCode);
    }

    if (groupType && groupType !== 'All') {
      where += ` AND g.chit_type = ?`;
      params.push(groupType);
    }

    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.receipt_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_date,
         r.receipt_number,
         r.receipt_no,
         r.subscriber_name,
         r.receipt_amount,
         r.subscription_amount,
         r.other_charges,
         r.charges,
         r.group_id,
         g.group_code,
         ${modeExpr} AS mode_value
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       ${where}
       ORDER BY g.group_code ASC, r.receipt_date ASC, r.receipt_id ASC`,
      params
    );

    const data = rows.map((row) => {
      const subAmt = num(row.subscription_amount) || num(row.receipt_amount);
      const others = num(row.other_charges) + num(row.charges);
      return {
        groupCode: row.group_code ?? '',
        groupId: row.group_id ? Number(row.group_id) : null,
        rectDate: isoDate(row.receipt_date),
        rectNo: row.receipt_no || row.receipt_number,
        mode: row.mode_value || 'Cash',
        subscriberName: row.subscriber_name ?? '',
        subAmt,
        others,
        rectAmt: num(row.receipt_amount),
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        subAmt: acc.subAmt + row.subAmt,
        others: acc.others + row.others,
        rectAmt: acc.rectAmt + row.rectAmt,
      }),
      { subAmt: 0, others: 0, rectAmt: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No group collections found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, groupId, groupCode, groupType, dateRange },
    });
  })
);

/*
 * This function is used to define the mapObcRow type.
*/
const mapObcRow = (row: RowDataPacket, branchName: string) => {
  const money = mapReceiptMoney(row);
  const totalAmt =
    money.cash + money.chequeDd + money.adjust + money.discount + money.others;
  return {
    branchName,
    branchId: Number(row.display_branch_id),
    receiptNo: row.receipt_no || row.receipt_number,
    rectDate: isoDate(row.receipt_date),
    chitReference: [row.group_code, row.ticket_number].filter(Boolean).join('/'),
    subscriberName: row.subscriber_name ?? '',
    cash: money.cash,
    cheque: money.chequeDd,
    chequeNo: row.cheque_number ?? '',
    bpAdj: money.adjust,
    discount: money.discount,
    others: money.others,
    totalAmt,
  };
};

router.get(
  '/obc-our-at-other',
  asyncHandler(async (request, response) => {
    const ourBranchId = intOrNull(request.query.ourBranchId ?? request.query.branchId);
    const otherBranchId = intOrNull(request.query.otherBranchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!ourBranchId) throw AppError.validation('Accessible branch is required.');

    let where = `WHERE g.branch_id = ?
                   AND COALESCE(r.collection_at_branch_id, r.branch_id) <> ?
                   AND r.status = 'Active'`;
    let params: Array<string | number> = [ourBranchId, ourBranchId];

    if (otherBranchId) {
      where += ` AND COALESCE(r.collection_at_branch_id, r.branch_id) = ?`;
      params.push(otherBranchId);
    }

    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.receipt_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_number,
         r.receipt_no,
         r.receipt_date,
         r.ticket_number,
         r.subscriber_name,
         r.receipt_amount,
         r.subscription_amount,
         r.penalty,
         r.discount,
         r.charges,
         r.bank_charges,
         r.other_charges,
         r.enrollment_fee,
         r.inc_charge,
         r.verif_charge,
         r.future_amount,
         r.less_at_cr,
         r.cheque_number,
         g.group_code,
         COALESCE(r.collection_at_branch_id, r.branch_id) AS display_branch_id,
         b.branchName AS display_branch_name,
         ${modeExpr} AS mode_value
       FROM tblReceipt r
       INNER JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblBranch b ON b.branchID = COALESCE(r.collection_at_branch_id, r.branch_id)
       ${where}
       ORDER BY b.branchName ASC, r.receipt_date ASC, r.receipt_id ASC`,
      params
    );

    const data = rows.map((row) => mapObcRow(row, row.display_branch_name ?? 'Other Branch'));
    const totals = data.reduce(
      (acc, row) => ({
        cash: acc.cash + row.cash,
        cheque: acc.cheque + row.cheque,
        bpAdj: acc.bpAdj + row.bpAdj,
        discount: acc.discount + row.discount,
        others: acc.others + row.others,
        totalAmt: acc.totalAmt + row.totalAmt,
      }),
      { cash: 0, cheque: 0, bpAdj: 0, discount: 0, others: 0, totalAmt: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No OBC collections found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { ourBranchId, otherBranchId, dateRange },
    });
  })
);

router.get(
  '/obc-other-at-our',
  asyncHandler(async (request, response) => {
    const ourBranchId = intOrNull(request.query.ourBranchId ?? request.query.branchId);
    const otherBranchId = intOrNull(request.query.otherBranchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!ourBranchId) throw AppError.validation('Accessible branch is required.');

    let where = `WHERE COALESCE(r.collection_at_branch_id, r.branch_id) = ?
                   AND g.branch_id <> ?
                   AND r.status = 'Active'`;
    let params: Array<string | number> = [ourBranchId, ourBranchId];

    if (otherBranchId) {
      where += ` AND g.branch_id = ?`;
      params.push(otherBranchId);
    }

    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.receipt_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_number,
         r.receipt_no,
         r.receipt_date,
         r.ticket_number,
         r.subscriber_name,
         r.receipt_amount,
         r.subscription_amount,
         r.penalty,
         r.discount,
         r.charges,
         r.bank_charges,
         r.other_charges,
         r.enrollment_fee,
         r.inc_charge,
         r.verif_charge,
         r.future_amount,
         r.less_at_cr,
         r.cheque_number,
         g.group_code,
         g.branch_id AS display_branch_id,
         b.branchName AS display_branch_name,
         ${modeExpr} AS mode_value
       FROM tblReceipt r
       INNER JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       ${where}
       ORDER BY b.branchName ASC, r.receipt_date ASC, r.receipt_id ASC`,
      params
    );

    const data = rows.map((row) => mapObcRow(row, row.display_branch_name ?? 'Other Branch'));
    const totals = data.reduce(
      (acc, row) => ({
        cash: acc.cash + row.cash,
        cheque: acc.cheque + row.cheque,
        bpAdj: acc.bpAdj + row.bpAdj,
        discount: acc.discount + row.discount,
        others: acc.others + row.others,
        totalAmt: acc.totalAmt + row.totalAmt,
      }),
      { cash: 0, cheque: 0, bpAdj: 0, discount: 0, others: 0, totalAmt: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No OBC collections found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { ourBranchId, otherBranchId, dateRange },
    });
  })
);

router.get(
  '/dcr-summary',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const reportDate = dateOrNull(request.query.date);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!reportDate) throw AppError.validation('Date is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_amount,
         r.subscription_amount,
         r.penalty,
         r.discount,
         r.charges,
         r.bank_charges,
         r.other_charges,
         r.enrollment_fee,
         r.inc_charge,
         r.verif_charge,
         r.future_amount,
         r.less_at_cr,
         r.receipt_type,
         r.adjusted_from,
         g.branch_id AS group_branch_id,
         COALESCE(r.collection_at_branch_id, r.branch_id) AS collect_branch_id,
         cb.branchName AS collect_branch_name,
         ${modeExpr} AS mode_value
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblBranch cb ON cb.branchID = COALESCE(r.collection_at_branch_id, r.branch_id)
       WHERE r.branch_id = ?
         AND r.receipt_date = ?
         AND r.status = 'Active'`,
      [branchId, reportDate]
    );

    type Bucket = {
      cash: number;
      cheque: number;
      bpAdj: number;
      sfCash: number;
      sfCheque: number;
      sfAdj: number;
    };
    const empty = (): Bucket => ({
      cash: 0,
      cheque: 0,
      bpAdj: 0,
      sfCash: 0,
      sfCheque: 0,
      sfAdj: 0,
    });

    const addTo = (bucket: Bucket, row: RowDataPacket, amount: number) => {
      const mode = String(row.mode_value ?? '').toUpperCase();
      const type = String(row.receipt_type ?? '').toUpperCase();
      const isSf = type.includes('SUIT') || type.includes('SF');
      const isAdj =
        num(row.future_amount) > 0 ||
        String(row.adjusted_from ?? '').length > 0 ||
        mode.includes('ADJ');

      if (isSf) {
        if (isAdj) bucket.sfAdj += amount;
        else if (isChequeMode(mode)) bucket.sfCheque += amount;
        else bucket.sfCash += amount;
        return;
      }
      if (isAdj || String(row.adjusted_from ?? '').toUpperCase().includes('BP')) {
        bucket.bpAdj += amount;
      } else if (isChequeMode(mode)) {
        bucket.cheque += amount;
      } else {
        bucket.cash += amount;
      }
    };

    const categories: Record<string, Bucket> = {
      Subscription: empty(),
      'Transfer Fee': empty(),
      'Verif Charge': empty(),
      Penalty: empty(),
      'Stams & Misc.': empty(),
      'Bank Charge': empty(),
      'D.F.D': empty(),
      Discount: empty(),
      'Inc Charge': empty(),
      Interest: empty(),
    };

    const otherBranchBuckets = new Map<string, Bucket>();

    for (const row of rows) {
      const amounts: Array<[string, number]> = [
        ['Subscription', num(row.subscription_amount) || num(row.receipt_amount)],
        ['Verif Charge', num(row.verif_charge)],
        ['Penalty', num(row.penalty)],
        ['Stams & Misc.', num(row.charges) + num(row.other_charges)],
        ['Bank Charge', num(row.bank_charges)],
        ['Discount', num(row.discount)],
        ['Inc Charge', num(row.inc_charge)],
      ];

      for (const [key, amount] of amounts) {
        if (!amount) continue;
        addTo(categories[key], row, amount);
      }

      const collectBranchId = row.collect_branch_id ? Number(row.collect_branch_id) : null;
      if (collectBranchId && collectBranchId !== branchId) {
        const name = String(row.collect_branch_name ?? `Branch ${collectBranchId}`);
        const bucket = otherBranchBuckets.get(name) ?? empty();
        addTo(bucket, row, num(row.receipt_amount));
        otherBranchBuckets.set(name, bucket);
      }
    }

    const toLine = (description: string, bucket: Bucket, bold = false) => ({
      description,
      cash: bucket.cash,
      cheque: bucket.cheque,
      bpAdj: bucket.bpAdj,
      sfCash: bucket.sfCash,
      sfCheque: bucket.sfCheque,
      sfAdj: bucket.sfAdj,
      total:
        bucket.cash +
        bucket.cheque +
        bucket.bpAdj +
        bucket.sfCash +
        bucket.sfCheque +
        bucket.sfAdj,
      bold,
    });

    const lines = Object.entries(categories).map(([description, bucket]) =>
      toLine(description, bucket)
    );

    const branchCollection = lines.reduce(
      (acc, line) => ({
        cash: acc.cash + line.cash,
        cheque: acc.cheque + line.cheque,
        bpAdj: acc.bpAdj + line.bpAdj,
        sfCash: acc.sfCash + line.sfCash,
        sfCheque: acc.sfCheque + line.sfCheque,
        sfAdj: acc.sfAdj + line.sfAdj,
      }),
      empty()
    );
    lines.push(toLine('Branch Collection', branchCollection, true));

    for (const [name, bucket] of otherBranchBuckets.entries()) {
      lines.push(toLine(name, bucket));
    }

    const totalCollection = lines
      .filter((line) => line.description !== 'Branch Collection')
      .reduce(
        (acc, line) => ({
          cash: acc.cash + line.cash,
          cheque: acc.cheque + line.cheque,
          bpAdj: acc.bpAdj + line.bpAdj,
          sfCash: acc.sfCash + line.sfCash,
          sfCheque: acc.sfCheque + line.sfCheque,
          sfAdj: acc.sfAdj + line.sfAdj,
        }),
        empty()
      );
    // Branch collection already includes category totals; total collection = branch + other branches
    const otherOnly = Array.from(otherBranchBuckets.values()).reduce(
      (acc, bucket) => ({
        cash: acc.cash + bucket.cash,
        cheque: acc.cheque + bucket.cheque,
        bpAdj: acc.bpAdj + bucket.bpAdj,
        sfCash: acc.sfCash + bucket.sfCash,
        sfCheque: acc.sfCheque + bucket.sfCheque,
        sfAdj: acc.sfAdj + bucket.sfAdj,
      }),
      empty()
    );
    const grand = {
      cash: branchCollection.cash + otherOnly.cash,
      cheque: branchCollection.cheque + otherOnly.cheque,
      bpAdj: branchCollection.bpAdj + otherOnly.bpAdj,
      sfCash: branchCollection.sfCash + otherOnly.sfCash,
      sfCheque: branchCollection.sfCheque + otherOnly.sfCheque,
      sfAdj: branchCollection.sfAdj + otherOnly.sfAdj,
    };
    void totalCollection;
    lines.push(toLine('Total Collection', grand, true));

    sendSuccess(response, {
      lines,
      filters: { branchId, date: reportDate },
    });
  })
);

router.get(
  '/dcr-new',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const reportDate = dateOrNull(request.query.date);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!reportDate) throw AppError.validation('Date is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_id,
         r.receipt_number,
         r.receipt_no,
         r.tr_no,
         r.ticket_number,
         r.subscriber_name,
         r.receipt_amount,
         g.group_code,
         ${modeExpr} AS mode_value
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       WHERE r.branch_id = ?
         AND r.receipt_date = ?
         AND r.status = 'Active'
       ORDER BY g.group_code ASC, r.receipt_id ASC`,
      [branchId, reportDate]
    );

    const data = rows.map((row, index) => ({
      refNo: row.receipt_no || row.receipt_number,
      gslNo: row.tr_no || String(row.receipt_id),
      type: row.mode_value || 'Cash',
      sn: index + 1,
      group: row.group_code ?? '',
      subscriberName: row.subscriber_name ?? '',
      amount: num(row.receipt_amount),
      ticketNumber: row.ticket_number ?? '',
    }));

    const groups: Array<{ group: string; rows: typeof data; total: number }> = [];
    for (const row of data) {
      const key = row.group || 'UNKNOWN';
      let group = groups.find((g) => g.group === key);
      if (!group) {
        group = { group: key, rows: [], total: 0 };
        groups.push(group);
      }
      group.rows.push(row);
      group.total += row.amount;
    }

    if (!data.length) {
      sendNoData(response, { groups, data }, 'No daily collections found');
      return;
    }

    sendSuccess(response, {
      groups,
      data,
      filters: { branchId, date: reportDate },
    });
  })
);

router.get(
  '/month-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const groupCode = strOrNull(request.query.groupCode);
    const financialYear = strOrNull(request.query.financialYear);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId && !groupCode) throw AppError.validation('Group is required.');

    // Indian FY Apr-Mar; default current FY
    const now = new Date();
    const fyStartYear =
      financialYear && /^\d{4}/.test(financialYear)
        ? Number(financialYear.slice(0, 4))
        : now.getMonth() >= 3
          ? now.getFullYear()
          : now.getFullYear() - 1;
    const fromDate = `${fyStartYear}-04-01`;
    const toDate = `${fyStartYear + 1}-03-31`;

    const params: Array<string | number> = [branchId, fromDate, toDate];
    let where = `WHERE r.branch_id = ?
                   AND r.receipt_date BETWEEN ? AND ?
                   AND r.status = 'Active'`;
    if (groupId) {
      where += ` AND r.group_id = ?`;
      params.push(groupId);
    } else if (groupCode) {
      where += ` AND g.group_code = ?`;
      params.push(groupCode);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.ticket_number,
         r.subscriber_name,
         MONTH(r.receipt_date) AS month_no,
         SUM(r.receipt_amount) AS amount
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       ${where}
       GROUP BY r.ticket_number, r.subscriber_name, MONTH(r.receipt_date)
       ORDER BY r.subscriber_name ASC, r.ticket_number ASC`,
      params
    );

    type MonthMap = Record<string, number>;
    const monthKeys = [
      'apr',
      'may',
      'jun',
      'jul',
      'aug',
      'sep',
      'oct',
      'nov',
      'dec',
      'jan',
      'feb',
      'mar',
    ] as const;
    const monthNoToKey: Record<number, (typeof monthKeys)[number]> = {
      4: 'apr',
      5: 'may',
      6: 'jun',
      7: 'jul',
      8: 'aug',
      9: 'sep',
      10: 'oct',
      11: 'nov',
      12: 'dec',
      1: 'jan',
      2: 'feb',
      3: 'mar',
    };

    const byMember = new Map<
      string,
      { ticketNumber: string; subscriberName: string; months: MonthMap }
    >();

    for (const row of rows) {
      const key = `${row.ticket_number || ''}::${row.subscriber_name || ''}`;
      let entry = byMember.get(key);
      if (!entry) {
        entry = {
          ticketNumber: row.ticket_number ?? '',
          subscriberName: row.subscriber_name ?? '',
          months: Object.fromEntries(monthKeys.map((m) => [m, 0])),
        };
        byMember.set(key, entry);
      }
      const mk = monthNoToKey[Number(row.month_no)];
      if (mk) entry.months[mk] += num(row.amount);
    }

    const data = Array.from(byMember.values()).map((entry) => {
      const total = monthKeys.reduce((sum, key) => sum + entry.months[key], 0);
      return {
        ticketNumber: entry.ticketNumber,
        subscriberName: entry.subscriberName,
        ...entry.months,
        total,
      };
    });

    const totals = monthKeys.reduce(
      (acc, key) => {
        acc[key] = data.reduce(
          (sum, row) => sum + Number((row as Record<string, unknown>)[key] ?? 0),
          0
        );
        return acc;
      },
      { total: 0 } as Record<string, number>
    );
    totals.total = data.reduce((sum, row) => sum + row.total, 0);

    if (!data.length) {
      sendNoData(
        response,
        { data, totals, financialYear: `${fyStartYear}-${fyStartYear + 1}` },
        'No month-wise collections found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      financialYear: `${fyStartYear}-${fyStartYear + 1}`,
      filters: { branchId, groupId, groupCode, fromDate, toDate },
    });
  })
);

export default router;
