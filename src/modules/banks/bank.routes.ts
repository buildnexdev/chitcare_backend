/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 10/12/2026
 * @description This file contains the routes for the bank management.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { encryptField, lastDigits, maskAccountNumber } from '../../shared/fieldEncryption';

const router = Router();

/*
 * This function is used to define the BANK_TYPES type.
*/
const BANK_TYPES = [
  'Public Sector',
  'Private Sector',
  'Cooperative',
  'Small Finance',
  'Payments Bank',
  'Other',
] as const;

/*
 * This function is used to define the ACCOUNT_TYPES type.
*/
const ACCOUNT_TYPES = [
  'Savings',
  'Current',
  'Cash Credit',
  'Overdraft',
  'Fixed Deposit',
  'Recurring Deposit',
  'Other',
] as const;

/*
 * This function is used to define the ACCOUNT_USAGES type.
*/
const ACCOUNT_USAGES = [
  'Collection',
  'Payment',
  'Office Expenses',
  'Salary',
  'Chit Operations',
  'General Banking',
] as const;

/*
 * This function is used to define the COMMON_BANKS type.
*/
const COMMON_BANKS = [
  'State Bank of India',
  'HDFC Bank',
  'ICICI Bank',
  'Axis Bank',
  'Canara Bank',
  'Bank of Baroda',
  'Punjab National Bank',
  'Union Bank of India',
  'Indian Bank',
  'Kotak Mahindra Bank',
  'Yes Bank',
  'IDFC First Bank',
] as const;

/*
 * This function is used to define the APPROVAL_LEVELS type.
*/
const APPROVAL_LEVELS = ['Level 1', 'Level 2', 'Level 3', 'Multi-Level'] as const;

/*
 * This function is used to define the emptyToNull function.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the intOrNull function.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the numOrNull function.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/*
 * This function is used to define the boolToTiny function.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the toIdArray function.
*/
const toIdArray = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
};

/*
 * This function is used to define the toStringArray function.
*/
const toStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item).trim()).filter(Boolean);
};

