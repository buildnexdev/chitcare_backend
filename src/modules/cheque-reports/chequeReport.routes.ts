/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the cheque report routes for the cheque reports.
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
  ELSE COALESCE(r.receipt_no, r.receipt_number, '')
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

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );

    const bankParams: Array<string | number> = [];
    let bankSql = `SELECT bank_id, bank_name, bank_code, bank_short_name
                   FROM tblBank WHERE status = 'Active'`;
    bankSql += ` ORDER BY bank_name ASC LIMIT 500`;
    const [banks] = await pool.query<RowDataPacket[]>(bankSql, bankParams);

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
      })),
      banks: banks.map((row) => ({
        bankId: Number(row.bank_id),
        bankName: row.bank_name,
        bankCode: row.bank_code,
        bankShortName: row.bank_short_name,
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
      reportOrders: ['Date', 'Bank', 'Cheque No', 'Amount', 'Chit Reference'],
      branchFilter: branchId,
    });
  })
);

router.get(
  '/honored-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ?
                   AND COALESCE(r.status, 'Active') <> 'Cancelled'
                   AND COALESCE(r.cheque_number, '') <> ''
                   AND UPPER(COALESCE(r.cheque_status, '')) IN ('HONORED', 'HONOURED', 'CLEARED')`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(
      where,
      params,
      dateRange,
      'COALESCE(r.cheque_status_date, r.receipt_date)'
    ));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ${receiptNoExpr} AS receipt_no,
         r.receipt_date,
         ${chitRefExpr} AS chit_ref,
         COALESCE(r.cheque_amount, r.receipt_amount, 0) AS amount,
         r.cheque_deposited_date,
         r.cheque_status_date,
         r.cheque_number,
         r.cheque_bank,
         r.cheque_place
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       ${where}
       ORDER BY COALESCE(r.cheque_status_date, r.receipt_date) ASC, r.receipt_id ASC`,
      params
    );

    const data = rows.map((row) => ({
      receiptNo: row.receipt_no ?? '',
      receiptDate: isoDate(row.receipt_date),
      chitRef: row.chit_ref ?? '',
      amount: num(row.amount),
      depDate: isoDate(row.cheque_deposited_date),
      hrDate: isoDate(row.cheque_status_date),
      chequeNo: row.cheque_number ?? '',
      bank: row.cheque_bank ?? '',
      branch: row.cheque_place ?? '',
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No honored cheques found');
      return;
    }

    sendSuccess(response, { data, filters: { branchId, dateRange } });
  })
);

router.get(
  '/return-statement',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Date';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ?
                   AND COALESCE(r.status, 'Active') <> 'Cancelled'
                   AND COALESCE(r.cheque_number, '') <> ''
                   AND (
                     UPPER(COALESCE(r.cheque_status, '')) LIKE '%RETURN%'
                     OR UPPER(COALESCE(r.cheque_status, '')) LIKE '%BOUNCE%'
                     OR UPPER(COALESCE(r.cheque_status, '')) LIKE '%DISHON%'
                   )`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(
      where,
      params,
      dateRange,
      'COALESCE(r.cheque_status_date, r.receipt_date)'
    ));

    let orderBy = `COALESCE(r.cheque_status_date, r.receipt_date) ASC, r.receipt_id ASC`;
    const order = reportOrder.toLowerCase();
    if (order === 'bank') orderBy = `r.cheque_bank ASC, ${orderBy}`;
    else if (order.includes('cheque')) orderBy = `r.cheque_number ASC, ${orderBy}`;
    else if (order === 'amount') orderBy = `COALESCE(r.cheque_amount, r.receipt_amount, 0) DESC, ${orderBy}`;
    else if (order.includes('chit')) orderBy = `${chitRefExpr} ASC, ${orderBy}`;

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.cheque_status_date,
         r.cheque_bank,
         r.cheque_place,
         r.cheque_number,
         COALESCE(r.cheque_amount, r.receipt_amount, 0) AS amount,
         ${chitRefExpr} AS chit_ref,
         ${subscriberExpr} AS sub_name,
         ${receiptNoExpr} AS receipt_no,
         r.receipt_date,
         r.reason
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY ${orderBy}`,
      params
    );

    const data = rows.map((row) => ({
      returnDate: isoDate(row.cheque_status_date),
      bank: row.cheque_bank ?? '',
      branch: row.cheque_place ?? '',
      chequeNo: row.cheque_number ?? '',
      amount: num(row.amount),
      chitReference: row.chit_ref ?? '',
      subName: row.sub_name ?? '',
      receiptNo: row.receipt_no ?? '',
      receiptDate: isoDate(row.receipt_date),
      reason: row.reason ?? '',
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No returned cheques found');
      return;
    }

    sendSuccess(response, {
      data,
      filters: { branchId, dateRange, reportOrder },
    });
  })
);

