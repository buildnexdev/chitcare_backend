/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the tr book routes for the tr books.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const TR_BOOK_TYPES = [
  'Cash Book',
  'Bank Book',
  'General Transaction Register',
  'Collection Register',
  'Payment Register',
  'Other',
] as const;

const NUMBER_RESET_FREQUENCIES = ['Never', 'Financial Year', 'Monthly', 'Daily'] as const;
const COMPANIES = ['Chit Care'] as const;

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
 * This function is used to define the numOrNull type.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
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
 * This function is used to define the toIdArray type.
*/
const toIdArray = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
};

/*
 * This function is used to define the generateTrBookCode type.
*/
const generateTrBookCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblTRBook`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `TRB${String(next).padStart(3, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  trBookId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblTRBookStatusHistory
       (tr_book_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [trBookId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the staffNameExpr type.
*/
const staffNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.FullName), ''), NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstName, ''), ' ', COALESCE(${alias}.lastName, ''))), ''), CONCAT('User #', ${alias}.UserId))`;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  trBookId: Number(row.tr_book_id),
  trBookCode: row.tr_book_code,
  trBookName: row.tr_book_name,
  trBookType: row.tr_book_type,
  bookNumber: row.book_number ?? null,
  description: row.description ?? null,
  companyName: row.company_name ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  departmentId: row.department_id ? Number(row.department_id) : null,
  departmentName: row.department_name ?? null,
  responsiblePersonId: row.responsible_person_id ? Number(row.responsible_person_id) : null,
  responsiblePersonName: row.responsible_person_name ?? null,
  financialYearId: Number(row.financial_year_id),
  financialYearCode: row.financial_year_code ?? null,
  financialYearName: row.financial_year_name ?? null,
  linkedAccountGroupId: row.linked_account_group_id
    ? Number(row.linked_account_group_id)
    : null,
  linkedAccountGroupName: row.linked_account_group_name ?? null,
  linkedLedgerAccountId: Number(row.linked_ledger_account_id),
  linkedLedgerAccountCode: row.linked_ledger_account_code ?? null,
  linkedLedgerAccountName: row.linked_ledger_account_name ?? null,
  linkedBankId: row.linked_bank_id ? Number(row.linked_bank_id) : null,
  linkedBankName: row.linked_bank_name ?? null,
  accountNature: row.account_nature ?? null,
  openingBalance: Number(row.opening_balance ?? 0),
  openingBalanceType: row.opening_balance_type,
  openingBalanceDate: row.opening_balance_date ?? null,
  currentBalance: Number(row.current_balance ?? 0),
  voucherNumberPrefix: row.voucher_number_prefix ?? null,
  autoNumberGeneration: Boolean(row.auto_number_generation),
  startingNumber: Number(row.starting_number ?? 1),
  numberResetFrequency: row.number_reset_frequency,
  allowBackdatedEntries: Boolean(row.allow_backdated_entries),
  backdateLimitDays:
    row.backdate_limit_days === null || row.backdate_limit_days === undefined
      ? null
      : Number(row.backdate_limit_days),
  requireNarration: Boolean(row.require_narration),
  requireReferenceNumber: Boolean(row.require_reference_number),
  allowManualEntry: Boolean(row.allow_manual_entry),
  requireApproval: Boolean(row.require_approval),
  displayOrder:
    row.display_order === null || row.display_order === undefined
      ? null
      : Number(row.display_order),
  allowView: Boolean(row.allow_view),
  allowEntry: Boolean(row.allow_entry),
  allowEdit: Boolean(row.allow_edit),
  allowApproval: Boolean(row.allow_approval),
  allowExport: Boolean(row.allow_export),
  status: row.status,
  allowedRoleIds: row.allowed_role_ids
    ? String(row.allowed_role_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  allowedUserIds: row.allowed_user_ids
    ? String(row.allowed_user_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const detailSelect = `
  tb.*,
  br.branchName AS branch_name,
  d.department_name AS department_name,
  ${staffNameExpr('rp')} AS responsible_person_name,
  fy.year_code AS financial_year_code,
  fy.year_name AS financial_year_name,
  ag.group_name AS linked_account_group_name,
  a.account_code AS linked_ledger_account_code,
  a.account_name AS linked_ledger_account_name,
  bk.bank_name AS linked_bank_name,
  (
    SELECT GROUP_CONCAT(ar.role_id ORDER BY ar.role_id SEPARATOR ',')
    FROM tblTRBookAllowedRole ar WHERE ar.tr_book_id = tb.tr_book_id
  ) AS allowed_role_ids,
  (
    SELECT GROUP_CONCAT(au.user_id ORDER BY au.user_id SEPARATOR ',')
    FROM tblTRBookAllowedUser au WHERE au.tr_book_id = tb.tr_book_id
  ) AS allowed_user_ids