/*
 * This function is used to define the generateBankCode function.
*/
const generateBankCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblBank`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `BNK${String(next).padStart(3, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory function.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  bankId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblBankStatusHistory
       (bank_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [bankId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the staffNameExpr function.
*/
const staffNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.FullName), ''), NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstName, ''), ' ', COALESCE(${alias}.lastName, ''))), ''), CONCAT('User #', ${alias}.UserId))`;

/*
 * This function is used to define the mapRow function.
*/
const mapRow = (row: RowDataPacket) => ({
  bankId: Number(row.bank_id),
  bankCode: row.bank_code,
  bankName: row.bank_name,
  bankShortName: row.bank_short_name ?? null,
  bankType: row.bank_type,
  description: row.description ?? null,
  accountHolderName: row.account_holder_name,
  accountNumberMasked: maskAccountNumber(row.account_number_last4),
  accountType: row.account_type,
  ifscCode: row.ifsc_code,
  micrCode: row.micr_code ?? null,
  bankBranchName: row.bank_branch_name,
  branchAddress: row.branch_address ?? null,
  city: row.city ?? null,
  district: row.district ?? null,
  state: row.state ?? null,
  pincode: row.pincode ?? null,
  companyName: row.company_name ?? null,
  branchScope: row.branch_scope,
  defaultBranchId: row.default_branch_id ? Number(row.default_branch_id) : null,
  defaultBranchName: row.default_branch_name ?? null,
  responsiblePersonId: row.responsible_person_id ? Number(row.responsible_person_id) : null,
  responsiblePersonName: row.responsible_person_name ?? null,
  linkedLedgerAccountId: row.linked_ledger_account_id
    ? Number(row.linked_ledger_account_id)
    : null,
  linkedLedgerAccountCode: row.linked_ledger_account_code ?? null,
  linkedLedgerAccountName: row.linked_ledger_account_name ?? null,
  openingBalance: Number(row.opening_balance ?? 0),
  openingBalanceType: row.opening_balance_type,
  openingBalanceDate: row.opening_balance_date ?? null,
  currentBalance: Number(row.current_balance ?? 0),
  reconciliationRequired: Boolean(row.reconciliation_required),
  reconciliationPending: Boolean(row.reconciliation_pending),
  allowDirectPosting: Boolean(row.allow_direct_posting),
  allowBankTransfers: Boolean(row.allow_bank_transfers),
  allowChequeTransactions: Boolean(row.allow_cheque_transactions),
  allowOnlineTransactions: Boolean(row.allow_online_transactions),
  upiId: row.upi_id ?? null,
  upiEnabled: Boolean(row.upi_enabled),
  netBankingEnabled: Boolean(row.net_banking_enabled),
  neftEnabled: Boolean(row.neft_enabled),
  rtgsEnabled: Boolean(row.rtgs_enabled),
  impsEnabled: Boolean(row.imps_enabled),
  chequeEnabled: Boolean(row.cheque_enabled),
  minimumTransferAmount:
    row.minimum_transfer_amount === null || row.minimum_transfer_amount === undefined
      ? null
      : Number(row.minimum_transfer_amount),
  maximumTransferAmount:
    row.maximum_transfer_amount === null || row.maximum_transfer_amount === undefined
      ? null
      : Number(row.maximum_transfer_amount),
  approvalRequired: Boolean(row.approval_required),
  approvalLevel: row.approval_level ?? null,
  customerId: row.customer_id ?? null,
  bankContactNumber: row.bank_contact_number ?? null,
  bankEmail: row.bank_email ?? null,
  relationshipManager: row.relationship_manager ?? null,
  accountOpeningDate: row.account_opening_date ?? null,
  accountClosingDate: row.account_closing_date ?? null,
  supportingDocuments: row.supporting_documents ?? null,
  remarks: row.remarks ?? null,
  status: row.status,
  branchIds: row.branch_ids
    ? String(row.branch_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  branchNames: row.branch_names ?? null,
  branchCount: Number(row.branch_count ?? 0),
  accountUsages: row.account_usages
    ? String(row.account_usages)
        .split('|')
        .map((item) => item.trim())
        .filter(Boolean)
    : [],
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

/*
 * This function is used to define the detailSelect function.
*/
const detailSelect = `
  b.*,
  db.branchName AS default_branch_name,
  ${staffNameExpr('rp')} AS responsible_person_name,
  a.account_code AS linked_ledger_account_code,
  a.account_name AS linked_ledger_account_name,
  (
    SELECT COUNT(*) FROM tblBankBranchMapping bm WHERE bm.bank_id = b.bank_id
  ) AS branch_count,
  (
    SELECT GROUP_CONCAT(bm.branch_id ORDER BY bm.branch_id SEPARATOR ',')
    FROM tblBankBranchMapping bm WHERE bm.bank_id = b.bank_id
  ) AS branch_ids,
  (
    SELECT GROUP_CONCAT(br.branchName ORDER BY br.branchName SEPARATOR ', ')
    FROM tblBankBranchMapping bm
    INNER JOIN tblBranch br ON br.branchID = bm.branch_id
    WHERE bm.bank_id = b.bank_id
  ) AS branch_names,
  (
    SELECT GROUP_CONCAT(um.usage_type ORDER BY um.usage_type SEPARATOR '|')
    FROM tblBankUsageMapping um WHERE um.bank_id = b.bank_id
  ) AS account_usages
`;

/*
 * This function is used to define the detailJoins function.
*/
const detailJoins = `
  FROM tblBank b
  LEFT JOIN tblBranch db ON db.branchID = b.default_branch_id
  LEFT JOIN tblUser rp ON rp.UserId = b.responsible_person_id
  LEFT JOIN tblAccount a ON a.account_id = b.linked_ledger_account_id
