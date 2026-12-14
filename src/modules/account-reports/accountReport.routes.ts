/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the account report routes for the account reports.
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
 * This function is used to define the branchIdFilter type.
*/
const branchIdFilter = (value: unknown) => {
  if (value === undefined || value === null || value === '' || value === 0 || value === '0') {
    return null;
  }
  return intOrNull(value);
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
 * This function is used to define the money type.
*/
const money = (value: number) =>
  Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/*
 * This function is used to define the balSuffix type.
*/
const balSuffix = (amount: number) => {
  const abs = Math.abs(amount);
  if (abs < 0.005) return `${money(0)} Dr`;
  return `${money(abs)} ${amount >= 0 ? 'Dr' : 'Cr'}`;
};

router.use(requireAuthentication);

/*
 * This function is used to define the loadCompany type.
*/
const loadCompany = async () => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT company_name, company_address, phone_number
     FROM tblCompanySettings ORDER BY company_setting_id ASC LIMIT 1`
  );
  const row = rows[0];
  return {
    companyName: row?.company_name || 'CHIT FUND PVT. LTD',
    companyAddress: row?.company_address || '',
    phoneNumber: row?.phone_number || '',
  };
};

/*
 * This function is used to define the loadBranchName type.
*/
const loadBranchName = async (branchId: number | null) => {
  if (!branchId) return 'All Branches';
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT branchName FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  return rows[0]?.branchName || 'Branch';
};

/*
 * This function is used to define the AccountBalance type.
*/
type AccountBalance = {
  accountId: number;
  accountName: string;
  accountType: string;
  accountGroupId: number | null;
  groupName: string;
  primaryGroup: string;
  groupNature: string;
  opening: number; // Dr positive
  periodDebit: number;
  periodCredit: number;
  closing: number;
};

/*
 * This function is used to define the isReceiptType type.
*/
const isReceiptType = (t: string) =>
  t === 'CashReceipt' || t === 'PettyCashReceipt' || t === 'BankDeposit';

/*
 * This function is used to define the isPaymentType type.
*/
const isPaymentType = (t: string) =>
  t === 'CashPayment' || t === 'PettyCashPayment' || t === 'BankPayment';

/*
 * This function is used to define the loadAccountBalances type.
*/
async function loadAccountBalances(args: {
  branchId: number | null;
  fromDate: string | null;
  toDate: string | null;
}): Promise<AccountBalance[]> {
  const [accounts] = await pool.query<RowDataPacket[]>(
    `SELECT
       a.account_id,
       a.account_name,
       a.account_type,
       a.account_group_id,
       COALESCE(g.group_name, a.account_type, 'Other') AS group_name,
       COALESCE(g.primary_group, 'Assets') AS primary_group,
       COALESCE(g.group_nature, 'Asset') AS group_nature,
       COALESCE(ob.opening_balance, 0) AS opening_balance,
       COALESCE(ob.opening_balance_type, 'Debit') AS opening_balance_type
     FROM tblAccount a
     LEFT JOIN tblAccountGroup g ON g.group_id = a.account_group_id
     LEFT JOIN tblAccountOpeningBalance ob ON ob.account_id = a.account_id
     WHERE a.status = 'Active'
     ORDER BY g.display_order ASC, a.account_name ASC`
  );

  const map = new Map<number, AccountBalance>();
  for (const row of accounts) {
    const openingRaw = num(row.opening_balance);
    const opening =
      String(row.opening_balance_type).toLowerCase() === 'credit' ? -openingRaw : openingRaw;
    map.set(Number(row.account_id), {
      accountId: Number(row.account_id),
      accountName: row.account_name,
      accountType: row.account_type || '',
      accountGroupId: row.account_group_id != null ? Number(row.account_group_id) : null,
      groupName: row.group_name,
      primaryGroup: row.primary_group,
      groupNature: row.group_nature,
      opening,
      periodDebit: 0,
      periodCredit: 0,
      closing: opening,
    });
  }

  const params: Array<string | number> = [];
  let where = `WHERE v.status = 'Active'`;
  if (args.branchId) {
    where += ` AND v.branch_id = ?`;
    params.push(args.branchId);
  }
  if (args.toDate) {
    where += ` AND v.voucher_date <= ?`;
    params.push(args.toDate);
  }

  const [vouchers] = await pool.query<RowDataPacket[]>(
    `SELECT
       v.voucher_id,
       v.voucher_type,
       v.voucher_date,
       v.header_account_id,
       v.header_account_name,
       v.grand_total,
       l.account_id AS line_account_id,
       l.account_name AS line_account_name,
       l.amount,
       l.debit_amount,
       l.credit_amount
     FROM tblAccountVoucher v
     LEFT JOIN tblAccountVoucherLine l ON l.voucher_id = v.voucher_id
     ${where}
     ORDER BY v.voucher_date ASC, v.voucher_id ASC, l.sort_order ASC`,
    params
  );

  const applyMove = (accountId: number | null, debit: number, credit: number, date: string) => {
    if (!accountId || !map.has(accountId)) return;
    const row = map.get(accountId)!;
    const inPeriod =
      (!args.fromDate || date >= args.fromDate) && (!args.toDate || date <= args.toDate);
    const beforePeriod = args.fromDate ? date < args.fromDate : false;
    if (beforePeriod) {
      row.opening += debit - credit;
      row.closing = row.opening;
      return;
    }
    if (inPeriod) {
      row.periodDebit += debit;
      row.periodCredit += credit;
      row.closing = row.opening + row.periodDebit - row.periodCredit;
    }
  };

  for (const row of vouchers) {
    const date = isoDate(row.voucher_date) || '';
    const type = String(row.voucher_type);
    const headerId = row.header_account_id != null ? Number(row.header_account_id) : null;
    const lineId = row.line_account_id != null ? Number(row.line_account_id) : null;
    const amt = num(row.amount) || num(row.grand_total);
    const lineDebit = num(row.debit_amount);
    const lineCredit = num(row.credit_amount);

    if (type === 'Journal') {
      applyMove(lineId, lineDebit, lineCredit, date);
      continue;
    }

    if (isReceiptType(type)) {
      applyMove(headerId, amt, 0, date);
      applyMove(lineId, 0, amt || lineCredit || lineDebit, date);
    } else if (isPaymentType(type)) {
      applyMove(headerId, 0, amt, date);
      applyMove(lineId, amt || lineDebit || lineCredit, 0, date);
    }
  }

  for (const row of map.values()) {
    row.closing = row.opening + row.periodDebit - row.periodCredit;
  }

  return [...map.values()];
}

/*
 * This function is used to define the groupSum type.
*/
const groupSum = (rows: AccountBalance[], matcher: (r: AccountBalance) => boolean) =>
  rows.filter(matcher).reduce((s, r) => s + r.closing, 0);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );
    const [accounts] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, account_name, account_type
       FROM tblAccount WHERE status = 'Active' ORDER BY account_name ASC LIMIT 2000`
    );
    const [bankAccounts] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, account_name, account_type
       FROM tblAccount
       WHERE status = 'Active'
         AND (UPPER(COALESCE(account_type,'')) LIKE '%BANK%'
              OR UPPER(account_name) LIKE '%BANK%')
       ORDER BY account_name ASC LIMIT 500`
    );
    sendSuccess(response, {
      branches: [
        { branchId: 0, branchName: 'All Branches', branchCode: 'ALL' },
        ...branches.map((row) => ({
          branchId: Number(row.branch_id),
          branchName: row.branch_name,
          branchCode: row.branch_code,
        })),
      ],
      accounts: accounts.map((row) => ({
        accountId: Number(row.account_id),
        accountName: row.account_name,
        accountType: row.account_type,
      })),
      bankAccounts: bankAccounts.map((row) => ({
        accountId: Number(row.account_id),
        accountName: row.account_name,
        accountType: row.account_type,
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
      chequeTypes: [
        'All',
        'On Hand',
        'Deposited',
        'Honored',
        'Returned',
        'Issued',
        'Cleared',
        'Dis Honored',
      ],
      expandLevels: ['1 Level', '2 Level', 'All'],
      accountSelectModes: ['All Accounts', 'Selected Accounts', 'Single Account'],
    });
  })
);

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
 * This function is used to define the receiptChequeCategory type.
*/
const receiptChequeCategory = (status: string | null) => {
  const s = (status ?? '').toLowerCase().trim();
  if (!s || s.includes('on hand') || s === 'pending') return 'On Hand';
  if (s.includes('deposit') && !s.includes('not')) return 'Deposited';
  if (s.includes('honour') || s.includes('honor')) return 'Honored';
  if (s.includes('cleared') || (s.includes('clear') && !s.includes('dis'))) return 'Cleared';
  if (s.includes('return') || s.includes('bounce')) return 'Returned';
  if (s.includes('dishon') || s.includes('dis honor') || s.includes('dis-honor')) return 'Dis Honored';
  return 'On Hand';
};

/*
 * This function is used to define the issuedChequeCategory type.
*/
const issuedChequeCategory = (status: string | null) => {
  const s = (status ?? '').toLowerCase().trim();
  if (s.includes('return')) return 'Dis Honored';
  if (s.includes('clear')) return 'Cleared';
  return 'Issued';
};

/*
 * This function is used to define the matchesChequeTypeFilter type.
*/
const matchesChequeTypeFilter = (filter: string, category: string) => {
  if (!filter || filter === 'All') return true;
  if (filter === 'Dis Honored') return category === 'Dis Honored' || category === 'Returned';
  if (filter === 'Honored') return category === 'Honored' || category === 'Cleared';
  return category === filter;
};

router.get(
  '/balance-sheet',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const uptoDate = dateOrNull(request.query.uptoDate) ?? new Date().toISOString().slice(0, 10);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const balances = await loadAccountBalances({ branchId, fromDate: null, toDate: uptoDate });

    const match = (r: AccountBalance, ...keys: string[]) => {
      const hay = `${r.groupName} ${r.primaryGroup} ${r.accountType}`.toUpperCase();
      return keys.some((k) => hay.includes(k.toUpperCase()));
    };

    const income = groupSum(balances, (r) => r.primaryGroup === 'Income');
    const expenses = groupSum(balances, (r) => r.primaryGroup === 'Expenses');
    // Income normally credit (negative in our Dr+ convention) — convert to P/L figure
    const netProfit = -(income) - expenses;

    const liabilities = [
      { particulars: 'Branch/Divisions', amount: groupSum(balances, (r) => match(r, 'BRANCH', 'DIVISION')) },
      { particulars: 'Capital Account', amount: -groupSum(balances, (r) => r.primaryGroup === 'Capital' || match(r, 'CAPITAL')) },
      {
        particulars: 'Current Liabilities',
        amount: -groupSum(balances, (r) => match(r, 'CURRENT LIABILITIES', 'SUNDRY CREDITORS', 'STATUTORY', 'CHIT SUBSCRIBERS')),
      },
      {
        particulars: 'Loans (Liability)',
        amount: -groupSum(balances, (r) => match(r, 'LOAN')),
      },
      { particulars: 'Suspense A/c', amount: -groupSum(balances, (r) => match(r, 'SUSPENSE')) },
    ];

    const assets = [
      {
        particulars: 'Current Assets',
        amount: groupSum(balances, (r) => match(r, 'CURRENT ASSETS', 'BANK', 'CASH', 'DEBTOR', 'ADVANCE', 'BID', 'TDS', 'SECURITY')),
      },
      { particulars: 'Fixed Assets', amount: groupSum(balances, (r) => match(r, 'FIXED ASSETS', 'FURNITURE', 'ADVANCE TAX')) },
      { particulars: 'Investments', amount: groupSum(balances, (r) => match(r, 'INVESTMENT')) },
      { particulars: 'Misc. Expenses (Asset)', amount: groupSum(balances, (r) => match(r, 'MISC')) },
      { particulars: 'Outstandings', amount: groupSum(balances, (r) => match(r, 'OUTSTANDING')) },
      { particulars: 'Net Profit', amount: netProfit > 0 ? netProfit : 0 },
      {
        particulars: 'Opening Balance Diff. A/c',
        amount: groupSum(balances, (r) => match(r, 'OPENING BALANCE DIFF')),
      },
    ];

    const liabilityTotal = liabilities.reduce((s, r) => s + r.amount, 0);
    const assetTotal = assets.reduce((s, r) => s + r.amount, 0);

    sendSuccess(response, {
      company,
      branchName,
      uptoDate,
      liabilities,
      assets,
      liabilityTotal,
      assetTotal,
    });
  })
);

router.get(
  '/vertical-balance-sheet',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const uptoDate = dateOrNull(request.query.uptoDate) ?? new Date().toISOString().slice(0, 10);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const balances = await loadAccountBalances({ branchId, fromDate: null, toDate: uptoDate });

    const income = groupSum(balances, (r) => r.primaryGroup === 'Income');
    const expenses = groupSum(balances, (r) => r.primaryGroup === 'Expenses');
    const netProfit = -income - expenses;

    const buildSection = (title: string, rows: AccountBalance[], invert = false) => {
      const lines = rows
        .filter((r) => Math.abs(r.closing) > 0.005)
        .map((r) => ({
          name: r.accountName,
          amount: invert ? -r.closing : r.closing,
          isHeader: false,
          isTotal: false,
        }));
      const total = lines.reduce((s, l) => s + l.amount, 0);
      return { title, lines, total };
    };

    const byGroup = (pred: (r: AccountBalance) => boolean, invert = false) =>
      buildSection(
        '',
        balances.filter(pred),
        invert
      );

    const sections = [
      {
        ...byGroup(
          (r) => /loan/i.test(`${r.groupName} ${r.accountName}`),
          true
        ),
        title: 'Loans (Liability)',
      },
      {
        ...byGroup((r) => /current assets|bank|cash|debtor|advance|bid|tds|security/i.test(`${r.groupName} ${r.accountName} ${r.accountType}`)),
        title: 'Current Assets',
      },
      {
        ...byGroup((r) => /fixed assets|furniture|advance tax/i.test(`${r.groupName} ${r.accountName}`)),
        title: 'Fixed Assets',
      },
      {
        title: 'Net Profit',
        lines: [{ name: 'Net Profit', amount: netProfit > 0 ? netProfit : 0, isHeader: false, isTotal: false }],
        total: netProfit > 0 ? netProfit : 0,
      },
      {
        ...byGroup((r) => /opening balance diff/i.test(`${r.groupName} ${r.accountName}`)),
        title: 'Opening Balance Diff. A/c',
      },
    ].filter((s) => s.lines.length || Math.abs(s.total) > 0.005);

    sendSuccess(response, { company, branchName, uptoDate, sections });
  })
);

router.get(
  '/profit-loss',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const uptoDate = dateOrNull(request.query.uptoDate) ?? new Date().toISOString().slice(0, 10);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const balances = await loadAccountBalances({ branchId, fromDate: null, toDate: uptoDate });

    const sumAbsCredit = (pred: (r: AccountBalance) => boolean) =>
      -groupSum(balances, pred); // credit nature shown positive
    const sumDebit = (pred: (r: AccountBalance) => boolean) => groupSum(balances, pred);

    const left = [
      { particulars: 'Direct Income', amount: sumAbsCredit((r) => /direct income/i.test(r.groupName) || (r.primaryGroup === 'Income' && /direct/i.test(r.groupName))) },
      { particulars: 'Indirect Income', amount: sumAbsCredit((r) => /indirect income/i.test(r.groupName) || (r.primaryGroup === 'Income' && !/direct|sale/i.test(r.groupName))) },
      { particulars: 'Sale Accounts', amount: sumAbsCredit((r) => /sale/i.test(r.groupName)) },
    ];
    const right = [
      { particulars: 'Direct Expenses', amount: sumDebit((r) => /direct expense/i.test(r.groupName) || (r.primaryGroup === 'Expenses' && /direct/i.test(r.groupName))) },
      { particulars: 'Indirect Expenses', amount: sumDebit((r) => /indirect expense/i.test(r.groupName) || (r.primaryGroup === 'Expenses' && !/direct|purchase/i.test(r.groupName))) },
      { particulars: 'Purchase Accounts', amount: sumDebit((r) => /purchase/i.test(r.groupName)) },
    ];

    const leftSum = left.reduce((s, r) => s + r.amount, 0);
    const rightSum = right.reduce((s, r) => s + r.amount, 0);
    const diff = rightSum - leftSum;
    if (diff > 0.005) left.push({ particulars: 'Net Loss', amount: diff });
    else if (diff < -0.005) right.push({ particulars: 'Net Profit', amount: -diff });

    const leftTotal = left.reduce((s, r) => s + r.amount, 0);
    const rightTotal = right.reduce((s, r) => s + r.amount, 0);

    sendSuccess(response, {
      company,
      branchName,
      uptoDate,
      left,
      right,
      leftTotal,
      rightTotal,
    });
  })
);

router.get(
  '/trial-balance',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? isoDate(new Date().toISOString());
    const expandLevel = strOrNull(request.query.expandLevel) ?? '1 Level';
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const balances = await loadAccountBalances({ branchId, fromDate, toDate });

    const rows: Array<{ particulars: string; debit: number; credit: number }> = [];
    const pushClosing = (key: string, closing: number, bucket: Map<string, { debit: number; credit: number }>) => {
      if (Math.abs(closing) < 0.005) return;
      if (!bucket.has(key)) bucket.set(key, { debit: 0, credit: 0 });
      const g = bucket.get(key)!;
      if (closing >= 0) g.debit += closing;
      else g.credit += -closing;
    };

    if (expandLevel.startsWith('1')) {
      const groups = new Map<string, { debit: number; credit: number }>();
      for (const b of balances) {
        pushClosing((b.primaryGroup || 'Other').toUpperCase(), b.closing, groups);
      }
      for (const [particulars, v] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        rows.push({ particulars, debit: v.debit, credit: v.credit });
      }
    } else if (expandLevel.startsWith('2')) {
      const groups = new Map<string, { debit: number; credit: number }>();
      for (const b of balances) {
        pushClosing((b.groupName || b.primaryGroup || 'Other').toUpperCase(), b.closing, groups);
      }
      for (const [particulars, v] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
        rows.push({ particulars, debit: v.debit, credit: v.credit });
      }
    } else {
      for (const b of balances) {
        if (Math.abs(b.closing) < 0.005) continue;
        rows.push({
          particulars: b.accountName,
          debit: b.closing >= 0 ? b.closing : 0,
          credit: b.closing < 0 ? -b.closing : 0,
        });
      }
    }

    const totals = rows.reduce(
      (acc, r) => ({ debit: acc.debit + r.debit, credit: acc.credit + r.credit }),
      { debit: 0, credit: 0 }
    );

    if (!rows.length) {
      sendNoData(response, { rows, totals, company, branchName }, 'No trial balance data');
      return;
    }

    sendSuccess(response, {
      company,
      branchName,
      fromDate,
      toDate,
      rows,
      totals,
    });
  })
);

/*
 * This function is used to define the bookHandler type.
*/
const bookHandler = (kind: 'cash' | 'bank') =>
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? isoDate(new Date().toISOString());
    if (!fromDate) throw AppError.validation('From Date is required.');
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const balances = await loadAccountBalances({ branchId, fromDate, toDate });

    const matcher =
      kind === 'cash'
        ? (r: AccountBalance) => /cash|petty/i.test(`${r.accountName} ${r.accountType}`)
        : (r: AccountBalance) => /bank|cheque/i.test(`${r.accountName} ${r.accountType}`);

    const data = balances
      .filter(matcher)
      .map((r) => ({
        particulars: r.accountName,
        openingBalance: balSuffix(r.opening),
        openingAmount: r.opening,
        debit: r.periodDebit,
        credit: r.periodCredit,
        closingBalance: balSuffix(r.closing),
        closingAmount: r.closing,
      }))
      .filter((r) => Math.abs(r.openingAmount) + r.debit + r.credit > 0.005);

    const totals = data.reduce(
      (acc, r) => ({
        opening: acc.opening + r.openingAmount,
        debit: acc.debit + r.debit,
        credit: acc.credit + r.credit,
        closing: acc.closing + r.closingAmount,
      }),
      { opening: 0, debit: 0, credit: 0, closing: 0 }
    );

    sendSuccess(response, {
      company,
      branchName,
      fromDate,
      toDate,
      data,
      totals: {
        openingBalance: balSuffix(totals.opening),
        debit: totals.debit,
        credit: totals.credit,
        closingBalance: balSuffix(totals.closing),
      },
      title: kind === 'cash' ? 'Cash Book' : 'Bank Book',
    });
  });

router.get('/cash-book', bookHandler('cash'));
router.get('/bank-book', bookHandler('bank'));

router.get(
  '/day-book',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const uptoDate = dateOrNull(request.query.uptoDate) ?? new Date().toISOString().slice(0, 10);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const params: Array<string | number> = [uptoDate];
    let where = `WHERE v.status = 'Active' AND v.voucher_date = ?`;
    if (branchId) {
      where += ` AND v.branch_id = ?`;
      params.push(branchId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         v.voucher_id,
         v.voucher_date,
         v.voucher_type,
         v.voucher_series,
         v.voucher_no,
         v.header_account_name,
         v.header_narration,
         v.grand_total,
         l.account_name,
         l.narration,
         l.amount,
         l.debit_amount,
         l.credit_amount
       FROM tblAccountVoucher v
       LEFT JOIN tblAccountVoucherLine l ON l.voucher_id = v.voucher_id
       ${where}
       ORDER BY v.voucher_id ASC, l.sort_order ASC`,
      params
    );

    const typeCode: Record<string, string> = {
      CashReceipt: 'CR',
      CashPayment: 'CP',
      PettyCashReceipt: 'PCR',
      PettyCashPayment: 'PCP',
      BankDeposit: 'BD',
      BankPayment: 'BP',
      Journal: 'JV',
    };

    const data: Array<{
      date: string | null;
      voucherNo: string;
      particulars: string;
      type: string;
      debit: number;
      credit: number;
    }> = [];

    for (const row of rows) {
      const type = String(row.voucher_type);
      const voucherNo = `${row.voucher_series}/${row.voucher_no}`;
      const amt = num(row.amount) || num(row.grand_total);
      const narr = [row.account_name || row.header_account_name, row.narration || row.header_narration]
        .filter(Boolean)
        .join(' — ');
      if (type === 'Journal') {
        data.push({
          date: isoDate(row.voucher_date),
          voucherNo,
          particulars: narr,
          type: typeCode[type] || type,
          debit: num(row.debit_amount),
          credit: num(row.credit_amount),
        });
      } else if (isReceiptType(type)) {
        data.push({
          date: isoDate(row.voucher_date),
          voucherNo,
          particulars: row.header_account_name || 'Cash/Bank',
          type: typeCode[type] || type,
          debit: 0,
          credit: amt,
        });
        data.push({
          date: isoDate(row.voucher_date),
          voucherNo,
          particulars: narr || row.account_name || '',
          type: typeCode[type] || type,
          debit: amt,
          credit: 0,
        });
      } else {
        data.push({
          date: isoDate(row.voucher_date),
          voucherNo,
          particulars: row.header_account_name || 'Cash/Bank',
          type: typeCode[type] || type,
          debit: amt,
          credit: 0,
        });
        data.push({
          date: isoDate(row.voucher_date),
          voucherNo,
          particulars: narr || row.account_name || '',
          type: typeCode[type] || type,
          debit: 0,
          credit: amt,
        });
      }
    }

    if (!data.length) {
      sendNoData(response, { data, company, branchName, uptoDate }, 'No day book entries');
      return;
    }

    sendSuccess(response, { company, branchName, uptoDate, data });
  })
);

