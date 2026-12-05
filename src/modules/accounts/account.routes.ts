import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { encryptField, lastDigits, maskAccountNumber } from '../../shared/fieldEncryption';

const router = Router();

const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

const toIdArray = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
};

const isBankGroup = (groupName?: string | null, accountType?: string | null) => {
  const text = `${groupName ?? ''} ${accountType ?? ''}`.toLowerCase();
  return text.includes('bank');
};

const generateAccountCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblAccount`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `ACC${String(next).padStart(3, '0')}`;
};

const writeStatusHistory = async (
  connection: PoolConnection,
  accountId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblAccountStatusHistory (account_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [accountId, fromStatus, toStatus, remarks, changedBy]
  );
};

const mapListRow = (row: RowDataPacket) => ({
  accountId: Number(row.account_id),
  accountCode: row.account_code,
  accountName: row.account_name,
  shortName: row.short_name ?? null,
  accountGroupId: row.account_group_id ? Number(row.account_group_id) : null,
  accountGroupName: row.account_group_name ?? null,
  accountType: row.account_type,
  accountNature: row.account_nature ?? row.normal_balance ?? 'Debit',
  branchId: row.branch_id ? Number(row.branch_id) : null,
  branchName: row.branch_name ?? null,
  openingBalance: Number(row.opening_balance ?? 0),
  openingBalanceType: row.opening_balance_type ?? row.account_nature ?? 'Debit',
  currentBalance: Number(row.current_balance ?? row.opening_balance ?? 0),
  reconciliationRequired: Boolean(row.reconciliation_required),
  status: row.status,
  isSystemAccount: Boolean(row.is_system_account),
  isBankAccount: isBankGroup(row.account_group_name, row.account_type),
});

const upsertChildren = async (
  connection: PoolConnection,
  accountId: number,
  body: Record<string, unknown>,
  group: RowDataPacket,
  accountNature: string
) => {
  const openingBalance = numOrNull(body.openingBalance) ?? 0;
  const openingBalanceType =
    emptyToNull(body.openingBalanceType) ?? accountNature;
  const openingBalanceDate =
    openingBalance !== 0
      ? emptyToNull(body.openingBalanceDate) ?? new Date().toISOString().slice(0, 10)
      : emptyToNull(body.openingBalanceDate);

  await connection.query(`DELETE FROM tblAccountOpeningBalance WHERE account_id = ?`, [
    accountId,
  ]);
  await connection.query(
    `INSERT INTO tblAccountOpeningBalance
       (account_id, opening_balance, opening_balance_type, opening_balance_date)
     VALUES (?, ?, ?, ?)`,
    [accountId, openingBalance, openingBalanceType, openingBalanceDate]
  );

  await connection.query(`DELETE FROM tblAccountBalanceSummary WHERE account_id = ?`, [
    accountId,
  ]);
  await connection.query(
    `INSERT INTO tblAccountBalanceSummary
       (account_id, current_balance, balance_type, as_of_date)
     VALUES (?, ?, ?, CURDATE())`,
    [accountId, openingBalance, openingBalanceType]
  );

  const tax = (body.tax ?? {}) as Record<string, unknown>;
  const gstApplicable = boolToTiny(tax.gstApplicable, false);
  const tdsApplicable = boolToTiny(tax.tdsApplicable, false);
  if (gstApplicable && !emptyToNull(tax.gstin)) {
    throw AppError.validation('GSTIN is required when GST is applicable.');
  }
  if (tdsApplicable && !emptyToNull(tax.tdsSection)) {
    throw AppError.validation('TDS section is required when TDS is applicable.');
  }

  await connection.query(`DELETE FROM tblAccountTaxDetail WHERE account_id = ?`, [accountId]);
  await connection.query(
    `INSERT INTO tblAccountTaxDetail (
       account_id, gst_applicable, gstin, pan_number, tds_applicable, tds_section, tax_registration_type
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      accountId,
      gstApplicable,
      emptyToNull(tax.gstin),
      emptyToNull(tax.panNumber),
      tdsApplicable,
      emptyToNull(tax.tdsSection),
      emptyToNull(tax.taxRegistrationType),
    ]
  );

  const branchIds = toIdArray(body.branchIds);
  if (branchIds.length === 0) {
    throw AppError.validation('At least one applicable branch is required.');
  }
  const defaultBranchId = intOrNull(body.defaultBranchId) ?? branchIds[0];
  if (!branchIds.includes(defaultBranchId)) {
    throw AppError.validation('Default branch must be one of the applicable branches.');
  }
  const allowBranchTransactions = boolToTiny(body.allowBranchTransactions, true);
  const branchAccountCodes = (body.branchAccountCodes ?? {}) as Record<string, unknown>;

  await connection.query(`DELETE FROM tblAccountBranchMapping WHERE account_id = ?`, [
    accountId,
  ]);
  for (const branchId of branchIds) {
    await connection.query(
      `INSERT INTO tblAccountBranchMapping (
         account_id, branch_id, branch_account_code, is_default, allow_branch_transactions
       ) VALUES (?, ?, ?, ?, ?)`,
      [
        accountId,
        branchId,
        emptyToNull(branchAccountCodes[String(branchId)]),
        branchId === defaultBranchId ? 1 : 0,
        allowBranchTransactions,
      ]
    );
  }

  // Sync primary branch_id on account for listing convenience
  await connection.query(`UPDATE tblAccount SET branch_id = ? WHERE account_id = ?`, [
    defaultBranchId,
    accountId,
  ]);

  const showBank = isBankGroup(group.group_name, group.account_type);
  const [existingBankRows] = await connection.query<RowDataPacket[]>(
    `SELECT bank_account_number_encrypted, bank_account_number_last4
     FROM tblAccountBankDetail WHERE account_id = ? LIMIT 1`,
    [accountId]
  );
  await connection.query(`DELETE FROM tblAccountBankDetail WHERE account_id = ?`, [accountId]);
  if (showBank) {
    const bank = (body.bank ?? {}) as Record<string, unknown>;
    const bankName = emptyToNull(bank.bankName);
    const accountHolderName = emptyToNull(bank.accountHolderName);
    const bankAccountNumber = emptyToNull(bank.bankAccountNumber)?.replace(/\s/g, '') ?? null;
    const ifscCode = emptyToNull(bank.ifscCode)?.toUpperCase() ?? null;
    const encrypted =
      bankAccountNumber != null
        ? encryptField(bankAccountNumber)
        : (existingBankRows[0]?.bank_account_number_encrypted as string | undefined) ?? null;
    const last4 =
      bankAccountNumber != null
        ? lastDigits(bankAccountNumber, 4)
        : (existingBankRows[0]?.bank_account_number_last4 as string | undefined) ?? null;

    if (!bankName || !accountHolderName || !encrypted || !ifscCode) {
      throw AppError.validation(
        'Bank name, account holder, bank account number and IFSC are required for bank accounts.'
      );
    }
    await connection.query(
      `INSERT INTO tblAccountBankDetail (
         account_id, bank_name, bank_branch, account_holder_name, bank_account_number_encrypted,
         bank_account_number_last4, ifsc_code, bank_account_type, upi_id, opening_bank_balance,
         bank_reconciliation
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        accountId,
        bankName,
        emptyToNull(bank.bankBranch),
        accountHolderName,
        encrypted,
        last4,
        ifscCode,
        emptyToNull(bank.bankAccountType) ?? 'Savings',
        emptyToNull(bank.upiId),
        numOrNull(bank.openingBankBalance),
        boolToTiny(bank.bankReconciliation, true),
      ]
    );
  }
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const accountGroupId = intOrNull(request.query.accountGroupId);
    const accountType =
      typeof request.query.accountType === 'string' ? request.query.accountType.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const accountNature =
      typeof request.query.accountNature === 'string' ? request.query.accountNature.trim() : '';
    const reconciliationStatus =
      typeof request.query.reconciliationStatus === 'string'
        ? request.query.reconciliationStatus.trim()
        : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(a.account_code LIKE ? OR a.account_name LIKE ? OR a.short_name LIKE ? OR g.group_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (accountGroupId) {
      filters.push('a.account_group_id = ?');
      params.push(accountGroupId);
    }
    if (accountType) {
      filters.push('(a.account_type = ? OR g.group_nature = ? OR g.primary_group = ?)');
      params.push(accountType, accountType, accountType);
    }
    if (branchId) {
      filters.push(
        `(a.branch_id = ? OR EXISTS (
           SELECT 1 FROM tblAccountBranchMapping bm
           WHERE bm.account_id = a.account_id AND bm.branch_id = ?
         ))`
      );
      params.push(branchId, branchId);
    }
    if (accountNature) {
      filters.push('COALESCE(a.account_nature, g.normal_balance, ob.opening_balance_type) = ?');
      params.push(accountNature);
    }
    if (reconciliationStatus === 'Required') {
      filters.push('a.reconciliation_required = 1');
    } else if (reconciliationStatus === 'Not Required') {
      filters.push('a.reconciliation_required = 0');
    }
    if (status) {
      filters.push('a.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblAccount a
       LEFT JOIN tblAccountGroup g ON g.group_id = a.account_group_id
       LEFT JOIN tblAccountOpeningBalance ob ON ob.account_id = a.account_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         g.group_name AS account_group_name,
         g.normal_balance,
         g.group_nature,
         b.branchName AS branch_name,
         ob.opening_balance,
         ob.opening_balance_type,
         COALESCE(bs.current_balance, ob.opening_balance, 0) AS current_balance
       FROM tblAccount a
       LEFT JOIN tblAccountGroup g ON g.group_id = a.account_group_id
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       LEFT JOIN tblAccountOpeningBalance ob ON ob.account_id = a.account_id
       LEFT JOIN tblAccountBalanceSummary bs ON bs.account_id = a.account_id
       WHERE ${where}
       ORDER BY a.account_code ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapListRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No accounts found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:accountId',
  asyncHandler(async (request, response) => {
    const accountId = Number(request.params.accountId);
    if (!Number.isInteger(accountId) || accountId < 1) {
      throw AppError.invalid('Invalid accountId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         g.group_name AS account_group_name,
         g.account_type AS group_account_type,
         g.normal_balance,
         g.group_nature,
         g.primary_group,
         b.branchName AS branch_name,
         ob.opening_balance,
         ob.opening_balance_type,
         ob.opening_balance_date,
         COALESCE(bs.current_balance, ob.opening_balance, 0) AS current_balance,
         bank.bank_name,
         bank.bank_branch,
         bank.account_holder_name,
         bank.bank_account_number_last4,
         bank.ifsc_code,
         bank.bank_account_type,
         bank.upi_id,
         bank.opening_bank_balance,
         bank.bank_reconciliation,
         tax.gst_applicable,
         tax.gstin,
         tax.pan_number,
         tax.tds_applicable,
         tax.tds_section,
         tax.tax_registration_type
       FROM tblAccount a
       LEFT JOIN tblAccountGroup g ON g.group_id = a.account_group_id
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       LEFT JOIN tblAccountOpeningBalance ob ON ob.account_id = a.account_id
       LEFT JOIN tblAccountBalanceSummary bs ON bs.account_id = a.account_id
       LEFT JOIN tblAccountBankDetail bank ON bank.account_id = a.account_id
       LEFT JOIN tblAccountTaxDetail tax ON tax.account_id = a.account_id
       WHERE a.account_id = ?
       LIMIT 1`,
      [accountId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Account not found.');
    }

    const row = rows[0];
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT
         bm.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code
       FROM tblAccountBranchMapping bm
       LEFT JOIN tblBranch b ON b.branchID = bm.branch_id
       WHERE bm.account_id = ?
       ORDER BY bm.is_default DESC, b.branchName ASC`,
      [accountId]
    );

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblAccountStatusHistory WHERE account_id = ? ORDER BY changed_at DESC`,
      [accountId]
    );

    const [parentRows] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, account_code, account_name
       FROM tblAccount WHERE account_id = ? LIMIT 1`,
      [row.parent_account_id]
    );

    sendSuccess(response, {
      ...mapListRow(row),
      parentAccountId: row.parent_account_id ? Number(row.parent_account_id) : null,
      parentAccountName: parentRows[0]
        ? `${parentRows[0].account_code} — ${parentRows[0].account_name}`
        : null,
      description: row.description ?? null,
      allowTransactions: Boolean(row.allow_transactions ?? 1),
      allowDirectPosting: Boolean(row.allow_direct_posting ?? 1),
      costCenterRequired: Boolean(row.cost_center_required),
      branchApplicable: Boolean(row.branch_applicable ?? 1),
      openingBalanceDate: row.opening_balance_date ?? null,
      primaryGroup: row.primary_group ?? null,
      groupNature: row.group_nature ?? null,
      bank: row.bank_name
        ? {
            bankName: row.bank_name,
            bankBranch: row.bank_branch ?? null,
            accountHolderName: row.account_holder_name,
            bankAccountNumberMasked: maskAccountNumber(row.bank_account_number_last4),
            ifscCode: row.ifsc_code,
            bankAccountType: row.bank_account_type,
            upiId: row.upi_id ?? null,
            openingBankBalance:
              row.opening_bank_balance === null || row.opening_bank_balance === undefined
                ? null
                : Number(row.opening_bank_balance),
            bankReconciliation: Boolean(row.bank_reconciliation),
          }
        : null,
      tax: {
        gstApplicable: Boolean(row.gst_applicable),
        gstin: row.gstin ?? null,
        panNumber: row.pan_number ?? null,
        tdsApplicable: Boolean(row.tds_applicable),
        tdsSection: row.tds_section ?? null,
        taxRegistrationType: row.tax_registration_type ?? null,
      },
      branches: branches.map((item) => ({
        mappingId: Number(item.mapping_id),
        branchId: Number(item.branch_id),
        branchName: item.branch_name,
        branchCode: item.branch_code,
        branchAccountCode: item.branch_account_code,
        isDefault: Boolean(item.is_default),
        allowBranchTransactions: Boolean(item.allow_branch_transactions),
      })),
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
    const accountName = emptyToNull(body.accountName);
    const accountGroupId = intOrNull(body.accountGroupId);
    const status = emptyToNull(body.status) ?? 'Active';

    if (!accountName || !accountGroupId) {
      throw AppError.validation('Account name and account group are required.');
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [accountGroupId]
    );
    if (!groupRows[0]) {
      throw AppError.validation('Account group not found.');
    }
    if (!groupRows[0].allow_ledger_creation) {
      throw AppError.validation('Selected account group does not allow ledger creation.');
    }

    const group = groupRows[0];
    const accountType = emptyToNull(body.accountType) ?? group.account_type;
    const accountNature = emptyToNull(body.accountNature) ?? group.normal_balance;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let accountCode = emptyToNull(body.accountCode);
      if (!accountCode) {
        accountCode = await generateAccountCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT account_id FROM tblAccount WHERE account_code = ? LIMIT 1`,
        [accountCode]
      );
      if (dup[0]) {
        throw AppError.exists('Account code already exists.');
      }

      const parentAccountId = intOrNull(body.parentAccountId);
      if (parentAccountId) {
        const [parentRows] = await connection.query<RowDataPacket[]>(
          `SELECT account_id FROM tblAccount WHERE account_id = ? LIMIT 1`,
          [parentAccountId]
        );
        if (!parentRows[0]) {
          throw AppError.validation('Parent account not found.');
        }
      }

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblAccount (
           account_code, account_name, short_name, account_group_id, parent_account_id,
           account_type, account_nature, description, allow_transactions, allow_direct_posting,
           reconciliation_required, cost_center_required, branch_applicable, is_system_account,
           status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          accountCode,
          accountName,
          emptyToNull(body.shortName),
          accountGroupId,
          parentAccountId,
          accountType,
          accountNature,
          emptyToNull(body.description),
          boolToTiny(body.allowTransactions, true),
          boolToTiny(body.allowDirectPosting, true),
          boolToTiny(body.reconciliationRequired, false),
          boolToTiny(body.costCenterRequired, false),
          boolToTiny(body.branchApplicable, true),
          boolToTiny(body.isSystemAccount, false),
          status,
          request.user?.userId ?? null,
        ]
      );

      const accountId = Number(result.insertId);
      await upsertChildren(connection, accountId, body, group, accountNature);
      await writeStatusHistory(
        connection,
        accountId,
        null,
        status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { accountId, accountCode }, 'Account created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:accountId',
  asyncHandler(async (request, response) => {
    const accountId = Number(request.params.accountId);
    if (!Number.isInteger(accountId) || accountId < 1) {
      throw AppError.invalid('Invalid accountId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAccount WHERE account_id = ? LIMIT 1`,
      [accountId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Account not found.');
    }
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;

    const accountName = emptyToNull(body.accountName);
    const accountGroupId = intOrNull(body.accountGroupId) ?? Number(existing.account_group_id);
    if (!accountName || !accountGroupId) {
      throw AppError.validation('Account name and account group are required.');
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [accountGroupId]
    );
    if (!groupRows[0]) {
      throw AppError.validation('Account group not found.');
    }
    const group = groupRows[0];
    const accountType = emptyToNull(body.accountType) ?? group.account_type;
    const accountNature = emptyToNull(body.accountNature) ?? group.normal_balance;
    const status = emptyToNull(body.status) ?? existing.status;
    const accountCode = emptyToNull(body.accountCode) ?? existing.account_code;

    if (Boolean(existing.is_system_account)) {
      // keep system flag
    }

    if (accountCode !== existing.account_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT account_id FROM tblAccount WHERE account_code = ? AND account_id <> ? LIMIT 1`,
        [accountCode, accountId]
      );
      if (dup[0]) {
        throw AppError.exists('Account code already exists.');
      }
    }

    const parentAccountId = intOrNull(body.parentAccountId);
    if (parentAccountId === accountId) {
      throw AppError.validation('An account cannot be its own parent.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAccount
         SET account_code = ?,
             account_name = ?,
             short_name = ?,
             account_group_id = ?,
             parent_account_id = ?,
             account_type = ?,
             account_nature = ?,
             description = ?,
             allow_transactions = ?,
             allow_direct_posting = ?,
             reconciliation_required = ?,
             cost_center_required = ?,
             branch_applicable = ?,
             is_system_account = ?,
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE account_id = ?`,
        [
          accountCode,
          accountName,
          emptyToNull(body.shortName),
          accountGroupId,
          parentAccountId,
          accountType,
          accountNature,
          emptyToNull(body.description),
          boolToTiny(body.allowTransactions, true),
          boolToTiny(body.allowDirectPosting, true),
          boolToTiny(body.reconciliationRequired, false),
          boolToTiny(body.costCenterRequired, false),
          boolToTiny(body.branchApplicable, true),
          Boolean(existing.is_system_account) ? 1 : boolToTiny(body.isSystemAccount, false),
          status,
          accountId,
        ]
      );

      await upsertChildren(connection, accountId, body, group, accountNature);
      await writeStatusHistory(
        connection,
        accountId,
        existing.status,
        status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { accountId }, 'Account updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:accountId/deactivate',
  asyncHandler(async (request, response) => {
    const accountId = Number(request.params.accountId);
    if (!Number.isInteger(accountId) || accountId < 1) {
      throw AppError.invalid('Invalid accountId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, status, is_system_account FROM tblAccount WHERE account_id = ? LIMIT 1`,
      [accountId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Account not found.');
    }
    if (Boolean(rows[0].is_system_account)) {
      throw AppError.validation('System accounts cannot be deactivated.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAccount SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP WHERE account_id = ?`,
        [accountId]
      );
      await writeStatusHistory(
        connection,
        accountId,
        rows[0].status,
        'Inactive',
        request.user?.userId ?? null,
        'Account deactivated'
      );
      await connection.commit();
      sendSuccess(response, { accountId, status: 'Inactive' }, 'Account deactivated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
