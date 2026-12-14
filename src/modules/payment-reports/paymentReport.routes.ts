/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the payment report routes for the payment reports.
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

const monthNames = [
  'JAN',
  'FEB',
  'MAR',
  'APR',
  'MAY',
  'JUN',
  'JUL',
  'AUG',
  'SEP',
  'OCT',
  'NOV',
  'DEC',
];

/*
 * This function is used to define the monthLabel type.
*/
const monthLabel = (year: number, month: number) =>
  `${monthNames[month - 1] ?? 'MON'} ${year}`;

/*
 * This function is used to define the formatMaxDiscount type.
*/
const formatMaxDiscount = (bidAmount: number) => {
  const amt = num(bidAmount);
  return `${amt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Open Auction`;
};

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
      reportOrders: ['Group Wise', 'Date Wise'],
      reportModes: ['ALL', 'Paid', 'Unpaid'],
    });
  })
);

router.get(
  '/bid-payments',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Group Wise';
    const reportMode = (strOrNull(request.query.reportMode) ?? 'ALL').toUpperCase();

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE ae.branch_id = ? AND ae.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(
      where,
      params,
      dateRange,
      'COALESCE(bp_agg.payment_date, ae.auction_date)'
    ));

    const mode = reportMode.toLowerCase();
    if (mode === 'paid') {
      where += ` AND COALESCE(bp_agg.paid_amt, 0) > 0`;
    } else if (mode === 'unpaid') {
      where += ` AND COALESCE(bp_agg.paid_amt, 0) <= 0`;
    }

    let orderBy = `g.group_code ASC, ae.ticket_number ASC, ae.auction_no ASC`;
    if (reportOrder.toLowerCase().includes('date')) {
      orderBy = `COALESCE(bp_agg.payment_date, ae.auction_date) ASC, ${orderBy}`;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ae.auction_no,
         ae.auction_date,
         ae.ticket_number,
         ae.chit_value,
         ae.bid_amount,
         COALESCE(ae.prized_subscriber_name, ae.bidder_name, m.member_name, '') AS bidder_name,
         g.group_code,
         COALESCE(bp_agg.paid_amt, 0) AS paid_amt,
         bp_agg.payment_date,
         sfs.submission_date AS surety_submit_date
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN (
         SELECT
           auction_entry_id,
           SUM(COALESCE(NULLIF(paid_amt, 0), amount, 0)) AS paid_amt,
           MAX(payment_date) AS payment_date
         FROM tblBidPayment
         WHERE status = 'Active'
         GROUP BY auction_entry_id
       ) bp_agg ON bp_agg.auction_entry_id = ae.auction_entry_id
       LEFT JOIN (
         SELECT group_id, ticket_number, MAX(submission_date) AS submission_date
         FROM tblSuretyFormSubmission
         WHERE status = 'Active'
         GROUP BY group_id, ticket_number
       ) sfs ON sfs.group_id = ae.group_id AND sfs.ticket_number = ae.ticket_number
       ${where}
       ORDER BY ${orderBy}`,
      params
    );

    const data = rows.map((row) => ({
      bidderName: row.bidder_name ?? '',
      chitReference: `${row.group_code ?? ''} / ${row.ticket_number ?? ''}`,
      auctionNumber: num(row.auction_no),
      chitValue: num(row.chit_value),
      maxDiscount: formatMaxDiscount(row.bid_amount),
      paidAmt: num(row.paid_amt),
      suretySubmitDate: isoDate(row.surety_submit_date),
      paymentDate: isoDate(row.payment_date),
    }));

    const totals = {
      chitValue: data.reduce((s, r) => s + r.chitValue, 0),
      paidAmt: data.reduce((s, r) => s + r.paidAmt, 0),
    };

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No bid payment records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, dateRange, reportOrder, reportMode },
    });
  })
);

router.get(
  '/bid-payments-ii',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Date Wise';
    const reportMode = (strOrNull(request.query.reportMode) ?? 'ALL').toUpperCase();

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE bp.branch_id = ? AND bp.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'bp.payment_date'));

    const mode = reportMode.toLowerCase();
    if (mode === 'paid') {
      where += ` AND COALESCE(NULLIF(bp.paid_amt, 0), bp.amount, 0) > 0`;
    } else if (mode === 'unpaid') {
      where += ` AND COALESCE(NULLIF(bp.paid_amt, 0), bp.amount, 0) <= 0`;
    }

    let orderBy = `bp.payment_date ASC, bp.payment_series ASC, bp.payment_no ASC`;
    if (reportOrder.toLowerCase().includes('group')) {
      orderBy = `g.group_code ASC, bp.ticket_number ASC, ${orderBy}`;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         bp.payment_series,
         bp.payment_no,
         bp.payment_date,
         bp.ticket_number,
         COALESCE(NULLIF(bp.paid_amt, 0), bp.amount, 0) AS amount,
         bp.cheque_number,
         bp.cheque_date,
         bp.paid_to,
         g.group_code,
         ae.auction_no
       FROM tblBidPayment bp
       LEFT JOIN tblChitGroup g ON g.group_id = bp.group_id
       LEFT JOIN tblAuctionEntry ae
         ON ae.auction_entry_id = bp.auction_entry_id AND ae.status = 'Active'
       ${where}
       ORDER BY ${orderBy}`,
      params
    );

    const data = rows.map((row) => ({
      series: row.payment_series ?? 'BPY',
      no: num(row.payment_no),
      chitReference: `${row.group_code ?? ''} / ${row.ticket_number ?? ''}`,
      paymentDate: isoDate(row.payment_date),
      subscriberName: row.paid_to ?? '',
      amount: num(row.amount),
      auctionNo: num(row.auction_no),
      chequeNo: row.cheque_number ?? '',
      chequeDate: isoDate(row.cheque_date),
    }));

    const totals = { amount: data.reduce((s, r) => s + r.amount, 0) };

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No bid payment register records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, dateRange, reportOrder, reportMode },
    });
  })
);

