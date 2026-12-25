/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the account voucher routes for the account vouchers.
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

const VOUCHER_TYPES = new Set([
  'CashReceipt',
  'CashPayment',
  'PettyCashReceipt',
  'PettyCashPayment',
  'BankDeposit',
  'BankPayment',
  'Journal',
]);

const TRANSACTION_CODES: Record<string, string> = {
  CashReceipt: 'CR',
  CashPayment: 'CP',
  PettyCashReceipt: 'PCR',
  PettyCashPayment: 'PCP',
  BankDeposit: 'BD',
  BankPayment: 'BP',
  Journal: 'JV',
};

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
 * This function is used to define the normalizeVoucherType type.
*/
const normalizeVoucherType = (value: unknown) => {
  const s = emptyToNull(value);
  if (s && VOUCHER_TYPES.has(s)) return s;
  return null;
};

/*
 * This function is used to define the defaultSeriesForType type.
*/
const defaultSeriesForType = (voucherType: string) => {
  const yy = String(new Date().getFullYear()).slice(-2);
  if (voucherType === 'CashReceipt') return `CR-${yy}`;
  if (voucherType === 'CashPayment') return `CP-${yy}`;
  if (voucherType === 'PettyCashReceipt') return `PCR-${yy}`;
  if (voucherType === 'PettyCashPayment') return `PCP-${yy}`;
  if (voucherType === 'BankDeposit') return `BD-${yy}`;
  if (voucherType === 'BankPayment') return `BP-${yy}`;
  if (voucherType === 'Journal') return `JV-${yy}`;
  return voucherType.slice(0, 6).toUpperCase();
};

/*
 * This function is used to define the LineInput type.
*/
type LineInput = {
  accountId: number | null;
  accountName: string;
  narration: string | null;
  amount: number;
  debitAmount: number;
  creditAmount: number;
  chequeNumber: string | null;
  chequeDate: string | null;
  chequeBank: string | null;
  chequePlace: string | null;
  sortOrder: number;
};

/*
 * This function is used to define the lineDisplayAmount type.
*/
const lineDisplayAmount = (line: LineInput) =>
  Math.max(line.debitAmount + line.creditAmount, line.amount);

/*
 * This function is used to define the normalizeLines type.
*/
const normalizeLines = (raw: unknown, voucherType: string): LineInput[] => {
  if (!Array.isArray(raw)) return [];
  const isJournal = voucherType === 'Journal';
  return raw
    .map((item, index) => {
      const row = (item ?? {}) as Record<string, unknown>;
      const base = {
        accountId: intOrNull(row.accountId),
        accountName: emptyToNull(row.accountName) || '',
        narration: emptyToNull(row.narration),
        chequeNumber: emptyToNull(row.chequeNumber),
        chequeDate: emptyToNull(row.chequeDate),
        chequeBank: emptyToNull(row.chequeBank),
        chequePlace: emptyToNull(row.chequePlace),
        sortOrder: intOrNull(row.sortOrder) ?? index,
      };

      if (isJournal) {
        const debitAmount = numOrZero(row.debitAmount);
        const creditAmount = numOrZero(row.creditAmount);
        if (debitAmount <= 0 && creditAmount <= 0) return null;
        const amount = Math.max(debitAmount + creditAmount, debitAmount, creditAmount);
        return { ...base, amount, debitAmount, creditAmount };
      }

      const amount = numOrZero(row.amount);
      if (amount <= 0) return null;
      return { ...base, amount, debitAmount: 0, creditAmount: 0 };
    })
    .filter((line): line is LineInput => line !== null);
};

/*
 * This function is used to define the sumLines type.
*/
const sumLines = (lines: LineInput[]) =>
  Math.round(lines.reduce((total, line) => total + lineDisplayAmount(line), 0) * 100) / 100;

/*
 * This function is used to define the sumDebits type.
*/
const sumDebits = (lines: LineInput[]) =>
  Math.round(lines.reduce((total, line) => total + line.debitAmount, 0) * 100) / 100;