router.get(
  '/bank-wise-dcr',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const bankName = strOrNull(request.query.bankName);
    const bankId = intOrNull(request.query.bankId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!branchId) throw AppError.validation('Branch is required.');

    let resolvedBank = bankName;
    if (!resolvedBank && bankId) {
      const [bankRows] = await pool.query<RowDataPacket[]>(
        `SELECT bank_name FROM tblBank WHERE bank_id = ? LIMIT 1`,
        [bankId]
      );
      resolvedBank = bankRows[0]?.bank_name ?? null;
    }
    if (!resolvedBank) throw AppError.validation('Bank name is required.');

    let where = `WHERE r.branch_id = ?
                   AND COALESCE(r.status, 'Active') <> 'Cancelled'
                   AND COALESCE(r.cheque_number, '') <> ''
                   AND UPPER(COALESCE(r.cheque_bank, '')) LIKE ?`;
    let params: Array<string | number> = [branchId, `%${resolvedBank.toUpperCase()}%`];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.receipt_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ${receiptNoExpr} AS receipt_no,
         ${chitRefExpr} AS chit_ref,
         ${subscriberExpr} AS subscriber_name,
         COALESCE(r.receipt_amount, 0) AS receipt_amount,
         r.cheque_number,
         r.cheque_date,
         r.cheque_deposited_date,
         r.cheque_status_date,
         r.cheque_status,
         r.reason,
         r.receipt_date
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
      params
    );

    const data = rows.map((row) => {
      const status = String(row.cheque_status ?? '').toLowerCase();
      const isReturn =
        status.includes('return') || status.includes('bounce') || status.includes('dishon');
      return {
        receiptDate: isoDate(row.receipt_date),
        receiptNumber: row.receipt_no ?? '',
        chitReference: row.chit_ref ?? '',
        subscriberName: row.subscriber_name ?? '',
        receiptAmount: num(row.receipt_amount),
        chequeNo: row.cheque_number ?? '',
        chequeDate: isoDate(row.cheque_date),
        depDate: isoDate(row.cheque_deposited_date),
        returnDate: isReturn ? isoDate(row.cheque_status_date) : null,
        reasons: isReturn ? row.reason ?? row.cheque_status ?? '' : '',
      };
    });

    const groupsMap = new Map<string, typeof data>();
    for (const row of data) {
      const key = row.receiptDate || 'Unknown';
      const list = groupsMap.get(key) ?? [];
      list.push(row);
      groupsMap.set(key, list);
    }

    const groups = Array.from(groupsMap.entries()).map(([date, rowsForDate]) => ({
      date,
      rows: rowsForDate,
      subtotal: rowsForDate.reduce((s, r) => s + r.receiptAmount, 0),
    }));

    const total = data.reduce((s, r) => s + r.receiptAmount, 0);

    if (!data.length) {
      sendNoData(response, { data, groups, total }, 'No bank wise DCR records found');
      return;
    }

    sendSuccess(response, {
      data,
      groups,
      total,
      filters: { branchId, bankName: resolvedBank, dateRange },
    });
  })
);

export default router;