router.get(
  '/bid-payable-outstanding',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const asOnDate =
      dateOrNull(request.query.asOnDate) ?? isoDate(new Date().toISOString());

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!asOnDate) throw AppError.validation('As on date is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         YEAR(ae.auction_date) AS auction_year,
         MONTH(ae.auction_date) AS auction_month,
         ae.auction_no,
         ae.auction_date,
         ae.ticket_number,
         ae.chit_value,
         ae.bid_amount,
         COALESCE(NULLIF(ae.bid_payable, 0), ae.chit_value - ae.bid_amount, 0) AS payable,
         COALESCE(ae.prized_subscriber_name, ae.bidder_name, m.member_name, '') AS subscriber_name,
         g.group_code,
         COALESCE(pay.paid, 0) AS paid
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN (
         SELECT auction_entry_id, SUM(COALESCE(NULLIF(paid_amt, 0), amount, 0)) AS paid
         FROM tblBidPayment
         WHERE status = 'Active' AND payment_date <= ?
         GROUP BY auction_entry_id
       ) pay ON pay.auction_entry_id = ae.auction_entry_id
       WHERE ae.branch_id = ?
         AND ae.status = 'Active'
         AND ae.auction_date <= ?
       ORDER BY ae.auction_date ASC, g.group_code ASC, ae.ticket_number ASC`,
      [asOnDate, branchId, asOnDate]
    );

    type Row = {
      subscriberName: string;
      chitReference: string;
      auctionNo: number;
      auctionDate: string | null;
      chitAmt: number;
      bidAmt: number;
      payable: number;
      paid: number;
      outstanding: number;
    };

    const fullMonthNames = [
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
    ];

    const groupMap = new Map<
      string,
      { monthLabel: string; rows: Row[]; subtotals: { chitAmt: number; payable: number; outstanding: number } }
    >();

    for (const row of rows) {
      const yr = num(row.auction_year);
      const mo = num(row.auction_month);
      const key = `${yr}-${mo}`;
      const label = `${fullMonthNames[mo - 1] ?? 'Month'} ${yr}`;
      const payable = num(row.payable);
      const paid = num(row.paid);
      const outstanding = Math.max(payable - paid, 0);
      if (outstanding <= 0) continue;
      const item: Row = {
        subscriberName: row.subscriber_name ?? '',
        chitReference: `${row.group_code ?? ''} / ${row.ticket_number ?? ''}`,
        auctionNo: num(row.auction_no),
        auctionDate: isoDate(row.auction_date),
        chitAmt: num(row.chit_value),
        bidAmt: num(row.bid_amount),
        payable,
        paid,
        outstanding,
      };

      if (!groupMap.has(key)) {
        groupMap.set(key, {
          monthLabel: label,
          rows: [],
          subtotals: { chitAmt: 0, payable: 0, outstanding: 0 },
        });
      }
      const bucket = groupMap.get(key)!;
      bucket.rows.push(item);
      bucket.subtotals.chitAmt += item.chitAmt;
      bucket.subtotals.payable += item.payable;
      bucket.subtotals.outstanding += item.outstanding;
    }

    const groups = [...groupMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, value]) => value);

    const totals = groups.reduce(
      (acc, g) => ({
        chitAmt: acc.chitAmt + g.subtotals.chitAmt,
        payable: acc.payable + g.subtotals.payable,
        outstanding: acc.outstanding + g.subtotals.outstanding,
      }),
      { chitAmt: 0, payable: 0, outstanding: 0 }
    );

    if (!groups.length) {
      sendNoData(response, { groups, totals }, 'No bid payable outstanding records found');
      return;
    }

    sendSuccess(response, { groups, totals, filters: { branchId, asOnDate } });
  })
);

router.get(
  '/removal-members-payable',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    if (!branchId) throw AppError.validation('Branch is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         rem.subscriber_name,
         rem.ticket_number,
         rem.removal_date,
         rem.subscription_amount,
         rem.charges,
         rem.boc,
         rem.fortified,
         rem.net_payable,
         g.group_code,
         COALESCE(
           (
             SELECT SUM(COALESCE(NULLIF(rp.paid_amt, 0), rp.amount, 0))
             FROM tblRemovalPayment rp
             WHERE rp.status = 'Active' AND rp.removal_id = rem.removal_id
           ),
           (
             SELECT SUM(COALESCE(NULLIF(rp.paid_amt, 0), rp.amount, 0))
             FROM tblRemovalPayment rp
             WHERE rp.status = 'Active'
               AND rp.group_id = rem.group_id
               AND rp.ticket_number = rem.ticket_number
           ),
           0
         ) AS paid
       FROM tblMemberRemoval rem
       INNER JOIN tblChitGroup g ON g.group_id = rem.group_id
       WHERE rem.branch_id = ?
         AND rem.status = 'Active'
         AND (rem.make_payment = 1 OR rem.net_payable > 0)
       ORDER BY rem.removal_date ASC, g.group_code ASC, rem.ticket_number ASC`,
      [branchId]
    );

    const data = rows.map((row) => {
      const netPayable = num(row.net_payable);
      const paid = num(row.paid);
      return {
        subscriberName: row.subscriber_name ?? '',
        chitReference: `${row.group_code ?? ''} / ${row.ticket_number ?? ''}`,
        removalDate: isoDate(row.removal_date),
        subscriptionAmount: num(row.subscription_amount),
        charges: num(row.charges),
        boc: num(row.boc),
        fortified: num(row.fortified),
        netPayable,
        paid,
        outstanding: Math.max(netPayable - paid, 0),
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        subscriptionAmount: acc.subscriptionAmount + row.subscriptionAmount,
        charges: acc.charges + row.charges,
        boc: acc.boc + row.boc,
        fortified: acc.fortified + row.fortified,
        netPayable: acc.netPayable + row.netPayable,
        paid: acc.paid + row.paid,
        outstanding: acc.outstanding + row.outstanding,
      }),
      {
        subscriptionAmount: 0,
        charges: 0,
        boc: 0,
        fortified: 0,
        netPayable: 0,
        paid: 0,
        outstanding: 0,
      }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No removal members payable records found');
      return;
    }

    sendSuccess(response, { data, totals, filters: { branchId } });
  })
);

export default router;