/*
 * This function is used to define the sumCredits type.
*/
const sumCredits = (lines: LineInput[]) =>
  Math.round(lines.reduce((total, line) => total + line.creditAmount, 0) * 100) / 100;

/*
 * This function is used to define the assertJournalBalanced type.
*/
const assertJournalBalanced = (lines: LineInput[]) => {
  const debitTotal = sumDebits(lines);
  const creditTotal = sumCredits(lines);
  if (debitTotal <= 0) {
    throw AppError.validation('Journal voucher requires debit total greater than zero.');
  }
  if (Math.abs(debitTotal - creditTotal) > 0.009) {
    throw AppError.validation('Journal debit and credit totals must match.');
  }
};

/*
 * This function is used to define the mapLineRow type.
*/
const mapLineRow = (row: RowDataPacket) => ({
  lineId: Number(row.line_id),
  voucherId: Number(row.voucher_id),
  accountId: row.account_id != null ? Number(row.account_id) : null,
  accountName: row.account_name ?? '',
  narration: row.narration ?? null,
  amount: Number(row.amount ?? 0),
  debitAmount: Number(row.debit_amount ?? 0),
  creditAmount: Number(row.credit_amount ?? 0),
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  chequeBank: row.cheque_bank ?? null,
  chequePlace: row.cheque_place ?? null,
  sortOrder: Number(row.sort_order ?? 0),
});

/*
 * This function is used to define the mapHeaderRow type.
*/
const mapHeaderRow = (row: RowDataPacket, lines: ReturnType<typeof mapLineRow>[] = []) => {
  const voucherType = String(row.voucher_type ?? '');
  return {
    voucherId: Number(row.voucher_id),
    voucherType,
    transactionCode: TRANSACTION_CODES[voucherType] ?? voucherType.slice(0, 2).toUpperCase(),
    branchId: Number(row.branch_id),
    branchName: row.branch_name ?? null,
    headerAccountId: row.header_account_id != null ? Number(row.header_account_id) : null,
    headerAccountName: row.header_account_name ?? null,
    voucherDate: row.voucher_date ? String(row.voucher_date).slice(0, 10) : null,
    voucherSeries: row.voucher_series ?? '',
    voucherNo: Number(row.voucher_no ?? 0),
    currentBalanceLabel: row.current_balance_label ?? null,
    grandTotal: Number(row.grand_total ?? 0),
    headerNarration: row.header_narration ?? null,
    status: (row.status as 'Active' | 'Cancelled') || 'Active',
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    createdByName: row.created_by_name ?? null,
    createdAt: row.created_at ?? null,
    modifiedBy: row.modified_by != null ? Number(row.modified_by) : null,
    modifiedByName: row.modified_by_name ?? null,
    updatedAt: row.updated_at ?? null,
    lines,
  };
};

const HEADER_SELECT = `
  SELECT v.*,
         b.branchName AS branch_name,
         COALESCE(cu.FullName, cu.UserName) AS created_by_name,
         COALESCE(mu.FullName, mu.UserName) AS modified_by_name
  FROM tblAccountVoucher v
  LEFT JOIN tblBranch b ON b.branchID = v.branch_id
  LEFT JOIN tblUser cu ON cu.UserId = v.created_by
  LEFT JOIN tblUser mu ON mu.UserId = v.modified_by
`;

/*
 * This function is used to define the loadLines type.
*/
const loadLines = async (connection: PoolConnection | typeof pool, voucherId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT * FROM tblAccountVoucherLine WHERE voucher_id = ? ORDER BY sort_order ASC, line_id ASC`,
    [voucherId]
  );
  return rows.map(mapLineRow);
};

/*
 * This function is used to define the replaceLines type.
*/
const replaceLines = async (connection: PoolConnection, voucherId: number, lines: LineInput[]) => {
  await connection.query(`DELETE FROM tblAccountVoucherLine WHERE voucher_id = ?`, [voucherId]);
  for (const line of lines) {
    await connection.query(
      `INSERT INTO tblAccountVoucherLine (
         voucher_id, account_id, account_name, narration, amount,
         debit_amount, credit_amount,
         cheque_number, cheque_date, cheque_bank, cheque_place, sort_order
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        voucherId,
        line.accountId,
        line.accountName,
        line.narration,
        lineDisplayAmount(line),
        line.debitAmount,
        line.creditAmount,
        line.chequeNumber,
        line.chequeDate,
        line.chequeBank,
        line.chequePlace,
        line.sortOrder,
      ]
    );
  }
};

