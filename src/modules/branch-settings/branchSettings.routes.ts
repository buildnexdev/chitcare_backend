/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the branch settings routes.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

/*
 * This function is used to define the SettingsStatus type.
*/
type SettingsStatus = 'Active' | 'Inactive';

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
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback: SettingsStatus = 'Active'): SettingsStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the mapSettings type.
*/
const mapSettings = (row: RowDataPacket) => ({
  settingId: row.setting_id ? Number(row.setting_id) : null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  financialYearId: row.financial_year_id ? Number(row.financial_year_id) : null,
  financialYearName: row.financial_year_name ?? null,
  financialYearCode: row.financial_year_code ?? null,
  dateFormat: row.date_format ?? null,
  currency: row.currency ?? null,
  timezone: row.timezone ?? null,
  defaultCashAccountId: row.default_cash_account_id
    ? Number(row.default_cash_account_id)
    : null,
  defaultCashAccountName: row.cash_account_name ?? null,
  defaultBankAccountId: row.default_bank_account_id
    ? Number(row.default_bank_account_id)
    : null,
  defaultBankAccountName: row.bank_account_name ?? null,
  voucherPrefix: row.voucher_prefix ?? null,
  receiptPrefix: row.receipt_prefix ?? null,
  invoicePrefix: row.invoice_prefix ?? null,
  collectionMode: row.collection_mode ?? null,
  collectionAccountId: row.collection_account_id ? Number(row.collection_account_id) : null,
  collectionAccountName: row.collection_account_name ?? null,
  allowBackdatedEntries: Boolean(row.allow_backdated_entries),
  backdateLimitDays:
    row.backdate_limit_days === null || row.backdate_limit_days === undefined
      ? null
      : Number(row.backdate_limit_days),
  defaultAuctionMode: row.default_auction_mode ?? null,
  defaultAuctionDay: row.default_auction_day ?? null,
  status: (row.settings_status as SettingsStatus | null) ?? 'Inactive',
  hasSettings: Boolean(row.setting_id),
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [years] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, status
       FROM tblFinancialYear
       WHERE status = 'Active'
       ORDER BY year_name DESC`
    );
    const [accounts] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, account_code, account_name, account_type, branch_id, status
       FROM tblAccount
       WHERE status = 'Active'
       ORDER BY account_name ASC`
    );

    sendSuccess(response, {
      financialYears: years.map((row) => ({
        financialYearId: Number(row.financial_year_id),
        yearCode: row.year_code,
        yearName: row.year_name,
        status: row.status,
      })),
      accounts: accounts.map((row) => ({
        accountId: Number(row.account_id),
        accountCode: row.account_code,
        accountName: row.account_name,
        accountType: row.account_type,
        branchId: row.branch_id ? Number(row.branch_id) : null,
        status: row.status,
      })),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(b.branchName LIKE ? OR b.branchCode LIKE ? OR s.currency LIKE ? OR s.collection_mode LIKE ? OR fy.year_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblBranch b
       LEFT JOIN tblBranchSettings s ON s.branch_id = b.branchID
       LEFT JOIN tblFinancialYear fy ON fy.financial_year_id = s.financial_year_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         b.branchID AS branch_id,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         s.setting_id,
         s.financial_year_id,
         s.date_format,
         s.currency,
         s.timezone,
         s.default_cash_account_id,
         s.default_bank_account_id,
         s.voucher_prefix,
         s.receipt_prefix,
         s.invoice_prefix,
         s.collection_mode,
         s.collection_account_id,
         s.allow_backdated_entries,
         s.backdate_limit_days,
         s.default_auction_mode,
         s.default_auction_day,
         s.status AS settings_status,
         s.created_at,
         s.updated_at,
         s.created_by,
         fy.year_name AS financial_year_name,
         fy.year_code AS financial_year_code,
         cash.account_name AS cash_account_name,
         bank.account_name AS bank_account_name,
         coll.account_name AS collection_account_name
       FROM tblBranch b
       LEFT JOIN tblBranchSettings s ON s.branch_id = b.branchID
       LEFT JOIN tblFinancialYear fy ON fy.financial_year_id = s.financial_year_id
       LEFT JOIN tblAccount cash ON cash.account_id = s.default_cash_account_id
       LEFT JOIN tblAccount bank ON bank.account_id = s.default_bank_account_id
       LEFT JOIN tblAccount coll ON coll.account_id = s.collection_account_id
       WHERE ${where}
       ORDER BY b.branchName ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapSettings),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No branch settings found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:branchId',
  asyncHandler(async (request, response) => {
    const branchId = Number(request.params.branchId);
    if (!Number.isInteger(branchId) || branchId < 1) {
      throw AppError.invalid('Invalid branchId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         b.branchID AS branch_id,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         s.setting_id,
         s.financial_year_id,
         s.date_format,
         s.currency,
         s.timezone,
         s.default_cash_account_id,
         s.default_bank_account_id,
         s.voucher_prefix,
         s.receipt_prefix,
         s.invoice_prefix,
         s.collection_mode,
         s.collection_account_id,
         s.allow_backdated_entries,
         s.backdate_limit_days,
         s.default_auction_mode,
         s.default_auction_day,
         s.status AS settings_status,
         s.created_at,
         s.updated_at,
         s.created_by,
         fy.year_name AS financial_year_name,
         fy.year_code AS financial_year_code,
         cash.account_name AS cash_account_name,
         bank.account_name AS bank_account_name,
         coll.account_name AS collection_account_name
       FROM tblBranch b
       LEFT JOIN tblBranchSettings s ON s.branch_id = b.branchID
       LEFT JOIN tblFinancialYear fy ON fy.financial_year_id = s.financial_year_id
       LEFT JOIN tblAccount cash ON cash.account_id = s.default_cash_account_id
       LEFT JOIN tblAccount bank ON bank.account_id = s.default_bank_account_id
       LEFT JOIN tblAccount coll ON coll.account_id = s.collection_account_id
       WHERE b.branchID = ?
       LIMIT 1`,
      [branchId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Branch not found.');
    }

    sendSuccess(response, mapSettings(rows[0]));
  })
);

router.put(
  '/:branchId',
  asyncHandler(async (request, response) => {
    const branchId = Number(request.params.branchId);
    if (!Number.isInteger(branchId) || branchId < 1) {
      throw AppError.invalid('Invalid branchId.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
      [branchId]
    );
    if (!branchRows[0]) {
      throw AppError.notFound('Branch not found.');
    }

    const body = request.body ?? {};
    const payload = [
      intOrNull(body.financialYearId),
      emptyToNull(body.dateFormat) ?? 'DD/MM/YYYY',
      emptyToNull(body.currency) ?? 'INR',
      emptyToNull(body.timezone) ?? 'Asia/Kolkata',
      intOrNull(body.defaultCashAccountId),
      intOrNull(body.defaultBankAccountId),
      emptyToNull(body.voucherPrefix),
      emptyToNull(body.receiptPrefix),
      emptyToNull(body.invoicePrefix),
      emptyToNull(body.collectionMode),
      intOrNull(body.collectionAccountId),
      boolToTiny(body.allowBackdatedEntries, false),
      intOrNull(body.backdateLimitDays),
      emptyToNull(body.defaultAuctionMode),
      emptyToNull(body.defaultAuctionDay),
      parseStatus(body.status, 'Active'),
    ];

    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT setting_id FROM tblBranchSettings WHERE branch_id = ? LIMIT 1`,
      [branchId]
    );

    if (existing[0]) {
      await pool.query(
        `UPDATE tblBranchSettings
         SET financial_year_id = ?, date_format = ?, currency = ?, timezone = ?,
             default_cash_account_id = ?, default_bank_account_id = ?,
             voucher_prefix = ?, receipt_prefix = ?, invoice_prefix = ?,
             collection_mode = ?, collection_account_id = ?,
             allow_backdated_entries = ?, backdate_limit_days = ?,
             default_auction_mode = ?, default_auction_day = ?, status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE branch_id = ?`,
        [...payload, branchId]
      );
    } else {
      await pool.query<ResultSetHeader>(
        `INSERT INTO tblBranchSettings (
           financial_year_id, date_format, currency, timezone,
           default_cash_account_id, default_bank_account_id,
           voucher_prefix, receipt_prefix, invoice_prefix,
           collection_mode, collection_account_id,
           allow_backdated_entries, backdate_limit_days,
           default_auction_mode, default_auction_day, status, created_by, branch_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [...payload, request.user?.userId ?? null, branchId]
      );
    }

    sendSuccess(
      response,
      { branchId },
      existing[0] ? 'Branch settings updated successfully' : 'Branch settings created successfully'
    );
  })
);

export default router;
