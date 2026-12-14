/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the standard narration routes for the standard narrations.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const NARRATION_TYPES = [
  'Receipt',
  'Payment',
  'Contra',
  'Journal',
  'Purchase',
  'Sales',
  'Chit Collection',
  'Chit Auction',
  'General',
] as const;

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

const PLACEHOLDER_CATALOG = [
  { key: '{member_name}', description: 'Member name' },
  { key: '{member_code}', description: 'Member code' },
  { key: '{agent_name}', description: 'Agent name' },
  { key: '{group_code}', description: 'Chit group code' },
  { key: '{ticket_number}', description: 'Ticket number' },
  { key: '{amount}', description: 'Transaction amount' },
  { key: '{date}', description: 'Transaction date' },
  { key: '{payment_mode}', description: 'Cash / UPI / Bank' },
  { key: '{reference_no}', description: 'Transaction reference' },
  { key: '{branch_name}', description: 'Branch name' },
  { key: '{account_name}', description: 'Ledger account name' },
] as const;

const VOUCHER_PLACEHOLDERS: Record<(typeof VOUCHER_TYPES)[number], string[]> = {
  'Receipt Voucher': [
    '{member_name}',
    '{member_code}',
    '{agent_name}',
    '{amount}',
    '{date}',
    '{payment_mode}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
  'Payment Voucher': [
    '{member_name}',
    '{member_code}',
    '{amount}',
    '{date}',
    '{payment_mode}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
  'Contra Voucher': [
    '{amount}',
    '{date}',
    '{payment_mode}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
  'Journal Voucher': ['{amount}', '{date}', '{reference_no}', '{branch_name}', '{account_name}'],
  'Debit Note': [
    '{member_name}',
    '{member_code}',
    '{amount}',
    '{date}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
  'Credit Note': [
    '{member_name}',
    '{member_code}',
    '{amount}',
    '{date}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
  'Collection Voucher': [
    '{member_name}',
    '{member_code}',
    '{agent_name}',
    '{group_code}',
    '{ticket_number}',
    '{amount}',
    '{date}',
    '{payment_mode}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
  'Auction Voucher': [
    '{member_name}',
    '{member_code}',
    '{group_code}',
    '{ticket_number}',
    '{amount}',
    '{date}',
    '{reference_no}',
    '{branch_name}',
    '{account_name}',
  ],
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
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the toStringArray type.
*/
const toStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item).trim())
    .filter((item) => item.length > 0);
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
 * This function is used to define the generateNarrationCode type.
*/
const generateNarrationCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblStandardNarration WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `NAR-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  narrationId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblStandardNarrationStatusHistory
       (narration_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [narrationId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the allowedPlaceholdersForVouchers type.
*/
const allowedPlaceholdersForVouchers = (voucherTypes: string[]) => {
  const keys = new Set<string>();
  for (const voucher of voucherTypes) {
    const list = VOUCHER_PLACEHOLDERS[voucher as (typeof VOUCHER_TYPES)[number]] ?? [];
    for (const key of list) keys.add(key);
  }
  return PLACEHOLDER_CATALOG.filter((item) => keys.has(item.key));
};

/*
 * This function is used to define the extractPlaceholders type.
*/
const extractPlaceholders = (template: string) => {
  const matches = template.match(/\{[a-z0-9_]+\}/gi) ?? [];
  return [...new Set(matches.map((item) => item.toLowerCase()))];
};

/*
 * This function is used to define the validateTemplatePlaceholders type.
*/
const validateTemplatePlaceholders = (template: string, voucherTypes: string[]) => {
  const allowed = new Set(
    allowedPlaceholdersForVouchers(voucherTypes).map((item) => item.key.toLowerCase())
  );
  const used = extractPlaceholders(template);
  const invalid = used.filter((key) => !allowed.has(key));
  if (invalid.length > 0) {
    throw AppError.validation(
      `Unsupported placeholders for selected voucher types: ${invalid.join(', ')}`
    );
  }
};

/*
 * This function is used to define the normalizeNarrationInput type.
*/
const normalizeNarrationInput = (body: Record<string, unknown>) => {
  const narrationTemplate =
    emptyToNull(body.narrationTemplate) ?? emptyToNull(body.narration) ?? null;
  const narrationTitle =
    emptyToNull(body.narrationTitle) ??
    (narrationTemplate ? narrationTemplate.slice(0, 80) : null);
  const narrationType = emptyToNull(body.narrationType) ?? 'General';
  const voucherTypes = toStringArray(body.voucherTypes);
  const effectiveVoucherTypes =
    voucherTypes.length > 0 ? voucherTypes : ['Journal Voucher'];
  const ledgerAccountId = intOrNull(body.ledgerAccountId);

  return {
    narrationTemplate,
    narrationTitle,
    narrationType,
    effectiveVoucherTypes,
    ledgerAccountId,
  };
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  narrationId: Number(row.narration_id),
  narrationCode: row.narration_code,
  narrationTitle: row.narration_title,
  narrationType: row.narration_type,
  narrationTemplate: row.narration_template,
  description: row.description ?? null,
  ledgerAccountId: row.ledger_account_id ? Number(row.ledger_account_id) : null,
  accountName: row.ledger_account_name ?? null,
  branchScope: row.branch_scope,
  isDefault: Boolean(row.is_default),
  allowManualEditing: Boolean(row.allow_manual_editing),
  displayOrder:
    row.display_order === null || row.display_order === undefined
      ? null
      : Number(row.display_order),
  effectiveFrom: row.effective_from ?? null,
  effectiveTo: row.effective_to ?? null,
  status: row.status,
  voucherTypes: row.voucher_types
    ? String(row.voucher_types)
        .split('|')
        .map((item) => item.trim())
        .filter(Boolean)
    : [],
  branchIds: row.branch_ids
    ? String(row.branch_ids)
        .split(',')
        .map((item) => Number(item))
        .filter((item) => Number.isInteger(item) && item > 0)
    : [],
  branchNames: row.branch_names ?? null,
  branchCount: Number(row.branch_count ?? 0),
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const detailSelect = `
  n.*,
  la.account_name AS ledger_account_name,
  (
    SELECT GROUP_CONCAT(vt.voucher_type ORDER BY vt.voucher_type SEPARATOR '|')
    FROM tblStandardNarrationVoucherType vt
    WHERE vt.narration_id = n.narration_id
  ) AS voucher_types,
  (
    SELECT COUNT(*) FROM tblStandardNarrationBranch nb WHERE nb.narration_id = n.narration_id
  ) AS branch_count,
  (
    SELECT GROUP_CONCAT(nb.branch_id ORDER BY nb.branch_id SEPARATOR ',')
    FROM tblStandardNarrationBranch nb
    WHERE nb.narration_id = n.narration_id
  ) AS branch_ids,
  (
    SELECT GROUP_CONCAT(b.branchName ORDER BY b.branchName SEPARATOR ', ')
    FROM tblStandardNarrationBranch nb
    INNER JOIN tblBranch b ON b.branchID = nb.branch_id
    WHERE nb.narration_id = n.narration_id
  ) AS branch_names
`;

/*
 * This function is used to define the upsertMappings type.
*/
const upsertMappings = async (
  connection: PoolConnection,
  narrationId: number,
  voucherTypes: string[],
  branchScope: string,
  branchIds: number[]
) => {
  await connection.query(`DELETE FROM tblStandardNarrationVoucherType WHERE narration_id = ?`, [
    narrationId,
  ]);
  for (const voucherType of voucherTypes) {
    await connection.query(
      `INSERT INTO tblStandardNarrationVoucherType (narration_id, voucher_type) VALUES (?, ?)`,
      [narrationId, voucherType]
    );
  }

  await connection.query(`DELETE FROM tblStandardNarrationBranch WHERE narration_id = ?`, [
    narrationId,
  ]);
  if (branchScope === 'Selected Branches') {
    for (const branchId of branchIds) {
      await connection.query(
        `INSERT INTO tblStandardNarrationBranch (narration_id, branch_id) VALUES (?, ?)`,
        [narrationId, branchId]
      );
    }
  }
};

/*
 * This function is used to define the clearConflictingDefaults type.
*/
const clearConflictingDefaults = async (
  connection: PoolConnection,
  narrationId: number,
  voucherTypes: string[],
  branchScope: string,
  branchIds: number[]
) => {
  if (voucherTypes.length === 0) return;

  const placeholders = voucherTypes.map(() => '?').join(', ');
  const [candidates] = await connection.query<RowDataPacket[]>(
    `SELECT DISTINCT n.narration_id, n.branch_scope
     FROM tblStandardNarration n
     INNER JOIN tblStandardNarrationVoucherType vt ON vt.narration_id = n.narration_id
     WHERE n.narration_id <> ?
       AND n.is_default = 1
       AND n.status = 'Active'
       AND vt.voucher_type IN (${placeholders})`,
    [narrationId, ...voucherTypes]
  );

  for (const candidate of candidates) {
    const otherId = Number(candidate.narration_id);
    const otherScope = String(candidate.branch_scope);
    let overlaps = false;

    if (branchScope === 'All Branches' || otherScope === 'All Branches') {
      overlaps = true;
    } else {
      const [otherBranches] = await connection.query<RowDataPacket[]>(
        `SELECT branch_id FROM tblStandardNarrationBranch WHERE narration_id = ?`,
        [otherId]
      );
      const otherIds = new Set(otherBranches.map((row) => Number(row.branch_id)));
      overlaps = branchIds.some((id) => otherIds.has(id));
    }

    if (overlaps) {
      await connection.query(
        `UPDATE tblStandardNarration SET is_default = 0, updated_at = CURRENT_TIMESTAMP
         WHERE narration_id = ?`,
        [otherId]
      );
    }
  }
};

router.use(requireAuthentication);

router.get(
  '/lookups/meta',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, {
      narrationTypes: NARRATION_TYPES,
      voucherTypes: VOUCHER_TYPES,
      placeholders: PLACEHOLDER_CATALOG,
      voucherPlaceholders: VOUCHER_PLACEHOLDERS,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const narrationType =
      typeof request.query.narrationType === 'string' ? request.query.narrationType.trim() : '';
    const voucherType =
      typeof request.query.voucherType === 'string' ? request.query.voucherType.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const isDefault =
      typeof request.query.isDefault === 'string' ? request.query.isDefault.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(n.narration_code LIKE ? OR n.narration_title LIKE ? OR n.narration_template LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (narrationType) {
      filters.push('n.narration_type = ?');
      params.push(narrationType);
    }
    if (voucherType) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblStandardNarrationVoucherType vt
           WHERE vt.narration_id = n.narration_id AND vt.voucher_type = ?
         )`
      );
      params.push(voucherType);
    }
    if (branchId) {
      filters.push(
        `(n.branch_scope = 'All Branches' OR EXISTS (
           SELECT 1 FROM tblStandardNarrationBranch nb
           WHERE nb.narration_id = n.narration_id AND nb.branch_id = ?
         ))`
      );
      params.push(branchId);
    }
    if (isDefault === 'Yes' || isDefault === '1' || isDefault === 'true') {
      filters.push('n.is_default = 1');
    } else if (isDefault === 'No' || isDefault === '0' || isDefault === 'false') {
      filters.push('n.is_default = 0');
    }
    if (status) {
      filters.push('n.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblStandardNarration n WHERE ${where}`,
      params
    );

    const [summaryRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COUNT(*) AS total_narrations,
         SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) AS active_narrations,
         SUM(CASE WHEN status = 'Inactive' THEN 1 ELSE 0 END) AS inactive_narrations,
         SUM(CASE WHEN is_default = 1 AND status = 'Active' THEN 1 ELSE 0 END) AS default_narrations
       FROM tblStandardNarration`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       FROM tblStandardNarration n
       LEFT JOIN tblAccount la ON la.account_id = n.ledger_account_id
       WHERE ${where}
       ORDER BY COALESCE(n.display_order, 9999) ASC, n.narration_title ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      summary: {
        totalNarrations: Number(summaryRows[0]?.total_narrations ?? 0),
        activeNarrations: Number(summaryRows[0]?.active_narrations ?? 0),
        inactiveNarrations: Number(summaryRows[0]?.inactive_narrations ?? 0),
        defaultNarrations: Number(summaryRows[0]?.default_narrations ?? 0),
      },
      narrationTypes: NARRATION_TYPES,
      voucherTypes: VOUCHER_TYPES,
      placeholders: PLACEHOLDER_CATALOG,
      voucherPlaceholders: VOUCHER_PLACEHOLDERS,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No standard narrations found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:narrationId',
  asyncHandler(async (request, response) => {
    const narrationId = Number(request.params.narrationId);
    if (!Number.isInteger(narrationId) || narrationId < 1) {
      throw AppError.invalid('Invalid narrationId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       FROM tblStandardNarration n
       LEFT JOIN tblAccount la ON la.account_id = n.ledger_account_id
       WHERE n.narration_id = ?
       LIMIT 1`,
      [narrationId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Standard narration not found.');
    }

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblStandardNarrationStatusHistory
       WHERE narration_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [narrationId]
    );

    const mapped = mapRow(rows[0]);
    sendSuccess(response, {
      ...mapped,
      allowedPlaceholders: allowedPlaceholdersForVouchers(mapped.voucherTypes),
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
    const normalized = normalizeNarrationInput(body);
    const narrationTitle = normalized.narrationTitle;
    const narrationType = normalized.narrationType;
    const narrationTemplate = normalized.narrationTemplate;
    const voucherTypes = normalized.effectiveVoucherTypes;
    const ledgerAccountId = normalized.ledgerAccountId;
    const status = emptyToNull(body.status) ?? 'Active';
    const branchScope = emptyToNull(body.branchScope) ?? 'All Branches';
    const branchIds = toIdArray(body.branchIds);
    const isDefault = boolToTiny(body.isDefault, false);

    if (!narrationTemplate) {
      throw AppError.validation('Narration text is required.');
    }
    if (!narrationTitle || !narrationType) {
      throw AppError.validation('Narration title and type are required.');
    }
    if (!NARRATION_TYPES.includes(narrationType as (typeof NARRATION_TYPES)[number])) {
      throw AppError.validation('Invalid narration type.');
    }
    if (voucherTypes.length === 0) {
      throw AppError.validation('Select at least one voucher type.');
    }
    for (const voucher of voucherTypes) {
      if (!VOUCHER_TYPES.includes(voucher as (typeof VOUCHER_TYPES)[number])) {
        throw AppError.validation(`Invalid voucher type: ${voucher}`);
      }
    }
    if (branchScope !== 'All Branches' && branchScope !== 'Selected Branches') {
      throw AppError.validation('Invalid branch scope.');
    }
    if (branchScope === 'Selected Branches' && branchIds.length === 0) {
      throw AppError.validation('Select at least one branch when branch scope is Selected Branches.');
    }

    if (extractPlaceholders(narrationTemplate).length > 0) {
      validateTemplatePlaceholders(narrationTemplate, voucherTypes);
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let narrationCode = emptyToNull(body.narrationCode);
      if (!narrationCode) {
        narrationCode = await generateNarrationCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT narration_id FROM tblStandardNarration WHERE narration_code = ? LIMIT 1`,
        [narrationCode]
      );
      if (dup[0]) {
        throw AppError.exists('Narration code already exists.');
      }

      const [dupText] = await connection.query<RowDataPacket[]>(
        `SELECT narration_id FROM tblStandardNarration
         WHERE TRIM(narration_template) = ? LIMIT 1`,
        [narrationTemplate]
      );
      if (dupText[0]) {
        throw AppError.exists('A standard narration with the same narration text already exists.');
      }

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblStandardNarration (
           narration_code, narration_title, narration_type, narration_template, description,
           ledger_account_id, branch_scope, is_default, allow_manual_editing, display_order,
           effective_from, effective_to, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          narrationCode,
          narrationTitle,
          narrationType,
          narrationTemplate,
          emptyToNull(body.description),
          ledgerAccountId,
          branchScope,
          isDefault,
          boolToTiny(body.allowManualEditing, true),
          intOrNull(body.displayOrder),
          emptyToNull(body.effectiveFrom),
          emptyToNull(body.effectiveTo),
          status,
          request.user?.userId ?? null,
        ]
      );

      const narrationId = Number(result.insertId);
      await upsertMappings(connection, narrationId, voucherTypes, branchScope, branchIds);

      if (isDefault && status === 'Active') {
        await clearConflictingDefaults(
          connection,
          narrationId,
          voucherTypes,
          branchScope,
          branchIds
        );
      }

      await writeStatusHistory(
        connection,
        narrationId,
        null,
        status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { narrationId, narrationCode }, 'Standard narration created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:narrationId',
  asyncHandler(async (request, response) => {
    const narrationId = Number(request.params.narrationId);
    if (!Number.isInteger(narrationId) || narrationId < 1) {
      throw AppError.invalid('Invalid narrationId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblStandardNarration WHERE narration_id = ? LIMIT 1`,
      [narrationId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Standard narration not found.');
    }
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;
    const normalized = normalizeNarrationInput(body);

    const narrationTitle =
      normalized.narrationTitle ?? emptyToNull(existing.narration_title);
    const narrationType = normalized.narrationType ?? existing.narration_type;
    const narrationTemplate =
      normalized.narrationTemplate ?? emptyToNull(existing.narration_template);
    const voucherTypes =
      normalized.effectiveVoucherTypes.length > 0
        ? normalized.effectiveVoucherTypes
        : toStringArray(body.voucherTypes);
    const ledgerAccountId =
      body.ledgerAccountId !== undefined
        ? normalized.ledgerAccountId
        : intOrNull(existing.ledger_account_id);
    const status = emptyToNull(body.status) ?? existing.status;
    const branchScope = emptyToNull(body.branchScope) ?? existing.branch_scope;
    const branchIds = toIdArray(body.branchIds);
    const isDefault = boolToTiny(body.isDefault, Boolean(existing.is_default));

    if (!narrationTitle || !narrationTemplate) {
      throw AppError.validation('Narration title and template are required.');
    }
    if (!NARRATION_TYPES.includes(narrationType as (typeof NARRATION_TYPES)[number])) {
      throw AppError.validation('Invalid narration type.');
    }
    if (voucherTypes.length === 0) {
      throw AppError.validation('Select at least one voucher type.');
    }
    for (const voucher of voucherTypes) {
      if (!VOUCHER_TYPES.includes(voucher as (typeof VOUCHER_TYPES)[number])) {
        throw AppError.validation(`Invalid voucher type: ${voucher}`);
      }
    }
    if (branchScope !== 'All Branches' && branchScope !== 'Selected Branches') {
      throw AppError.validation('Invalid branch scope.');
    }
    if (branchScope === 'Selected Branches' && branchIds.length === 0) {
      throw AppError.validation('Select at least one branch when branch scope is Selected Branches.');
    }

    if (extractPlaceholders(narrationTemplate).length > 0) {
      validateTemplatePlaceholders(narrationTemplate, voucherTypes);
    }

    const narrationCode = emptyToNull(body.narrationCode) ?? existing.narration_code;
    if (narrationCode !== existing.narration_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT narration_id FROM tblStandardNarration
         WHERE narration_code = ? AND narration_id <> ? LIMIT 1`,
        [narrationCode, narrationId]
      );
      if (dup[0]) {
        throw AppError.exists('Narration code already exists.');
      }
    }

    const [dupText] = await pool.query<RowDataPacket[]>(
      `SELECT narration_id FROM tblStandardNarration
       WHERE TRIM(narration_template) = ? AND narration_id <> ? LIMIT 1`,
      [narrationTemplate, narrationId]
    );
    if (dupText[0]) {
      throw AppError.exists('A standard narration with the same narration text already exists.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblStandardNarration
         SET narration_code = ?,
             narration_title = ?,
             narration_type = ?,
             narration_template = ?,
             description = ?,
             ledger_account_id = ?,
             branch_scope = ?,
             is_default = ?,
             allow_manual_editing = ?,
             display_order = ?,
             effective_from = ?,
             effective_to = ?,
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE narration_id = ?`,
        [
          narrationCode,
          narrationTitle,
          narrationType,
          narrationTemplate,
          emptyToNull(body.description),
          ledgerAccountId,
          branchScope,
          isDefault,
          boolToTiny(body.allowManualEditing, true),
          intOrNull(body.displayOrder),
          emptyToNull(body.effectiveFrom),
          emptyToNull(body.effectiveTo),
          status,
          narrationId,
        ]
      );

      const typesForMapping =
        voucherTypes.length > 0 ? voucherTypes : ['Journal Voucher'];
      await upsertMappings(connection, narrationId, typesForMapping, branchScope, branchIds);

      if (isDefault && status === 'Active') {
        await clearConflictingDefaults(
          connection,
          narrationId,
          voucherTypes,
          branchScope,
          branchIds
        );
      }

      await writeStatusHistory(
        connection,
        narrationId,
        existing.status,
        status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { narrationId }, 'Standard narration updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:narrationId/status',
  asyncHandler(async (request, response) => {
    const narrationId = Number(request.params.narrationId);
    if (!Number.isInteger(narrationId) || narrationId < 1) {
      throw AppError.invalid('Invalid narrationId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT narration_id, status, is_default FROM tblStandardNarration
       WHERE narration_id = ? LIMIT 1`,
      [narrationId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Standard narration not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblStandardNarration
         SET status = ?,
             is_default = CASE WHEN ? = 'Inactive' THEN 0 ELSE is_default END,
             updated_at = CURRENT_TIMESTAMP
         WHERE narration_id = ?`,
        [nextStatus, nextStatus, narrationId]
      );
      await writeStatusHistory(
        connection,
        narrationId,
        rows[0].status,
        nextStatus,
        request.user?.userId ?? null,
        nextStatus === 'Inactive' ? 'Narration deactivated' : 'Narration activated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { narrationId, status: nextStatus },
        nextStatus === 'Inactive' ? 'Standard narration deactivated' : 'Standard narration activated'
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
  '/:narrationId',
  asyncHandler(async (request, response) => {
    const narrationId = Number(request.params.narrationId);
    if (!Number.isInteger(narrationId) || narrationId < 1) {
      throw AppError.invalid('Invalid narrationId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT narration_id FROM tblStandardNarration WHERE narration_id = ? LIMIT 1`,
      [narrationId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Standard narration not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `DELETE FROM tblStandardNarrationVoucherType WHERE narration_id = ?`,
        [narrationId]
      );
      await connection.query(`DELETE FROM tblStandardNarrationBranch WHERE narration_id = ?`, [
        narrationId,
      ]);
      await connection.query(
        `DELETE FROM tblStandardNarrationStatusHistory WHERE narration_id = ?`,
        [narrationId]
      );
      await connection.query(`DELETE FROM tblStandardNarration WHERE narration_id = ?`, [
        narrationId,
      ]);
      await connection.commit();
      sendSuccess(response, { narrationId }, 'Standard narration deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