router.get(
  '/petty-cash-book',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? new Date().toISOString().slice(0, 10);
    if (!fromDate) throw AppError.validation('From Date is required.');
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const balances = await loadAccountBalances({ branchId, fromDate, toDate });
    const petty = balances.find((r) => /petty/i.test(`${r.accountName} ${r.accountType}`)) || balances.find((r) => /cash/i.test(r.accountName));
    let running = petty?.opening ?? 0;

    const params: Array<string | number> = [fromDate, toDate];
    let where = `WHERE v.status = 'Active'
                   AND v.voucher_type IN ('PettyCashReceipt','PettyCashPayment')
                   AND v.voucher_date BETWEEN ? AND ?`;
    if (branchId) {
      where += ` AND v.branch_id = ?`;
      params.push(branchId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT v.voucher_date, v.voucher_type, v.voucher_series, v.voucher_no,
              v.grand_total, v.header_narration, l.account_name, l.narration, l.amount
       FROM tblAccountVoucher v
       LEFT JOIN tblAccountVoucherLine l ON l.voucher_id = v.voucher_id
       ${where}
       ORDER BY v.voucher_date ASC, v.voucher_id ASC, l.sort_order ASC`,
      params
    );

    const data: Array<{
      date: string | null;
      particulars: string;
      voucherType: string;
      voucherNo: string;
      debit: number;
      credit: number;
      closingBalance: string;
    }> = [
      {
        date: fromDate,
        particulars: 'Opening Balance',
        voucherType: '',
        voucherNo: '',
        debit: running > 0 ? running : 0,
        credit: running < 0 ? -running : 0,
        closingBalance: balSuffix(running),
      },
    ];

    for (const row of rows) {
      const amt = num(row.amount) || num(row.grand_total);
      const isPay = row.voucher_type === 'PettyCashPayment';
      const debit = isPay ? 0 : amt;
      const credit = isPay ? amt : 0;
      running += debit - credit;
      data.push({
        date: isoDate(row.voucher_date),
        particulars: [row.account_name, row.narration || row.header_narration].filter(Boolean).join(' — '),
        voucherType: row.voucher_type === 'PettyCashPayment' ? 'PCP' : 'PCR',
        voucherNo: `${row.voucher_series}-${row.voucher_no}`,
        debit,
        credit,
        closingBalance: balSuffix(running),
      });
    }

    sendSuccess(response, { company, branchName, fromDate, toDate, data });
  })
);

router.get(
  '/petty-cash-ledger',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? new Date().toISOString().slice(0, 10);
    const accountId = intOrNull(request.query.accountId);
    if (!fromDate) throw AppError.validation('From Date is required.');
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const params: Array<string | number> = [fromDate, toDate];
    let where = `WHERE v.status = 'Active'
                   AND v.voucher_type IN ('PettyCashReceipt','PettyCashPayment')
                   AND v.voucher_date BETWEEN ? AND ?`;
    if (branchId) {
      where += ` AND v.branch_id = ?`;
      params.push(branchId);
    }
    if (accountId) {
      where += ` AND l.account_id = ?`;
      params.push(accountId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT v.voucher_date, v.voucher_series, v.voucher_no, v.voucher_type,
              l.account_name, l.narration, l.amount, l.debit_amount, l.credit_amount
       FROM tblAccountVoucher v
       INNER JOIN tblAccountVoucherLine l ON l.voucher_id = v.voucher_id
       ${where}
       ORDER BY l.account_name ASC, v.voucher_date ASC, v.voucher_id ASC`,
      params
    );

    const groups = new Map<
      string,
      Array<{
        date: string | null;
        particulars: string;
        voucherNo: string;
        debit: number;
        credit: number;
        closingBalance: string;
      }>
    >();

    for (const row of rows) {
      const key = row.account_name || 'Account';
      if (!groups.has(key)) groups.set(key, []);
      const list = groups.get(key)!;
      const isPay = row.voucher_type === 'PettyCashPayment';
      const amt = num(row.amount);
      const debit = isPay ? amt : num(row.debit_amount);
      const credit = isPay ? 0 : amt || num(row.credit_amount);
      const prev = list.length
        ? num(String(list[list.length - 1].closingBalance).replace(/[^\d.-]/g, '')) *
          (String(list[list.length - 1].closingBalance).includes('Cr') ? -1 : 1)
        : 0;
      const closing = prev + debit - credit;
      list.push({
        date: isoDate(row.voucher_date),
        particulars: row.narration || key,
        voucherNo: `${row.voucher_series}/${row.voucher_no}`,
        debit,
        credit,
        closingBalance: balSuffix(closing),
      });
    }

    const data = [...groups.entries()].map(([accountName, lines]) => ({ accountName, lines }));

    if (!data.length) {
      sendNoData(response, { data, company, branchName }, 'No petty cash ledger entries');
      return;
    }

    sendSuccess(response, {
      company,
      branchName,
      fromDate,
      toDate,
      data,
    });
  })
);

