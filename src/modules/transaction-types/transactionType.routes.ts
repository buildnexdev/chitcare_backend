/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the transaction type routes for the transaction types.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const TRANSACTION_CATEGORIES = [
  'Receipt',
  'Payment',
  'Contra',
  'Journal',
  'Collection',
  'Auction',
  'Adjustment',
  'Other',
] as const;

const TRANSACTION_NATURES = ['Debit', 'Credit', 'Both', 'Transfer', 'Non-Financial'] as const;

const VOUCHER_TYPES = [
  'Receipt Voucher',
  'Payment Voucher',
  'Contra Voucher',
  'Journal Voucher',
  'Debit Note',
  'Credit Note',
  'Collection Voucher',
  'Auction Voucher',
] as const;

const APPROVAL_LEVELS = ['Level 1', 'Level 2', 'Level 3', 'Multi-Level'] as const;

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
 * This function is used to define the generateTransactionTypeCode type.
*/
const generateTransactionTypeCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblTransactionType`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `TT${String(next).padStart(3, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  transactionTypeId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblTransactionTypeStatusHistory
       (transaction_type_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [transactionTypeId, fromStatus, toStatus, remarks, changedBy]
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
  transactionTypeId: Number(row.transaction_type_id),
  transactionTypeCode: row.transaction_type_code,
  transactionTypeName: row.transaction_type_name,
  shortName: row.short_name ?? null,
  seriesType: row.series_type ?? null,
  vatType: row.vat_type ?? null,
  voucherSeries: row.voucher_series ?? null,
  transactionCategory: row.transaction_category,
  transactionNature: row.transaction_nature,
  description: row.description ?? null,
  voucherType: row.voucher_type,
  defaultVoucherPrefix: row.default_voucher_prefix ?? null,
  autoVoucherNumber: Boolean(row.auto_voucher_number),
  allowManualVoucherNumber: Boolean(row.allow_manual_voucher_number),
  requireNarration: Boolean(row.require_narration),
  defaultNarrationId: row.default_narration_id ? Number(row.default_narration_id) : null,
  defaultNarrationTitle: row.default_narration_title ?? null,
  requireReferenceNumber: Boolean(row.require_reference_number),
  requireAttachment: Boolean(row.require_attachment),
  defaultDebitAccountId: row.default_debit_account_id
    ? Number(row.default_debit_account_id)
    : null,
  defaultDebitAccountName: row.default_debit_account_name ?? null,
  defaultDebitAccountCode: row.default_debit_account_code ?? null,
  defaultCreditAccountId: row.default_credit_account_id
    ? Number(row.default_credit_account_id)
    : null,
  defaultCreditAccountName: row.default_credit_account_name ?? null,
  defaultCreditAccountCode: row.default_credit_account_code ?? null,
  allowAccountOverride: Boolean(row.allow_account_override),
  requireCostCategory: Boolean(row.require_cost_category),
  requireCostCenter: Boolean(row.require_cost_center),
  requireBranch: Boolean(row.require_branch),
  requireAgent: Boolean(row.require_agent),
  requireMember: Boolean(row.require_member),
  requireChitGroup: Boolean(row.require_chit_group),
  allowBackdatedTransaction: Boolean(row.allow_backdated_transaction),
  maximumBackdateDays:
    row.maximum_backdate_days === null || row.maximum_backdate_days === undefined
      ? null
      : Number(row.maximum_backdate_days),
  requireApproval: Boolean(row.require_approval),
  approvalLevel: row.approval_level ?? null,
  minimumTransactionAmount:
    row.minimum_transaction_amount === null || row.minimum_transaction_amount === undefined
      ? null
      : Number(row.minimum_transaction_amount),
  maximumTransactionAmount:
    row.maximum_transaction_amount === null || row.maximum_transaction_amount === undefined
      ? null
      : Number(row.maximum_transaction_amount),
  allowPartialPayment: Boolean(row.allow_partial_payment),
  allowMultipleAccounts: Boolean(row.allow_multiple_accounts),
  allowMultipleBranches: Boolean(row.allow_multiple_branches),
  allowReversal: Boolean(row.allow_reversal),
  requireSupportingDocument: Boolean(row.require_supporting_document),
  branchScope: row.branch_scope,
  displayOrder:
    row.display_order === null || row.display_order === undefined
      ? null
      : Number(row.display_order),
  effectiveFrom: row.effective_from ?? null,
  effectiveTo: row.effective_to ?? null,
  isSystemType: Boolean(row.is_system_type),
  status: row.status,
  branchIds: row.branch_ids
    ? String(row.branch_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  branchNames: row.branch_names ?? null,
  branchCount: Number(row.branch_count ?? 0),
  roleIds: row.role_ids
    ? String(row.role_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  roleNames: row.role_names ?? null,
  userIds: row.user_ids
    ? String(row.user_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  userNames: row.user_names ?? null,
  defaultAccountLabel:
    [
      row.default_debit_account_code
        ? `Dr ${row.default_debit_account_code}`
        : row.default_debit_account_name
          ? `Dr ${row.default_debit_account_name}`
          : null,
      row.default_credit_account_code
        ? `Cr ${row.default_credit_account_code}`
        : row.default_credit_account_name
          ? `Cr ${row.default_credit_account_name}`
          : null,
    ]
      .filter(Boolean)
      .join(' / ') || null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const detailSelect = `
  t.*,
  sn.narration_title AS default_narration_title,
  da.account_name AS default_debit_account_name,
  da.account_code AS default_debit_account_code,
  ca.account_name AS default_credit_account_name,
  ca.account_code AS default_credit_account_code,
  (
    SELECT COUNT(*) FROM tblTransactionTypeBranch tb WHERE tb.transaction_type_id = t.transaction_type_id
  ) AS branch_count,
  (
    SELECT GROUP_CONCAT(tb.branch_id ORDER BY tb.branch_id SEPARATOR ',')
    FROM tblTransactionTypeBranch tb
    WHERE tb.transaction_type_id = t.transaction_type_id
  ) AS branch_ids,
  (
    SELECT GROUP_CONCAT(b.branchName ORDER BY b.branchName SEPARATOR ', ')
    FROM tblTransactionTypeBranch tb
    INNER JOIN tblBranch b ON b.branchID = tb.branch_id
    WHERE tb.transaction_type_id = t.transaction_type_id
  ) AS branch_names,
  (
    SELECT GROUP_CONCAT(tr.role_id ORDER BY tr.role_id SEPARATOR ',')
    FROM tblTransactionTypeRole tr
    WHERE tr.transaction_type_id = t.transaction_type_id
  ) AS role_ids,
  (
    SELECT GROUP_CONCAT(r.roleName ORDER BY r.roleName SEPARATOR ', ')
    FROM tblTransactionTypeRole tr
    INNER JOIN tblRole r ON r.roleID = tr.role_id
    WHERE tr.transaction_type_id = t.transaction_type_id
  ) AS role_names,
  (
    SELECT GROUP_CONCAT(tu.user_id ORDER BY tu.user_id SEPARATOR ',')
    FROM tblTransactionTypeUser tu
    WHERE tu.transaction_type_id = t.transaction_type_id
  ) AS user_ids,
  (
    SELECT GROUP_CONCAT(${staffNameExpr('u')} ORDER BY ${staffNameExpr('u')} SEPARATOR ', ')
    FROM tblTransactionTypeUser tu
    INNER JOIN tblUser u ON u.UserId = tu.user_id
    WHERE tu.transaction_type_id = t.transaction_type_id
  ) AS user_names
`;

const detailJoins = `
  FROM tblTransactionType t
  LEFT JOIN tblStandardNarration sn ON sn.narration_id = t.default_narration_id
  LEFT JOIN tblAccount da ON da.account_id = t.default_debit_account_id
  LEFT JOIN tblAccount ca ON ca.account_id = t.default_credit_account_id
`;

/*
 * This function is used to define the upsertMappings type.
*/
const upsertMappings = async (
  connection: PoolConnection,
  transactionTypeId: number,
  branchScope: string,
  branchIds: number[],
  roleIds: number[],
  userIds: number[]
) => {
  await connection.query(`DELETE FROM tblTransactionTypeBranch WHERE transaction_type_id = ?`, [
    transactionTypeId,
  ]);
  if (branchScope === 'Selected Branches') {
    for (const branchId of branchIds) {
      await connection.query(
        `INSERT INTO tblTransactionTypeBranch (transaction_type_id, branch_id) VALUES (?, ?)`,
        [transactionTypeId, branchId]
      );
    }
  }

  await connection.query(`DELETE FROM tblTransactionTypeRole WHERE transaction_type_id = ?`, [
    transactionTypeId,
  ]);
  for (const roleId of roleIds) {
    await connection.query(
      `INSERT INTO tblTransactionTypeRole (transaction_type_id, role_id) VALUES (?, ?)`,
      [transactionTypeId, roleId]
    );
  }

  await connection.query(`DELETE FROM tblTransactionTypeUser WHERE transaction_type_id = ?`, [
    transactionTypeId,
  ]);
  for (const userId of userIds) {
    await connection.query(
      `INSERT INTO tblTransactionTypeUser (transaction_type_id, user_id) VALUES (?, ?)`,
      [transactionTypeId, userId]
    );
  }
};

/*
 * This function is used to define the validatePayload type.
*/
const validatePayload = (body: Record<string, unknown>, existing?: RowDataPacket) => {
  const transactionTypeName = emptyToNull(body.transactionTypeName);
  const shortName = emptyToNull(body.shortName) ?? emptyToNull(existing?.short_name);
  const transactionCategory =
    emptyToNull(body.transactionCategory) ?? existing?.transaction_category ?? 'Other';
  const transactionNature =
    emptyToNull(body.transactionNature) ?? existing?.transaction_nature ?? 'Both';
  const voucherType = emptyToNull(body.voucherType) ?? existing?.voucher_type;
  const status = emptyToNull(body.status) ?? existing?.status ?? 'Active';
  const branchScope = emptyToNull(body.branchScope) ?? existing?.branch_scope ?? 'All Branches';
  const requireApproval = boolToTiny(
    body.requireApproval,
    existing ? Boolean(existing.require_approval) : false
  );
  const branchIds = toIdArray(body.branchIds);
  const roleIds = toIdArray(body.roleIds);
  const userIds = toIdArray(body.userIds);

  if (!transactionTypeName) {
    throw AppError.validation('Transaction type name is required.');
  }
  if (!shortName) {
    throw AppError.validation('Short name is required.');
  }
  if (
    !TRANSACTION_CATEGORIES.includes(transactionCategory as (typeof TRANSACTION_CATEGORIES)[number])
  ) {
    throw AppError.validation('Valid transaction category is required.');
  }
  if (!TRANSACTION_NATURES.includes(transactionNature as (typeof TRANSACTION_NATURES)[number])) {
    throw AppError.validation('Valid transaction nature is required.');
  }
  if (!voucherType || !VOUCHER_TYPES.includes(voucherType as (typeof VOUCHER_TYPES)[number])) {
    throw AppError.validation('Valid voucher type is required.');
  }
  if (branchScope !== 'All Branches' && branchScope !== 'Selected Branches') {
    throw AppError.validation('Invalid branch applicability.');
  }
  if (branchScope === 'Selected Branches' && branchIds.length === 0) {
    throw AppError.validation('Select at least one branch when branch applicability is Selected Branches.');
  }
  if (requireApproval) {
    const approvalLevel = emptyToNull(body.approvalLevel) ?? existing?.approval_level;
    if (
      !approvalLevel ||
      !APPROVAL_LEVELS.includes(approvalLevel as (typeof APPROVAL_LEVELS)[number])
    ) {
      throw AppError.validation('Approval level is required when approval is enabled.');
    }
  }

  return {
    transactionTypeName,
    shortName: String(shortName),
    transactionCategory: String(transactionCategory),
    transactionNature: String(transactionNature),
    voucherType: String(voucherType),
    status: String(status),
    branchScope: String(branchScope),
    requireApproval,
    branchIds,
    roleIds,
    userIds,
    seriesType: emptyToNull(body.seriesType) ?? emptyToNull(existing?.series_type),
    vatType: emptyToNull(body.vatType) ?? emptyToNull(existing?.vat_type),
    voucherSeries: emptyToNull(body.voucherSeries) ?? emptyToNull(existing?.voucher_series),
  };
};

router.use(requireAuthentication);

router.get(
  '/lookups/meta',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, {
      transactionCategories: TRANSACTION_CATEGORIES,
      transactionNatures: TRANSACTION_NATURES,
      voucherTypes: VOUCHER_TYPES,
      approvalLevels: APPROVAL_LEVELS,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const transactionCategory =
      typeof request.query.transactionCategory === 'string'
        ? request.query.transactionCategory.trim()
        : '';
    const transactionNature =
      typeof request.query.transactionNature === 'string'
        ? request.query.transactionNature.trim()
        : '';
    const voucherType =
      typeof request.query.voucherType === 'string' ? request.query.voucherType.trim() : '';
    const requireApproval =
      typeof request.query.requireApproval === 'string'
        ? request.query.requireApproval.trim()
        : '';
    const branchId = intOrNull(request.query.branchId);
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(t.transaction_type_code LIKE ? OR t.transaction_type_name LIKE ? OR t.short_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (transactionCategory) {
      filters.push('t.transaction_category = ?');
      params.push(transactionCategory);
    }
    if (transactionNature) {
      filters.push('t.transaction_nature = ?');
      params.push(transactionNature);
    }
    if (voucherType) {
      filters.push('t.voucher_type = ?');
      params.push(voucherType);
    }
    if (requireApproval === 'Yes' || requireApproval === '1' || requireApproval === 'true') {
      filters.push('t.require_approval = 1');
    } else if (
      requireApproval === 'No' ||
      requireApproval === '0' ||
      requireApproval === 'false'
    ) {
      filters.push('t.require_approval = 0');
    }
    if (branchId) {
      filters.push(
        `(t.branch_scope = 'All Branches' OR EXISTS (
           SELECT 1 FROM tblTransactionTypeBranch tb
           WHERE tb.transaction_type_id = t.transaction_type_id AND tb.branch_id = ?
         ))`
      );
      params.push(branchId);
    }
    if (status) {
      filters.push('t.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${detailJoins} WHERE ${where}`,
      params
    );
    const [summaryRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COUNT(*) AS total_types,
         SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) AS active_types,
         SUM(CASE WHEN status = 'Inactive' THEN 1 ELSE 0 END) AS inactive_types,
         SUM(CASE WHEN require_approval = 1 AND status = 'Active' THEN 1 ELSE 0 END) AS approval_required
       FROM tblTransactionType`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE ${where}
       ORDER BY COALESCE(t.display_order, 9999) ASC, t.transaction_type_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      summary: {
        totalTransactionTypes: Number(summaryRows[0]?.total_types ?? 0),
        activeTypes: Number(summaryRows[0]?.active_types ?? 0),
        inactiveTypes: Number(summaryRows[0]?.inactive_types ?? 0),
        approvalRequired: Number(summaryRows[0]?.approval_required ?? 0),
      },
      transactionCategories: TRANSACTION_CATEGORIES,
      transactionNatures: TRANSACTION_NATURES,
      voucherTypes: VOUCHER_TYPES,
      approvalLevels: APPROVAL_LEVELS,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No transaction types found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:transactionTypeId',
  asyncHandler(async (request, response) => {
    const transactionTypeId = Number(request.params.transactionTypeId);
    if (!Number.isInteger(transactionTypeId) || transactionTypeId < 1) {
      throw AppError.invalid('Invalid transactionTypeId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE t.transaction_type_id = ?
       LIMIT 1`,
      [transactionTypeId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Transaction type not found.');
    }

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblTransactionTypeStatusHistory
       WHERE transaction_type_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [transactionTypeId]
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

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let transactionTypeCode = emptyToNull(body.transactionTypeCode);
      if (!transactionTypeCode) {
        transactionTypeCode = await generateTransactionTypeCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT transaction_type_id FROM tblTransactionType
         WHERE transaction_type_code = ? LIMIT 1`,
        [transactionTypeCode]
      );
      if (dup[0]) {
        throw AppError.exists('Transaction type code already exists.');
      }

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblTransactionType (
           transaction_type_code, transaction_type_name, short_name, series_type, vat_type,
           voucher_series, transaction_category, transaction_nature, description, voucher_type,
           default_voucher_prefix,
           auto_voucher_number, allow_manual_voucher_number, require_narration,
           default_narration_id, require_reference_number, require_attachment,
           default_debit_account_id, default_credit_account_id, allow_account_override,
           require_cost_category, require_cost_center, require_branch, require_agent,
           require_member, require_chit_group, allow_backdated_transaction,
           maximum_backdate_days, require_approval, approval_level,
           minimum_transaction_amount, maximum_transaction_amount, allow_partial_payment,
           allow_multiple_accounts, allow_multiple_branches, allow_reversal,
           require_supporting_document, branch_scope, display_order, effective_from,
           effective_to, is_system_type, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          transactionTypeCode,
          validated.transactionTypeName,
          validated.shortName,
          validated.seriesType,
          validated.vatType,
          validated.voucherSeries,
          validated.transactionCategory,
          validated.transactionNature,
          emptyToNull(body.description),
          validated.voucherType,
          emptyToNull(body.defaultVoucherPrefix),
          boolToTiny(body.autoVoucherNumber, true),
          boolToTiny(body.allowManualVoucherNumber, false),
          boolToTiny(body.requireNarration, true),
          intOrNull(body.defaultNarrationId),
          boolToTiny(body.requireReferenceNumber, false),
          boolToTiny(body.requireAttachment, false),
          intOrNull(body.defaultDebitAccountId),
          intOrNull(body.defaultCreditAccountId),
          boolToTiny(body.allowAccountOverride, true),
          boolToTiny(body.requireCostCategory, false),
          boolToTiny(body.requireCostCenter, false),
          boolToTiny(body.requireBranch, true),
          boolToTiny(body.requireAgent, false),
          boolToTiny(body.requireMember, false),
          boolToTiny(body.requireChitGroup, false),
          boolToTiny(body.allowBackdatedTransaction, false),
          intOrNull(body.maximumBackdateDays),
          validated.requireApproval,
          emptyToNull(body.approvalLevel),
          numOrNull(body.minimumTransactionAmount),
          numOrNull(body.maximumTransactionAmount),
          boolToTiny(body.allowPartialPayment, false),
          boolToTiny(body.allowMultipleAccounts, false),
          boolToTiny(body.allowMultipleBranches, false),
          boolToTiny(body.allowReversal, true),
          boolToTiny(body.requireSupportingDocument, false),
          validated.branchScope,
          intOrNull(body.displayOrder),
          emptyToNull(body.effectiveFrom),
          emptyToNull(body.effectiveTo),
          boolToTiny(body.isSystemType, false),
          validated.status,
          request.user?.userId ?? null,
        ]
      );

      const transactionTypeId = Number(result.insertId);
      await upsertMappings(
        connection,
        transactionTypeId,
        validated.branchScope,
        validated.branchIds,
        validated.roleIds,
        validated.userIds
      );
      await writeStatusHistory(
        connection,
        transactionTypeId,
        null,
        validated.status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(
        response,
        { transactionTypeId, transactionTypeCode },
        'Transaction type created'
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
  '/:transactionTypeId',
  asyncHandler(async (request, response) => {
    const transactionTypeId = Number(request.params.transactionTypeId);
    if (!Number.isInteger(transactionTypeId) || transactionTypeId < 1) {
      throw AppError.invalid('Invalid transactionTypeId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblTransactionType WHERE transaction_type_id = ? LIMIT 1`,
      [transactionTypeId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Transaction type not found.');
    }
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;
    const validated = validatePayload(body, existing);

    const transactionTypeCode =
      emptyToNull(body.transactionTypeCode) ?? existing.transaction_type_code;
    if (transactionTypeCode !== existing.transaction_type_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT transaction_type_id FROM tblTransactionType
         WHERE transaction_type_code = ? AND transaction_type_id <> ? LIMIT 1`,
        [transactionTypeCode, transactionTypeId]
      );
      if (dup[0]) {
        throw AppError.exists('Transaction type code already exists.');
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblTransactionType
         SET transaction_type_code = ?,
             transaction_type_name = ?,
             short_name = ?,
             series_type = ?,
             vat_type = ?,
             voucher_series = ?,
             transaction_category = ?,
             transaction_nature = ?,
             description = ?,
             voucher_type = ?,
             default_voucher_prefix = ?,
             auto_voucher_number = ?,
             allow_manual_voucher_number = ?,
             require_narration = ?,
             default_narration_id = ?,
             require_reference_number = ?,
             require_attachment = ?,
             default_debit_account_id = ?,
             default_credit_account_id = ?,
             allow_account_override = ?,
             require_cost_category = ?,
             require_cost_center = ?,
             require_branch = ?,
             require_agent = ?,
             require_member = ?,
             require_chit_group = ?,
             allow_backdated_transaction = ?,
             maximum_backdate_days = ?,
             require_approval = ?,
             approval_level = ?,
             minimum_transaction_amount = ?,
             maximum_transaction_amount = ?,
             allow_partial_payment = ?,
             allow_multiple_accounts = ?,
             allow_multiple_branches = ?,
             allow_reversal = ?,
             require_supporting_document = ?,
             branch_scope = ?,
             display_order = ?,
             effective_from = ?,
             effective_to = ?,
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE transaction_type_id = ?`,
        [
          transactionTypeCode,
          validated.transactionTypeName,
          validated.shortName,
          validated.seriesType,
          validated.vatType,
          validated.voucherSeries,
          validated.transactionCategory,
          validated.transactionNature,
          emptyToNull(body.description),
          validated.voucherType,
          emptyToNull(body.defaultVoucherPrefix),
          boolToTiny(body.autoVoucherNumber, true),
          boolToTiny(body.allowManualVoucherNumber, false),
          boolToTiny(body.requireNarration, true),
          intOrNull(body.defaultNarrationId),
          boolToTiny(body.requireReferenceNumber, false),
          boolToTiny(body.requireAttachment, false),
          intOrNull(body.defaultDebitAccountId),
          intOrNull(body.defaultCreditAccountId),
          boolToTiny(body.allowAccountOverride, true),
          boolToTiny(body.requireCostCategory, false),
          boolToTiny(body.requireCostCenter, false),
          boolToTiny(body.requireBranch, true),
          boolToTiny(body.requireAgent, false),
          boolToTiny(body.requireMember, false),
          boolToTiny(body.requireChitGroup, false),
          boolToTiny(body.allowBackdatedTransaction, false),
          intOrNull(body.maximumBackdateDays),
          validated.requireApproval,
          emptyToNull(body.approvalLevel),
          numOrNull(body.minimumTransactionAmount),
          numOrNull(body.maximumTransactionAmount),
          boolToTiny(body.allowPartialPayment, false),
          boolToTiny(body.allowMultipleAccounts, false),
          boolToTiny(body.allowMultipleBranches, false),
          boolToTiny(body.allowReversal, true),
          boolToTiny(body.requireSupportingDocument, false),
          validated.branchScope,
          intOrNull(body.displayOrder),
          emptyToNull(body.effectiveFrom),
          emptyToNull(body.effectiveTo),
          validated.status,
          transactionTypeId,
        ]
      );

      await upsertMappings(
        connection,
        transactionTypeId,
        validated.branchScope,
        validated.branchIds,
        validated.roleIds,
        validated.userIds
      );
      await writeStatusHistory(
        connection,
        transactionTypeId,
        existing.status,
        validated.status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { transactionTypeId }, 'Transaction type updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:transactionTypeId/status',
  asyncHandler(async (request, response) => {
    const transactionTypeId = Number(request.params.transactionTypeId);
    if (!Number.isInteger(transactionTypeId) || transactionTypeId < 1) {
      throw AppError.invalid('Invalid transactionTypeId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT transaction_type_id, status, is_system_type FROM tblTransactionType
       WHERE transaction_type_id = ? LIMIT 1`,
      [transactionTypeId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Transaction type not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    if (nextStatus === 'Inactive' && Boolean(rows[0].is_system_type)) {
      throw AppError.validation('System transaction types cannot be deactivated.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblTransactionType SET status = ?, updated_at = CURRENT_TIMESTAMP
         WHERE transaction_type_id = ?`,
        [nextStatus, transactionTypeId]
      );
      await writeStatusHistory(
        connection,
        transactionTypeId,
        rows[0].status,
        nextStatus,
        request.user?.userId ?? null,
        nextStatus === 'Inactive' ? 'Transaction type deactivated' : 'Transaction type activated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { transactionTypeId, status: nextStatus },
        nextStatus === 'Inactive' ? 'Transaction type deactivated' : 'Transaction type activated'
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
  '/:transactionTypeId',
  asyncHandler(async (request, response) => {
    const transactionTypeId = Number(request.params.transactionTypeId);
    if (!Number.isInteger(transactionTypeId) || transactionTypeId < 1) {
      throw AppError.invalid('Invalid transactionTypeId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT transaction_type_id, is_system_type FROM tblTransactionType
       WHERE transaction_type_id = ? LIMIT 1`,
      [transactionTypeId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Transaction type not found.');
    }
    if (Boolean(rows[0].is_system_type)) {
      throw AppError.validation('System transaction types cannot be deleted.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`DELETE FROM tblTransactionTypeBranch WHERE transaction_type_id = ?`, [
        transactionTypeId,
      ]);
      await connection.query(`DELETE FROM tblTransactionTypeRole WHERE transaction_type_id = ?`, [
        transactionTypeId,
      ]);
      await connection.query(`DELETE FROM tblTransactionTypeUser WHERE transaction_type_id = ?`, [
        transactionTypeId,
      ]);
      await connection.query(
        `DELETE FROM tblTransactionTypeStatusHistory WHERE transaction_type_id = ?`,
        [transactionTypeId]
      );
      await connection.query(`DELETE FROM tblTransactionType WHERE transaction_type_id = ?`, [
        transactionTypeId,
      ]);
      await connection.commit();
      sendSuccess(response, { transactionTypeId }, 'Transaction type deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