`;

/*
 * This function is used to define the upsertMappings function.
*/
const upsertMappings = async (
  connection: PoolConnection,
  bankId: number,
  branchScope: string,
  branchIds: number[],
  accountUsages: string[]
) => {
  await connection.query(`DELETE FROM tblBankBranchMapping WHERE bank_id = ?`, [bankId]);
  if (branchScope === 'Selected Branches') {
    for (const branchId of branchIds) {
      await connection.query(
        `INSERT INTO tblBankBranchMapping (bank_id, branch_id) VALUES (?, ?)`,
        [bankId, branchId]
      );
    }
  }

  await connection.query(`DELETE FROM tblBankUsageMapping WHERE bank_id = ?`, [bankId]);
  for (const usage of accountUsages) {
    await connection.query(
      `INSERT INTO tblBankUsageMapping (bank_id, usage_type) VALUES (?, ?)`,
      [bankId, usage]
    );
  }
};

/*
 * This function is used to define the validatePayload function.
*/
const validatePayload = (body: Record<string, unknown>, existing?: RowDataPacket) => {
  const bankName = emptyToNull(body.bankName);
  const bankType = emptyToNull(body.bankType) ?? existing?.bank_type;
  const accountHolderName = emptyToNull(body.accountHolderName);
  const accountType = emptyToNull(body.accountType) ?? existing?.account_type;
  const ifscCode = emptyToNull(body.ifscCode)?.toUpperCase();
  const bankBranchName = emptyToNull(body.bankBranchName);
  const status = emptyToNull(body.status) ?? existing?.status ?? 'Active';
  const branchScope = emptyToNull(body.branchScope) ?? existing?.branch_scope ?? 'All Branches';
  const branchIds = toIdArray(body.branchIds);
  const accountUsages = toStringArray(body.accountUsages);
  const accountNumber = emptyToNull(body.accountNumber)?.replace(/\s/g, '') ?? null;
  const confirmAccountNumber =
    emptyToNull(body.confirmAccountNumber)?.replace(/\s/g, '') ?? null;
  const approvalRequired = boolToTiny(
    body.approvalRequired,
    existing ? Boolean(existing.approval_required) : false
  );

  if (!bankName) throw AppError.validation('Bank name is required.');
  if (!bankType || !BANK_TYPES.includes(bankType as (typeof BANK_TYPES)[number])) {
    throw AppError.validation('Valid bank type is required.');
  }
  if (!accountHolderName) throw AppError.validation('Account holder name is required.');
  if (!accountType || !ACCOUNT_TYPES.includes(accountType as (typeof ACCOUNT_TYPES)[number])) {
    throw AppError.validation('Valid account type is required.');
  }
  if (!ifscCode) throw AppError.validation('IFSC code is required.');
  if (!bankBranchName) throw AppError.validation('Bank branch name is required.');
  if (!existing && !accountNumber) {
    throw AppError.validation('Account number is required.');
  }
  if (accountNumber && accountNumber !== confirmAccountNumber) {
    throw AppError.validation('Account number and confirm account number must match.');
  }
  if (branchScope !== 'All Branches' && branchScope !== 'Selected Branches') {
    throw AppError.validation('Invalid branch applicability.');
  }
  if (branchScope === 'Selected Branches' && branchIds.length === 0) {
    throw AppError.validation('Select at least one branch when applicability is Selected.');
  }
  for (const usage of accountUsages) {
    if (!ACCOUNT_USAGES.includes(usage as (typeof ACCOUNT_USAGES)[number])) {
      throw AppError.validation(`Invalid account usage: ${usage}`);
    }
  }
  if (approvalRequired) {
    const approvalLevel = emptyToNull(body.approvalLevel) ?? existing?.approval_level;
    if (
      !approvalLevel ||
      !APPROVAL_LEVELS.includes(approvalLevel as (typeof APPROVAL_LEVELS)[number])
    ) {
      throw AppError.validation('Approval level is required when approval is enabled.');
    }
  }

  return {
    bankName,
    bankType: String(bankType),
    accountHolderName,
    accountType: String(accountType),
    ifscCode,
    bankBranchName,
    status: String(status),
    branchScope: String(branchScope),
    branchIds,
    accountUsages,
    accountNumber,
  };
};

router.use(requireAuthentication);

router.get(
  '/lookups/meta',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, {
      bankTypes: BANK_TYPES,
      accountTypes: ACCOUNT_TYPES,
      accountUsages: ACCOUNT_USAGES,
      commonBanks: COMMON_BANKS,
      approvalLevels: APPROVAL_LEVELS,
      companies: ['Chit Care'],
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const bankType =
      typeof request.query.bankType === 'string' ? request.query.bankType.trim() : '';
    const accountType =
      typeof request.query.accountType === 'string' ? request.query.accountType.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const reconciliation =
      typeof request.query.reconciliation === 'string'
        ? request.query.reconciliation.trim()
        : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['b.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(b.bank_code LIKE ? OR b.bank_name LIKE ? OR b.account_holder_name LIKE ? OR b.ifsc_code LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (bankType) {
      filters.push('b.bank_type = ?');
      params.push(bankType);
    }
    if (accountType) {
      filters.push('b.account_type = ?');
      params.push(accountType);
    }
    if (branchId) {
      filters.push(
        `(b.branch_scope = 'All Branches' OR b.default_branch_id = ? OR EXISTS (
           SELECT 1 FROM tblBankBranchMapping bm
           WHERE bm.bank_id = b.bank_id AND bm.branch_id = ?
         ))`
      );
      params.push(branchId, branchId);
    }
    if (status) {
      filters.push('b.status = ?');
      params.push(status);
    }
    if (reconciliation === 'Enabled' || reconciliation === 'Yes') {
      filters.push('b.reconciliation_required = 1');
    } else if (reconciliation === 'Disabled' || reconciliation === 'No') {
      filters.push('b.reconciliation_required = 0');
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${detailJoins} WHERE ${where}`,
      params
    );
    const [summaryRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COUNT(*) AS total_banks,
         SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) AS active_banks,
         COALESCE(SUM(CASE WHEN status = 'Active' THEN current_balance ELSE 0 END), 0) AS total_balance,
         SUM(CASE WHEN reconciliation_required = 1 AND reconciliation_pending = 1 THEN 1 ELSE 0 END) AS reconciliation_pending
       FROM tblBank
       WHERE isPublish = 1`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE ${where}
       ORDER BY b.bank_name ASC, b.bank_id ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      summary: {
        totalBankAccounts: Number(summaryRows[0]?.total_banks ?? 0),
        activeBankAccounts: Number(summaryRows[0]?.active_banks ?? 0),
        totalBankBalance: Number(summaryRows[0]?.total_balance ?? 0),
        reconciliationPending: Number(summaryRows[0]?.reconciliation_pending ?? 0),
      },
      bankTypes: BANK_TYPES,
      accountTypes: ACCOUNT_TYPES,
      accountUsages: ACCOUNT_USAGES,
      commonBanks: COMMON_BANKS,
      approvalLevels: APPROVAL_LEVELS,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No banks found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/ifsc/:code',
  asyncHandler(async (request, response) => {
    const code = String(request.params.code ?? '')
      .trim()
      .toUpperCase();
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(code)) {
      throw AppError.validation('Enter a valid 11-character IFSC code.');
    }

    const apiResponse = await fetch(`https://ifsc.razorpay.com/${code}`);
    if (apiResponse.status === 404) {
      throw AppError.notFound('IFSC code not found.');
    }
    if (!apiResponse.ok) {
      throw AppError.invalid('Unable to look up IFSC code right now.');
    }

    const payload = (await apiResponse.json()) as {
      BANK?: string;
      BRANCH?: string;
      IFSC?: string;
      ADDRESS?: string;
      CITY?: string;
      DISTRICT?: string;
      STATE?: string;
      MICR?: string;
    };

    sendSuccess(response, {
      ifscCode: payload.IFSC || code,
      bankName: payload.BANK || '',
      branchName: payload.BRANCH || '',
      address: payload.ADDRESS || '',
      city: payload.CITY || '',
      district: payload.DISTRICT || '',
      state: payload.STATE || '',
      micrCode: payload.MICR || '',
    });
  })
);