router.get(
  '/jv-register',
  asyncHandler(async (request, response) => {
    const branchId = branchIdFilter(request.query.branchId);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? new Date().toISOString().slice(0, 10);
    if (!fromDate) throw AppError.validation('From Date is required.');
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const params: Array<string | number> = [fromDate, toDate];
    let where = `WHERE v.status = 'Active'
                   AND v.voucher_type = 'Journal'
                   AND v.voucher_date BETWEEN ? AND ?`;
    if (branchId) {
      where += ` AND v.branch_id = ?`;
      params.push(branchId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         v.voucher_date,
         v.voucher_series,
         v.voucher_no,
         l.account_name,
         l.narration,
         l.amount,
         l.debit_amount,
         l.credit_amount
       FROM tblAccountVoucher v
       INNER JOIN tblAccountVoucherLine l ON l.voucher_id = v.voucher_id
       ${where}
       ORDER BY v.voucher_date ASC, v.voucher_id ASC, l.sort_order ASC`,
      params
    );

    const data = rows.map((row) => {
      let debit = num(row.debit_amount);
      let credit = num(row.credit_amount);
      if (debit === 0 && credit === 0) {
        const amt = num(row.amount);
        if (amt > 0) debit = amt;
        else if (amt < 0) credit = -amt;
      }
      const narr = row.narration ? String(row.narration) : '';
      return {
        date: isoDate(row.voucher_date),
        voucherNo: `${row.voucher_series}/${row.voucher_no}`,
        accountNarration: `${row.account_name ?? ''}\n(${narr})`,
        debit,
        credit,
      };
    });

    if (!data.length) {
      sendNoData(response, { company, branchName, fromDate, toDate, data }, 'No journal vouchers');
      return;
    }

    sendSuccess(response, { company, branchName, fromDate, toDate, data });
  })
);

router.get(
  '/brs',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const bankAccountId = intOrNull(request.query.bankAccountId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const chequeType = strOrNull(request.query.chequeType) ?? 'All';

    if (!branchId) throw AppError.validation('Branch is required.');
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    let opening = 0;
    if (bankAccountId) {
      const [obRows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(opening_balance, 0) AS opening_balance,
                COALESCE(opening_balance_type, 'Debit') AS opening_balance_type
         FROM tblAccountOpeningBalance WHERE account_id = ? LIMIT 1`,
        [bankAccountId]
      );
      const ob = obRows[0];
      const raw = num(ob?.opening_balance);
      opening = String(ob?.opening_balance_type).toLowerCase() === 'credit' ? -raw : raw;
    }

    let bankAccountName: string | null = null;
    if (bankAccountId) {
      const [accRows] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [bankAccountId]
      );
      bankAccountName = accRows[0]?.account_name ?? null;
    }

    let receiptWhere = `WHERE r.branch_id = ?
                          AND COALESCE(r.status, 'Active') = 'Active'
                          AND COALESCE(r.cheque_number, '') <> ''`;
    let receiptParams: Array<string | number> = [branchId];
    if (bankAccountId) {
      receiptWhere += ` AND (r.debit_account_id = ? OR r.debit_to_label = ?)`;
      receiptParams.push(bankAccountId, bankAccountName ?? '');
    }
    ({ where: receiptWhere, params: receiptParams } = applyDateRangeFilter(
      receiptWhere,
      receiptParams,
      dateRange,
      'COALESCE(r.cheque_status_date, r.receipt_date)'
    ));

    const [receiptRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(r.cheque_status_date, r.receipt_date) AS row_date,
         r.cheque_status,
         COALESCE(r.debit_to_label, a.account_name, '') AS account_label,
         r.cheque_number,
         r.cheque_bank,
         COALESCE(r.cheque_amount, r.receipt_amount, 0) AS amount
       FROM tblReceipt r
       LEFT JOIN tblAccount a ON a.account_id = r.debit_account_id
       ${receiptWhere}
       ORDER BY row_date ASC, r.receipt_id ASC`,
      receiptParams
    );

    type BrsRow = {
      date: string | null;
      status: string;
      account: string;
      chequeNo: string;
      bank: string;
      deposits: number;
      withdrawals: number;
      category: string;
    };

    const data: BrsRow[] = [];

    for (const row of receiptRows) {
      const category = receiptChequeCategory(row.cheque_status ? String(row.cheque_status) : null);
      if (!matchesChequeTypeFilter(chequeType, category)) continue;
      const amt = num(row.amount);
      data.push({
        date: isoDate(row.row_date),
        status: category,
        account: row.account_label ?? '',
        chequeNo: row.cheque_number ?? '',
        bank: row.cheque_bank ?? '',
        deposits: amt,
        withdrawals: 0,
        category,
      });
    }

    let issuedWhere = `WHERE c.branch_id = ? AND c.record_status = 'Active'`;
    let issuedParams: Array<string | number> = [branchId];
    if (bankAccountId) {
      issuedWhere += ` AND c.bank_account_id = ?`;
      issuedParams.push(bankAccountId);
    }
    ({ where: issuedWhere, params: issuedParams } = applyDateRangeFilter(
      issuedWhere,
      issuedParams,
      dateRange,
      'COALESCE(c.status_date, c.cheque_date)'
    ));

    const [issuedRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(c.status_date, c.cheque_date) AS row_date,
         c.cheque_status,
         COALESCE(c.bank_account_name, c.bank_name, '') AS account_label,
         c.cheque_number,
         c.bank_name,
         c.amount
       FROM tblIssuedCheque c
       ${issuedWhere}
       ORDER BY row_date ASC, c.issued_cheque_id ASC`,
      issuedParams
    );

    for (const row of issuedRows) {
      const category = issuedChequeCategory(row.cheque_status ? String(row.cheque_status) : null);
      if (!matchesChequeTypeFilter(chequeType, category)) continue;
      const amt = num(row.amount);
      data.push({
        date: isoDate(row.row_date),
        status: category,
        account: row.account_label ?? '',
        chequeNo: row.cheque_number ?? '',
        bank: row.bank_name ?? '',
        deposits: 0,
        withdrawals: amt,
        category,
      });
    }

    data.sort((a, b) => String(a.date).localeCompare(String(b.date)));

    const summary = {
      balanceAsPerBooks: opening,
      depositedButNotCredited: 0,
      issuedButNotDebited: 0,
      difference: 0,
      onHandCheques: 0,
      depositedButNoStatus: 0,
      honoredCheques: 0,
      returnedCheques: 0,
      issuedButNoStatus: 0,
      clearedCheques: 0,
      disHonoredCheques: 0,
    };

    let depositTotal = 0;
    let withdrawalTotal = 0;

    for (const row of data) {
      depositTotal += row.deposits;
      withdrawalTotal += row.withdrawals;
      const cat = row.category;
      const amt = row.deposits + row.withdrawals;
      if (cat === 'On Hand') summary.onHandCheques += amt;
      else if (cat === 'Deposited') summary.depositedButNoStatus += amt;
      else if (cat === 'Honored') summary.honoredCheques += amt;
      else if (cat === 'Returned') summary.returnedCheques += amt;
      else if (cat === 'Issued') summary.issuedButNoStatus += amt;
      else if (cat === 'Cleared') summary.clearedCheques += amt;
      else if (cat === 'Dis Honored') summary.disHonoredCheques += amt;
    }

    summary.depositedButNotCredited = data
      .filter((r) => r.category === 'Deposited')
      .reduce((s, r) => s + r.deposits, 0);
    summary.issuedButNotDebited = data
      .filter((r) => r.category === 'Issued')
      .reduce((s, r) => s + r.withdrawals, 0);
    summary.balanceAsPerBooks = opening + depositTotal - withdrawalTotal;
    summary.difference =
      summary.balanceAsPerBooks -
      (opening +
        summary.onHandCheques +
        summary.depositedButNoStatus +
        summary.honoredCheques +
        summary.clearedCheques -
        summary.issuedButNoStatus -
        summary.returnedCheques -
        summary.disHonoredCheques);

    sendSuccess(response, {
      company,
      branchName,
      bankAccountName,
      dateRange,
      chequeType,
      openingBalance: opening,
      data,
      summary,
    });
  })
);

export default router;