`;

const detailJoins = `
  FROM tblTRBook tb
  LEFT JOIN tblBranch br ON br.branchID = tb.branch_id
  LEFT JOIN tblDepartment d ON d.department_id = tb.department_id
  LEFT JOIN tblUser rp ON rp.UserId = tb.responsible_person_id
  LEFT JOIN tblFinancialYear fy ON fy.financial_year_id = tb.financial_year_id
  LEFT JOIN tblAccountGroup ag ON ag.group_id = tb.linked_account_group_id
  LEFT JOIN tblAccount a ON a.account_id = tb.linked_ledger_account_id
  LEFT JOIN tblBank bk ON bk.bank_id = tb.linked_bank_id
`;

/*
 * This function is used to define the upsertAccessMappings type.
*/
const upsertAccessMappings = async (
  connection: PoolConnection,
  trBookId: number,
  roleIds: number[],
  userIds: number[]
) => {
  await connection.query(`DELETE FROM tblTRBookAllowedRole WHERE tr_book_id = ?`, [trBookId]);
  for (const roleId of roleIds) {
    await connection.query(
      `INSERT INTO tblTRBookAllowedRole (tr_book_id, role_id) VALUES (?, ?)`,
      [trBookId, roleId]
    );
  }

  await connection.query(`DELETE FROM tblTRBookAllowedUser WHERE tr_book_id = ?`, [trBookId]);
  for (const userId of userIds) {
    await connection.query(
      `INSERT INTO tblTRBookAllowedUser (tr_book_id, user_id) VALUES (?, ?)`,
      [trBookId, userId]
    );
  }
};

/*
 * This function is used to define the assertLedgerRules type.
*/
const assertLedgerRules = async (
  connection: PoolConnection,
  input: {
    trBookType: string;
    branchId: number;
    financialYearId: number;
    linkedLedgerAccountId: number;
    linkedBankId: number | null;
    status: string;
    excludeId?: number;
  }
) => {
  const [accountRows] = await connection.query<RowDataPacket[]>(
    `SELECT account_id, account_group_id, account_type, account_nature, status
     FROM tblAccount WHERE account_id = ? LIMIT 1`,
    [input.linkedLedgerAccountId]
  );
  const account = accountRows[0];
  if (!account) throw AppError.validation('Linked ledger account is required.');
  if (account.status !== 'Active') {
    throw AppError.validation('Linked ledger account must be active.');
  }

  if (input.trBookType === 'Cash Book' && account.account_type !== 'Cash-in-Hand') {
    throw AppError.validation('Cash Book must be linked to a Cash-in-Hand ledger account.');
  }
  if (input.trBookType === 'Bank Book' && account.account_type !== 'Bank Accounts') {
    throw AppError.validation('Bank Book must be linked to a Bank Accounts ledger account.');
  }
  if (input.trBookType === 'Bank Book') {
    if (!input.linkedBankId) {
      throw AppError.validation('Bank Book must have a corresponding Bank master record.');
    }
    const [bankRows] = await connection.query<RowDataPacket[]>(
      `SELECT bank_id, status FROM tblBank WHERE bank_id = ? LIMIT 1`,
      [input.linkedBankId]
    );
    if (!bankRows[0]) throw AppError.validation('Linked bank not found.');
    if (bankRows[0].status !== 'Active') {
      throw AppError.validation('Linked bank must be active.');
    }
  }

  if (input.status === 'Active') {
    const params: Array<string | number> = [
      input.linkedLedgerAccountId,
      input.branchId,
      input.financialYearId,
    ];
    let excludeSql = '';
    if (input.excludeId) {
      excludeSql = ' AND tr_book_id <> ?';
      params.push(input.excludeId);
    }
    const [conflict] = await connection.query<RowDataPacket[]>(
      `SELECT tr_book_id, tr_book_code FROM tblTRBook
       WHERE linked_ledger_account_id = ?
         AND branch_id = ?
         AND financial_year_id = ?
         AND status = 'Active'${excludeSql}
       LIMIT 1`,
      params
    );
    if (conflict[0]) {
      throw AppError.exists(
        `Ledger account already assigned to active TR Book ${conflict[0].tr_book_code} for this branch and financial year.`
      );
    }
  }

  return {
    linkedAccountGroupId: account.account_group_id
      ? Number(account.account_group_id)
      : null,
    accountNature: (account.account_nature as string) || 'Debit',
  };
};

/*
 * This function is used to define the validatePayload type.
*/
const validatePayload = (body: Record<string, unknown>) => {
  const trBookName = emptyToNull(body.trBookName);
  const trBookType = emptyToNull(body.trBookType);
  const status = emptyToNull(body.status) ?? 'Active';
  const companyName = emptyToNull(body.companyName) ?? 'Chit Care';
  const branchId = intOrNull(body.branchId);
  const financialYearId = intOrNull(body.financialYearId);
  const linkedLedgerAccountId = intOrNull(body.linkedLedgerAccountId);
  const linkedBankId = intOrNull(body.linkedBankId);
  const openingBalanceDate = emptyToNull(body.openingBalanceDate);
  const openingBalanceType = emptyToNull(body.openingBalanceType) ?? 'Debit';
  const numberResetFrequency =
    emptyToNull(body.numberResetFrequency) ?? 'Never';
  const allowBackdatedEntries = boolToTiny(body.allowBackdatedEntries, false);

  if (!trBookName) throw AppError.validation('TR Book name is required.');
  if (!trBookType || !TR_BOOK_TYPES.includes(trBookType as (typeof TR_BOOK_TYPES)[number])) {
    throw AppError.validation('Valid TR Book type is required.');
  }
  if (!branchId) throw AppError.validation('Branch is required.');
  if (!financialYearId) throw AppError.validation('Financial year is required.');
  if (!linkedLedgerAccountId) throw AppError.validation('Linked ledger account is required.');
  if (!openingBalanceDate) throw AppError.validation('Opening balance date is required.');
  if (openingBalanceType !== 'Debit' && openingBalanceType !== 'Credit') {
    throw AppError.validation('Opening balance type must be Debit or Credit.');
  }
  if (
    !NUMBER_RESET_FREQUENCIES.includes(
      numberResetFrequency as (typeof NUMBER_RESET_FREQUENCIES)[number]
    )
  ) {
    throw AppError.validation('Invalid number reset frequency.');
  }
  if (status !== 'Active' && status !== 'Inactive') {
    throw AppError.validation('Status must be Active or Inactive.');
  }
  if (allowBackdatedEntries && intOrNull(body.backdateLimitDays) === null) {
    throw AppError.validation('Backdate limit days is required when backdated entries are allowed.');
  }

  return {
    trBookName,
    trBookType: String(trBookType),
    status: String(status),
    companyName: String(companyName),
    branchId,
    financialYearId,
    linkedLedgerAccountId,
    linkedBankId: trBookType === 'Bank Book' ? linkedBankId : linkedBankId,
    openingBalanceDate,
    openingBalanceType: String(openingBalanceType),
    numberResetFrequency: String(numberResetFrequency),
    allowedRoleIds: toIdArray(body.allowedRoleIds),
    allowedUserIds: toIdArray(body.allowedUserIds),
  };
};

router.use(requireAuthentication);

router.get(
  '/lookups/meta',
  asyncHandler(async (_request, response) => {
    const [financialYears] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, status
       FROM tblFinancialYear
       ORDER BY start_date DESC, financial_year_id DESC`
    );

    sendSuccess(response, {
      trBookTypes: TR_BOOK_TYPES,
      numberResetFrequencies: NUMBER_RESET_FREQUENCIES,
      companies: COMPANIES,
      financialYears: financialYears.map((row) => ({
        financialYearId: Number(row.financial_year_id),
        yearCode: row.year_code,
        yearName: row.year_name,
        status: row.status,
      })),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const trBookType =
      typeof request.query.trBookType === 'string' ? request.query.trBookType.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const financialYearId = intOrNull(request.query.financialYearId);
    const linkedLedgerAccountId = intOrNull(request.query.linkedLedgerAccountId);
    const responsiblePersonId = intOrNull(request.query.responsiblePersonId);
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(tb.tr_book_code LIKE ? OR tb.tr_book_name LIKE ? OR tb.book_number LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (trBookType) {
      filters.push('tb.tr_book_type = ?');
      params.push(trBookType);
    }
    if (branchId) {
      filters.push('tb.branch_id = ?');
      params.push(branchId);
    }
    if (financialYearId) {
      filters.push('tb.financial_year_id = ?');
      params.push(financialYearId);
    }
    if (linkedLedgerAccountId) {
      filters.push('tb.linked_ledger_account_id = ?');
      params.push(linkedLedgerAccountId);
    }
    if (responsiblePersonId) {
      filters.push('tb.responsible_person_id = ?');
      params.push(responsiblePersonId);
    }
    if (status) {
      filters.push('tb.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${detailJoins} WHERE ${where}`,
      params
    );
    const [summaryRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COUNT(*) AS total_books,
         SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) AS active_books,
         SUM(CASE WHEN tr_book_type = 'Cash Book' THEN 1 ELSE 0 END) AS cash_books,
         SUM(CASE WHEN tr_book_type = 'Bank Book' THEN 1 ELSE 0 END) AS bank_books
       FROM tblTRBook`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE ${where}
       ORDER BY COALESCE(tb.display_order, 9999) ASC, tb.tr_book_name ASC, tb.tr_book_id ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const [financialYears] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, status
       FROM tblFinancialYear
       ORDER BY start_date DESC, financial_year_id DESC`
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      summary: {
        totalTrBooks: Number(summaryRows[0]?.total_books ?? 0),
        activeTrBooks: Number(summaryRows[0]?.active_books ?? 0),
        cashBooks: Number(summaryRows[0]?.cash_books ?? 0),
        bankBooks: Number(summaryRows[0]?.bank_books ?? 0),
      },
      trBookTypes: TR_BOOK_TYPES,
      numberResetFrequencies: NUMBER_RESET_FREQUENCIES,
      companies: COMPANIES,
      financialYears: financialYears.map((row) => ({
        financialYearId: Number(row.financial_year_id),
        yearCode: row.year_code,
        yearName: row.year_name,
        status: row.status,
      })),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No TR books found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:trBookId/transactions',
  asyncHandler(async (request, response) => {
    const trBookId = Number(request.params.trBookId);
    if (!Number.isInteger(trBookId) || trBookId < 1) {
      throw AppError.invalid('Invalid trBookId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect} ${detailJoins} WHERE tb.tr_book_id = ? LIMIT 1`,
      [trBookId]
    );
    if (!rows[0]) throw AppError.notFound('TR Book not found.');

    const book = mapRow(rows[0]);
    const openingSigned =
      book.openingBalanceType === 'Credit' ? -book.openingBalance : book.openingBalance;

    // Voucher posting is not wired yet — return empty register with opening/closing summary.
    const transactions: Array<Record<string, unknown>> = [];
    const totalReceipts = 0;
    const totalPayments = 0;
    const closingBalance = openingSigned + totalReceipts - totalPayments;

    sendSuccess(response, {
      book,
      summary: {
        openingBalance: book.openingBalance,
        openingBalanceType: book.openingBalanceType,
        totalReceipts,
        totalPayments,
        closingBalance: Math.abs(closingBalance),
        closingBalanceType: closingBalance >= 0 ? 'Debit' : 'Credit',
      },
      transactions,
      filters: {
        dateFrom: typeof request.query.dateFrom === 'string' ? request.query.dateFrom : null,
        dateTo: typeof request.query.dateTo === 'string' ? request.query.dateTo : null,
        voucherType:
          typeof request.query.voucherType === 'string' ? request.query.voucherType : null,
        transactionType:
          typeof request.query.transactionType === 'string'
            ? request.query.transactionType
            : null,
        memberId: intOrNull(request.query.memberId),
        agentId: intOrNull(request.query.agentId),
        paymentMode:
          typeof request.query.paymentMode === 'string' ? request.query.paymentMode : null,
        voucherStatus:
          typeof request.query.voucherStatus === 'string' ? request.query.voucherStatus : null,
      },
    });
  })
);

router.get(
  '/:trBookId',
  asyncHandler(async (request, response) => {
    const trBookId = Number(request.params.trBookId);
    if (!Number.isInteger(trBookId) || trBookId < 1) {
      throw AppError.invalid('Invalid trBookId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect} ${detailJoins} WHERE tb.tr_book_id = ? LIMIT 1`,
      [trBookId]
    );
    if (!rows[0]) throw AppError.notFound('TR Book not found.');

    const [historyRows] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblTRBookStatusHistory
       WHERE tr_book_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [trBookId]
    );

    sendSuccess(response, {
      ...mapRow(rows[0]),
      statusHistory: historyRows.map((row) => ({
        historyId: Number(row.history_id),
        fromStatus: row.from_status ?? null,
        toStatus: row.to_status,
        remarks: row.remarks ?? null,
        changedBy: row.changed_by ? Number(row.changed_by) : null,
        changedAt: row.changed_at,
      })),
    });
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body as Record<string, unknown>;
    const validated = validatePayload(body);
    const openingBalance = numOrNull(body.openingBalance) ?? 0;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let trBookCode = emptyToNull(body.trBookCode);
      if (!trBookCode) {
        trBookCode = await generateTrBookCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT tr_book_id FROM tblTRBook WHERE tr_book_code = ? LIMIT 1`,
        [trBookCode]
      );
      if (dup[0]) throw AppError.exists('TR Book code already exists.');

      const ledgerMeta = await assertLedgerRules(connection, {
        trBookType: validated.trBookType,
        branchId: validated.branchId,
        financialYearId: validated.financialYearId,
        linkedLedgerAccountId: validated.linkedLedgerAccountId,
        linkedBankId: validated.linkedBankId,
        status: validated.status,
      });

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblTRBook (
           tr_book_code, tr_book_name, tr_book_type, book_number, description, company_name,
           branch_id, department_id, responsible_person_id, financial_year_id,
           linked_account_group_id, linked_ledger_account_id, linked_bank_id, account_nature,
           opening_balance, opening_balance_type, opening_balance_date, current_balance,
           voucher_number_prefix, auto_number_generation, starting_number, number_reset_frequency,
           allow_backdated_entries, backdate_limit_days, require_narration,
           require_reference_number, allow_manual_entry, require_approval, display_order,
           allow_view, allow_entry, allow_edit, allow_approval, allow_export, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          trBookCode,
          validated.trBookName,
          validated.trBookType,
          emptyToNull(body.bookNumber),
          emptyToNull(body.description),
          validated.companyName,
          validated.branchId,
          intOrNull(body.departmentId),
          intOrNull(body.responsiblePersonId),
          validated.financialYearId,
          ledgerMeta.linkedAccountGroupId,
          validated.linkedLedgerAccountId,
          validated.trBookType === 'Bank Book' ? validated.linkedBankId : intOrNull(body.linkedBankId),
          ledgerMeta.accountNature,
          openingBalance,
          validated.openingBalanceType,
          validated.openingBalanceDate,
          openingBalance,
          emptyToNull(body.voucherNumberPrefix),
          boolToTiny(body.autoNumberGeneration, true),
          intOrNull(body.startingNumber) ?? 1,
          validated.numberResetFrequency,
          boolToTiny(body.allowBackdatedEntries, false),
          intOrNull(body.backdateLimitDays),
          boolToTiny(body.requireNarration, true),
          boolToTiny(body.requireReferenceNumber, false),
          boolToTiny(body.allowManualEntry, true),
          boolToTiny(body.requireApproval, false),
          intOrNull(body.displayOrder),
          boolToTiny(body.allowView, true),
          boolToTiny(body.allowEntry, true),
          boolToTiny(body.allowEdit, true),
          boolToTiny(body.allowApproval, false),
          boolToTiny(body.allowExport, true),
          validated.status,
          request.user?.userId ?? null,
        ]
      );

      const trBookId = Number(result.insertId);
      await upsertAccessMappings(
        connection,
        trBookId,
        validated.allowedRoleIds,
        validated.allowedUserIds
      );
      await writeStatusHistory(
        connection,
        trBookId,
        null,
        validated.status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { trBookId, trBookCode }, 'TR Book created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:trBookId',
  asyncHandler(async (request, response) => {
    const trBookId = Number(request.params.trBookId);
    if (!Number.isInteger(trBookId) || trBookId < 1) {
      throw AppError.invalid('Invalid trBookId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblTRBook WHERE tr_book_id = ? LIMIT 1`,
      [trBookId]
    );
    if (!existingRows[0]) throw AppError.notFound('TR Book not found.');
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;
    const validated = validatePayload(body);
    const openingBalance = numOrNull(body.openingBalance) ?? Number(existing.opening_balance ?? 0);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const ledgerMeta = await assertLedgerRules(connection, {
        trBookType: validated.trBookType,
        branchId: validated.branchId,
        financialYearId: validated.financialYearId,
        linkedLedgerAccountId: validated.linkedLedgerAccountId,
        linkedBankId: validated.linkedBankId,
        status: validated.status,
        excludeId: trBookId,
      });

      await connection.query(
        `UPDATE tblTRBook SET
           tr_book_name = ?, tr_book_type = ?, book_number = ?, description = ?, company_name = ?,
           branch_id = ?, department_id = ?, responsible_person_id = ?, financial_year_id = ?,
           linked_account_group_id = ?, linked_ledger_account_id = ?, linked_bank_id = ?,
           account_nature = ?, opening_balance = ?, opening_balance_type = ?, opening_balance_date = ?,
           current_balance = ?, voucher_number_prefix = ?, auto_number_generation = ?,
           starting_number = ?, number_reset_frequency = ?, allow_backdated_entries = ?,
           backdate_limit_days = ?, require_narration = ?, require_reference_number = ?,
           allow_manual_entry = ?, require_approval = ?, display_order = ?,
           allow_view = ?, allow_entry = ?, allow_edit = ?, allow_approval = ?, allow_export = ?,
           status = ?
         WHERE tr_book_id = ?`,
        [
          validated.trBookName,
          validated.trBookType,
          emptyToNull(body.bookNumber),
          emptyToNull(body.description),
          validated.companyName,
          validated.branchId,
          intOrNull(body.departmentId),
          intOrNull(body.responsiblePersonId),
          validated.financialYearId,
          ledgerMeta.linkedAccountGroupId,
          validated.linkedLedgerAccountId,
          validated.trBookType === 'Bank Book'
            ? validated.linkedBankId
            : intOrNull(body.linkedBankId),
          ledgerMeta.accountNature,
          openingBalance,
          validated.openingBalanceType,
          validated.openingBalanceDate,
          openingBalance,
          emptyToNull(body.voucherNumberPrefix),
          boolToTiny(body.autoNumberGeneration, Boolean(existing.auto_number_generation)),
          intOrNull(body.startingNumber) ?? Number(existing.starting_number ?? 1),
          validated.numberResetFrequency,
          boolToTiny(body.allowBackdatedEntries, Boolean(existing.allow_backdated_entries)),
          intOrNull(body.backdateLimitDays),
          boolToTiny(body.requireNarration, Boolean(existing.require_narration)),
          boolToTiny(body.requireReferenceNumber, Boolean(existing.require_reference_number)),
          boolToTiny(body.allowManualEntry, Boolean(existing.allow_manual_entry)),
          boolToTiny(body.requireApproval, Boolean(existing.require_approval)),
          intOrNull(body.displayOrder),
          boolToTiny(body.allowView, Boolean(existing.allow_view)),
          boolToTiny(body.allowEntry, Boolean(existing.allow_entry)),
          boolToTiny(body.allowEdit, Boolean(existing.allow_edit)),
          boolToTiny(body.allowApproval, Boolean(existing.allow_approval)),
          boolToTiny(body.allowExport, Boolean(existing.allow_export)),
          validated.status,
          trBookId,
        ]
      );

      await upsertAccessMappings(
        connection,
        trBookId,
        validated.allowedRoleIds,
        validated.allowedUserIds
      );
      await writeStatusHistory(
        connection,
        trBookId,
        String(existing.status),
        validated.status,
        request.user?.userId ?? null,
        emptyToNull(body.statusRemarks)
      );
      await connection.commit();
      sendSuccess(response, { trBookId }, 'TR Book updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:trBookId/status',
  asyncHandler(async (request, response) => {
    const trBookId = Number(request.params.trBookId);
    if (!Number.isInteger(trBookId) || trBookId < 1) {
      throw AppError.invalid('Invalid trBookId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblTRBook WHERE tr_book_id = ? LIMIT 1`,
      [trBookId]
    );
    if (!existingRows[0]) throw AppError.notFound('TR Book not found.');
    const existing = existingRows[0];
    const nextStatus = existing.status === 'Active' ? 'Inactive' : 'Active';

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      if (nextStatus === 'Active') {
        await assertLedgerRules(connection, {
          trBookType: String(existing.tr_book_type),
          branchId: Number(existing.branch_id),
          financialYearId: Number(existing.financial_year_id),
          linkedLedgerAccountId: Number(existing.linked_ledger_account_id),
          linkedBankId: existing.linked_bank_id ? Number(existing.linked_bank_id) : null,
          status: nextStatus,
          excludeId: trBookId,
        });
      }

      await connection.query(`UPDATE tblTRBook SET status = ? WHERE tr_book_id = ?`, [
        nextStatus,
        trBookId,
      ]);
      await writeStatusHistory(
        connection,
        trBookId,
        String(existing.status),
        nextStatus,
        request.user?.userId ?? null,
        nextStatus === 'Inactive' ? 'Deactivated from listing' : 'Reactivated from listing'
      );
      await connection.commit();
      sendSuccess(response, { trBookId, status: nextStatus }, 'TR Book status updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