router.get(
  '/:bankId',
  asyncHandler(async (request, response) => {
    const bankId = Number(request.params.bankId);
    if (!Number.isInteger(bankId) || bankId < 1) {
      throw AppError.invalid('Invalid bankId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE b.bank_id = ? AND b.isPublish = 1
       LIMIT 1`,
      [bankId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Bank not found.');
    }

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblBankStatusHistory
       WHERE bank_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [bankId]
    );

    sendSuccess(response, {
      ...mapRow(rows[0]),
      statusHistory: statusHistory.map((item) => ({
        historyId: Number(item.history_id),
        fromStatus: item.from_status,
        toStatus: item.to_status,
        remarks: item.remarks,
        changedBy: item.changed_by ? Number(item.changed_by) : null,
        changedAt: item.changed_at,
      })),
    });
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body as Record<string, unknown>;
    const validated = validatePayload(body);
    const encrypted = encryptField(validated.accountNumber);
    const last4 = lastDigits(validated.accountNumber, 4);
    if (!encrypted) {
      throw AppError.validation('Unable to secure account number.');
    }

    const openingBalance = numOrNull(body.openingBalance) ?? 0;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let bankCode = emptyToNull(body.bankCode);
      if (!bankCode) {
        bankCode = await generateBankCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT bank_id FROM tblBank WHERE bank_code = ? LIMIT 1`,
        [bankCode]
      );
      if (dup[0]) {
        throw AppError.exists('Bank code already exists.');
      }

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblBank (
           bank_code, bank_name, bank_short_name, bank_type, description, account_holder_name,
           account_number_encrypted, account_number_last4, account_type, ifsc_code, micr_code,
           bank_branch_name, branch_address, city, district, state, pincode, company_name,
           branch_scope, default_branch_id, responsible_person_id, linked_ledger_account_id,
           opening_balance, opening_balance_type, opening_balance_date, current_balance,
           reconciliation_required, reconciliation_pending, allow_direct_posting,
           allow_bank_transfers, allow_cheque_transactions, allow_online_transactions,
           upi_id, upi_enabled, net_banking_enabled, neft_enabled, rtgs_enabled, imps_enabled,
           cheque_enabled, minimum_transfer_amount, maximum_transfer_amount, approval_required,
           approval_level, customer_id, bank_contact_number, bank_email, relationship_manager,
           account_opening_date, account_closing_date, supporting_documents, remarks, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          bankCode,
          validated.bankName,
          emptyToNull(body.bankShortName),
          validated.bankType,
          emptyToNull(body.description),
          validated.accountHolderName,
          encrypted,
          last4,
          validated.accountType,
          validated.ifscCode,
          emptyToNull(body.micrCode),
          validated.bankBranchName,
          emptyToNull(body.branchAddress),
          emptyToNull(body.city),
          emptyToNull(body.district),
          emptyToNull(body.state),
          emptyToNull(body.pincode),
          emptyToNull(body.companyName) ?? 'Chit Care',
          validated.branchScope,
          intOrNull(body.defaultBranchId),
          intOrNull(body.responsiblePersonId),
          intOrNull(body.linkedLedgerAccountId),
          openingBalance,
          emptyToNull(body.openingBalanceType) ?? 'Debit',
          emptyToNull(body.openingBalanceDate),
          openingBalance,
          boolToTiny(body.reconciliationRequired, true),
          boolToTiny(body.reconciliationPending, false),
          boolToTiny(body.allowDirectPosting, true),
          boolToTiny(body.allowBankTransfers, true),
          boolToTiny(body.allowChequeTransactions, true),
          boolToTiny(body.allowOnlineTransactions, true),
          emptyToNull(body.upiId),
          boolToTiny(body.upiEnabled, false),
          boolToTiny(body.netBankingEnabled, false),
          boolToTiny(body.neftEnabled, true),
          boolToTiny(body.rtgsEnabled, true),
          boolToTiny(body.impsEnabled, true),
          boolToTiny(body.chequeEnabled, true),
          numOrNull(body.minimumTransferAmount),
          numOrNull(body.maximumTransferAmount),
          boolToTiny(body.approvalRequired, false),
          emptyToNull(body.approvalLevel),
          emptyToNull(body.customerId),
          emptyToNull(body.bankContactNumber),
          emptyToNull(body.bankEmail),
          emptyToNull(body.relationshipManager),
          emptyToNull(body.accountOpeningDate),
          emptyToNull(body.accountClosingDate),
          emptyToNull(body.supportingDocuments),
          emptyToNull(body.remarks),
          validated.status,
          request.user?.userId ?? null,
        ]
      );

      const bankId = Number(result.insertId);
      await upsertMappings(
        connection,
        bankId,
        validated.branchScope,
        validated.branchIds,
        validated.accountUsages
      );
      await writeStatusHistory(
        connection,
        bankId,
        null,
        validated.status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { bankId, bankCode }, 'Bank account created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:bankId',
  asyncHandler(async (request, response) => {
    const bankId = Number(request.params.bankId);
    if (!Number.isInteger(bankId) || bankId < 1) {
      throw AppError.invalid('Invalid bankId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblBank WHERE bank_id = ? LIMIT 1`,
      [bankId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Bank not found.');
    }
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;
    const validated = validatePayload(body, existing);

    let encrypted = existing.account_number_encrypted as string;
    let last4 = existing.account_number_last4 as string | null;
    if (validated.accountNumber) {
      encrypted = encryptField(validated.accountNumber) as string;
      last4 = lastDigits(validated.accountNumber, 4);
    }

    const bankCode = emptyToNull(body.bankCode) ?? existing.bank_code;
    if (bankCode !== existing.bank_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT bank_id FROM tblBank WHERE bank_code = ? AND bank_id <> ? LIMIT 1`,
        [bankCode, bankId]
      );
      if (dup[0]) {
        throw AppError.exists('Bank code already exists.');
      }
    }

    const openingBalance =
      numOrNull(body.openingBalance) ?? Number(existing.opening_balance ?? 0);
    const previousOpening = Number(existing.opening_balance ?? 0);
    const previousCurrent = Number(existing.current_balance ?? 0);
    const currentBalance = previousCurrent - previousOpening + openingBalance;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblBank
         SET bank_code = ?,
             bank_name = ?,
             bank_short_name = ?,
             bank_type = ?,
             description = ?,
             account_holder_name = ?,
             account_number_encrypted = ?,
             account_number_last4 = ?,
             account_type = ?,
             ifsc_code = ?,
             micr_code = ?,
             bank_branch_name = ?,
             branch_address = ?,
             city = ?,
             district = ?,
             state = ?,
             pincode = ?,
             company_name = ?,
             branch_scope = ?,
             default_branch_id = ?,
             responsible_person_id = ?,
             linked_ledger_account_id = ?,
             opening_balance = ?,
             opening_balance_type = ?,
             opening_balance_date = ?,
             current_balance = ?,
             reconciliation_required = ?,
             reconciliation_pending = ?,
             allow_direct_posting = ?,
             allow_bank_transfers = ?,
             allow_cheque_transactions = ?,
             allow_online_transactions = ?,
             upi_id = ?,
             upi_enabled = ?,
             net_banking_enabled = ?,
             neft_enabled = ?,
             rtgs_enabled = ?,
             imps_enabled = ?,
             cheque_enabled = ?,
             minimum_transfer_amount = ?,
             maximum_transfer_amount = ?,
             approval_required = ?,
             approval_level = ?,
             customer_id = ?,
             bank_contact_number = ?,
             bank_email = ?,
             relationship_manager = ?,
             account_opening_date = ?,
             account_closing_date = ?,
             supporting_documents = ?,
             remarks = ?,
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE bank_id = ?`,
        [
          bankCode,
          validated.bankName,
          emptyToNull(body.bankShortName),
          validated.bankType,
          emptyToNull(body.description),
          validated.accountHolderName,
          encrypted,
          last4,
          validated.accountType,
          validated.ifscCode,
          emptyToNull(body.micrCode),
          validated.bankBranchName,
          emptyToNull(body.branchAddress),
          emptyToNull(body.city),
          emptyToNull(body.district),
          emptyToNull(body.state),
          emptyToNull(body.pincode),
          emptyToNull(body.companyName) ?? existing.company_name,
          validated.branchScope,
          intOrNull(body.defaultBranchId),
          intOrNull(body.responsiblePersonId),
          intOrNull(body.linkedLedgerAccountId),
          openingBalance,
          emptyToNull(body.openingBalanceType) ?? existing.opening_balance_type,
          emptyToNull(body.openingBalanceDate),
          currentBalance,
          boolToTiny(body.reconciliationRequired, true),
          boolToTiny(body.reconciliationPending, Boolean(existing.reconciliation_pending)),
          boolToTiny(body.allowDirectPosting, true),
          boolToTiny(body.allowBankTransfers, true),
          boolToTiny(body.allowChequeTransactions, true),
          boolToTiny(body.allowOnlineTransactions, true),
          emptyToNull(body.upiId),
          boolToTiny(body.upiEnabled, false),
          boolToTiny(body.netBankingEnabled, false),
          boolToTiny(body.neftEnabled, true),
          boolToTiny(body.rtgsEnabled, true),
          boolToTiny(body.impsEnabled, true),
          boolToTiny(body.chequeEnabled, true),
          numOrNull(body.minimumTransferAmount),
          numOrNull(body.maximumTransferAmount),
          boolToTiny(body.approvalRequired, false),
          emptyToNull(body.approvalLevel),
          emptyToNull(body.customerId),
          emptyToNull(body.bankContactNumber),
          emptyToNull(body.bankEmail),
          emptyToNull(body.relationshipManager),
          emptyToNull(body.accountOpeningDate),
          emptyToNull(body.accountClosingDate),
          emptyToNull(body.supportingDocuments),
          emptyToNull(body.remarks),
          validated.status,
          bankId,
        ]
      );

      await upsertMappings(
        connection,
        bankId,
        validated.branchScope,
        validated.branchIds,
        validated.accountUsages
      );
      await writeStatusHistory(
        connection,
        bankId,
        existing.status,
        validated.status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { bankId }, 'Bank account updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:bankId/status',
  asyncHandler(async (request, response) => {
    const bankId = Number(request.params.bankId);
    if (!Number.isInteger(bankId) || bankId < 1) {
      throw AppError.invalid('Invalid bankId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT bank_id, status FROM tblBank WHERE bank_id = ? AND isPublish = 1 LIMIT 1`,
      [bankId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Bank not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblBank
         SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
         WHERE bank_id = ?`,
        [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, bankId]
      );
      await writeStatusHistory(
        connection,
        bankId,
        rows[0].status,
        nextStatus,
        request.user?.userId ?? null,
        nextStatus === 'Inactive' ? 'Bank deactivated' : 'Bank activated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { bankId, status: nextStatus },
        nextStatus === 'Inactive' ? 'Bank deactivated' : 'Bank activated'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:bankId',
  asyncHandler(async (request, response) => {
    const bankId = Number(request.params.bankId);
    if (!Number.isInteger(bankId) || bankId < 1) {
      throw AppError.invalid('Invalid bankId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT bank_id, status FROM tblBank WHERE bank_id = ? AND isPublish = 1 LIMIT 1`,
      [bankId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Bank not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblBank
         SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
         WHERE bank_id = ?`,
        [request.user?.userId ?? null, bankId]
      );
      await writeStatusHistory(
        connection,
        bankId,
        rows[0].status,
        'Inactive',
        request.user?.userId ?? null,
        'Bank deleted'
      );
      await connection.commit();
      sendSuccess(response, { bankId }, 'Bank deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