/*
 * This function is used to define the nextVoucherNo type.
*/
async function nextVoucherNo(branchId: number, voucherType: string, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(voucher_no), 0) + 1 AS next_no
     FROM tblAccountVoucher
     WHERE branch_id = ? AND voucher_type = ? AND voucher_series = ?`,
    [branchId, voucherType, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the resolveAccountName type.
*/
async function resolveAccountName(accountId: number | null, fallback: string | null) {
  if (!accountId) {
    return { accountName: fallback, currentBalance: 0 };
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT a.account_name,
            COALESCE(bs.current_balance, ob.opening_balance, 0) AS current_balance
     FROM tblAccount a
     LEFT JOIN tblAccountOpeningBalance ob ON ob.account_id = a.account_id
     LEFT JOIN tblAccountBalanceSummary bs ON bs.account_id = a.account_id
     WHERE a.account_id = ?
     LIMIT 1`,
    [accountId]
  );
  const row = rows[0];
  if (!row) {
    return { accountName: fallback, currentBalance: 0 };
  }
  return {
    accountName: emptyToNull(fallback) || String(row.account_name ?? ''),
    currentBalance: Number(row.current_balance ?? 0),
  };
}

router.use(requireAuthentication);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const voucherType = normalizeVoucherType(request.query.voucherType);
    let series = emptyToNull(request.query.series);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!voucherType) throw AppError.validation('voucherType is required.');
    if (!series) series = defaultSeriesForType(voucherType);
    sendSuccess(response, {
      voucherSeries: series,
      voucherNo: await nextVoucherNo(branchId, voucherType, series),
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
    const voucherType = normalizeVoucherType(request.query.voucherType);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`v.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('v.branch_id = ?');
      params.push(branchId);
    }
    if (voucherType) {
      filters.push('v.voucher_type = ?');
      params.push(voucherType);
    }
    if (dateFrom) {
      filters.push('v.voucher_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('v.voucher_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccountVoucher v ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} ${where}
       ORDER BY v.voucher_date DESC, v.voucher_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map((row) => mapHeaderRow(row));
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No vouchers found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid voucher id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} WHERE v.voucher_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Voucher not found.');
    const lines = await loadLines(pool, id);
    sendSuccess(response, mapHeaderRow(rows[0], lines));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const voucherType = normalizeVoucherType(body.voucherType);
    const voucherDate = emptyToNull(body.voucherDate);
    const lines = normalizeLines(body.lines, voucherType ?? '');

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!voucherType) throw AppError.validation('Voucher type is required.');
    if (!voucherDate) throw AppError.validation('Voucher date is required.');
    if (!lines.length) {
      throw AppError.validation('At least one voucher line with amount is required.');
    }
    if (voucherType === 'Journal') {
      assertJournalBalanced(lines);
    }

    const series =
      emptyToNull(body.voucherSeries) || defaultSeriesForType(voucherType);
    let voucherNo = intOrNull(body.voucherNo);
    if (!voucherNo || voucherNo < 1) {
      voucherNo = await nextVoucherNo(branchId, voucherType, series);
    }

    const headerAccountId = intOrNull(body.headerAccountId);
    let headerAccountName = emptyToNull(body.headerAccountName);
    let currentBalanceLabel = emptyToNull(body.currentBalanceLabel);
    if (headerAccountId) {
      const resolved = await resolveAccountName(headerAccountId, headerAccountName);
      headerAccountName = resolved.accountName;
      if (!currentBalanceLabel) {
        currentBalanceLabel = String(resolved.currentBalance);
      }
    }

    const grandTotal =
      voucherType === 'Journal'
        ? sumDebits(lines)
        : body.grandTotal !== undefined
          ? numOrZero(body.grandTotal)
          : sumLines(lines);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblAccountVoucher (
           voucher_type, branch_id, header_account_id, header_account_name, voucher_date,
           voucher_series, voucher_no, current_balance_label, grand_total, header_narration,
           status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
        [
          voucherType,
          branchId,
          headerAccountId,
          headerAccountName,
          voucherDate,
          series,
          voucherNo,
          currentBalanceLabel,
          grandTotal,
          emptyToNull(body.headerNarration),
          intOrNull(body.createdBy),
        ]
      );
      const voucherId = result.insertId;
      await stampUniqueCode('accountVoucher', Number(voucherId), connection);
      await replaceLines(connection, voucherId, lines);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE v.voucher_id = ? LIMIT 1`,
        [voucherId]
      );
      const savedLines = await loadLines(connection, voucherId);
      sendSuccess(
        response,
        mapHeaderRow(headerRows[0], savedLines),
        'voucher successfully posted'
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid voucher id.');
    const body = (request.body ?? {}) as Record<string, unknown>;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM tblAccountVoucher WHERE voucher_id = ? LIMIT 1`,
        [id]
      );
      const existing = existingRows[0];
      if (!existing) throw AppError.notFound('Voucher not found.');
      if (existing.status === 'Cancelled') {
        throw AppError.validation('Cancelled voucher cannot be edited.');
      }

      const voucherType = String(existing.voucher_type ?? '');
      const lines = normalizeLines(body.lines, voucherType);
      if (!lines.length) {
        throw AppError.validation('At least one voucher line with amount is required.');
      }
      if (voucherType === 'Journal') {
        assertJournalBalanced(lines);
      }

      const headerAccountId =
        body.headerAccountId !== undefined
          ? intOrNull(body.headerAccountId)
          : existing.header_account_id;
      let headerAccountName =
        body.headerAccountName !== undefined
          ? emptyToNull(body.headerAccountName)
          : existing.header_account_name;
      let currentBalanceLabel =
        body.currentBalanceLabel !== undefined
          ? emptyToNull(body.currentBalanceLabel)
          : existing.current_balance_label;

      if (headerAccountId && body.headerAccountId !== undefined) {
        const resolved = await resolveAccountName(headerAccountId, headerAccountName);
        headerAccountName = resolved.accountName;
        if (body.currentBalanceLabel === undefined) {
          currentBalanceLabel = String(resolved.currentBalance);
        }
      }

      const grandTotal =
        voucherType === 'Journal'
          ? sumDebits(lines)
          : body.grandTotal !== undefined
            ? numOrZero(body.grandTotal)
            : sumLines(lines);

      await connection.query(
        `UPDATE tblAccountVoucher SET
           header_account_id = ?, header_account_name = ?, voucher_date = ?,
           current_balance_label = ?, grand_total = ?, header_narration = ?,
           modified_by = ?
         WHERE voucher_id = ?`,
        [
          headerAccountId,
          headerAccountName,
          emptyToNull(body.voucherDate) || String(existing.voucher_date).slice(0, 10),
          currentBalanceLabel,
          grandTotal,
          body.headerNarration !== undefined
            ? emptyToNull(body.headerNarration)
            : existing.header_narration,
          intOrNull(body.modifiedBy),
          id,
        ]
      );
      await replaceLines(connection, id, lines);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE v.voucher_id = ? LIMIT 1`,
        [id]
      );
      const savedLines = await loadLines(connection, id);
      sendSuccess(response, mapHeaderRow(headerRows[0], savedLines), 'voucher successfully posted');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid voucher id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAccountVoucher SET status = 'Cancelled' WHERE voucher_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Voucher not found.');
    sendSuccess(response, { voucherId: id, status: 'Cancelled' });
  })
);

export default router;