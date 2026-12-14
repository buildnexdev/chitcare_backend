/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the account group routes for the account groups.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const PRIMARY_GROUPS = ['Assets', 'Liabilities', 'Capital', 'Income', 'Expenses'] as const;
const GROUP_NATURES = ['Asset', 'Liability', 'Income', 'Expense'] as const;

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
 * This function is used to define the resolveNormalBalance type.
*/
const resolveNormalBalance = (nature: string) =>
  nature === 'Asset' || nature === 'Expense' ? 'Debit' : 'Credit';

/*
 * This function is used to define the generateGroupCode type.
*/
const generateGroupCode = async () => {
  const year = new Date().getFullYear();
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblAccountGroup WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `AG-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  groupId: Number(row.group_id),
  groupCode: row.group_code,
  groupName: row.group_name,
  shortName: row.short_name ?? null,
  parentGroupId: row.parent_group_id ? Number(row.parent_group_id) : null,
  parentGroupName: row.parent_group_name ?? null,
  primaryGroup: row.primary_group,
  groupNature: row.group_nature,
  description: row.description ?? null,
  status: row.status,
  accountType: row.account_type,
  normalBalance: row.normal_balance,
  balanceSheetGroupId: row.balance_sheet_group_id ? Number(row.balance_sheet_group_id) : null,
  balanceSheetGroupName: row.balance_sheet_group_name ?? null,
  profitLossGroupId: row.profit_loss_group_id ? Number(row.profit_loss_group_id) : null,
  profitLossGroupName: row.profit_loss_group_name ?? null,
  allowLedgerCreation: Boolean(row.allow_ledger_creation),
  allowSubGroupCreation: Boolean(row.allow_sub_group_creation),
  branchApplicable: Boolean(row.branch_applicable),
  isSystemGroup: Boolean(row.is_system_group),
  branchId: row.branch_id ? Number(row.branch_id) : null,
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  displayOrder: row.display_order === null || row.display_order === undefined ? null : Number(row.display_order),
  openingBalanceAllowed: Boolean(row.opening_balance_allowed),
  budgetApplicable: Boolean(row.budget_applicable),
  costCenterRequired: Boolean(row.cost_center_required),
  narrationRequired: Boolean(row.narration_required),
  remarks: row.remarks ?? null,
  ledgerCount: Number(row.ledger_count ?? 0),
  subGroupCount: Number(row.sub_group_count ?? 0),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const primaryGroup =
      typeof request.query.primaryGroup === 'string' ? request.query.primaryGroup.trim() : '';
    const groupNature =
      typeof request.query.groupNature === 'string' ? request.query.groupNature.trim() : '';
    const parentGroupId = intOrNull(request.query.parentGroupId);
    const branchId = intOrNull(request.query.branchId);
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const higher =
      typeof request.query.higher === 'string'
        ? request.query.higher.trim()
        : typeof request.query.parentGroupName === 'string'
          ? request.query.parentGroupName.trim()
          : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(g.group_code LIKE ? OR g.group_name LIKE ? OR g.short_name LIKE ? OR g.account_type LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (higher) {
      filters.push(`EXISTS (
        SELECT 1 FROM tblAccountGroup hp
        WHERE hp.group_id = g.parent_group_id AND hp.group_name LIKE ?
      )`);
      params.push(`%${higher}%`);
    }
    if (primaryGroup) {
      filters.push('g.primary_group = ?');
      params.push(primaryGroup);
    }
    if (groupNature) {
      filters.push('g.group_nature = ?');
      params.push(groupNature);
    }
    if (parentGroupId) {
      filters.push('g.parent_group_id = ?');
      params.push(parentGroupId);
    }
    if (branchId) {
      filters.push('g.branch_id = ?');
      params.push(branchId);
    }
    if (status) {
      filters.push('g.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccountGroup g WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.*,
         p.group_name AS parent_group_name,
         bs.group_name AS balance_sheet_group_name,
         pl.group_name AS profit_loss_group_name,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         (
           SELECT COUNT(*) FROM tblAccount a WHERE a.account_group_id = g.group_id
         ) AS ledger_count,
         (
           SELECT COUNT(*) FROM tblAccountGroup c WHERE c.parent_group_id = g.group_id
         ) AS sub_group_count
       FROM tblAccountGroup g
       LEFT JOIN tblAccountGroup p ON p.group_id = g.parent_group_id
       LEFT JOIN tblAccountGroup bs ON bs.group_id = g.balance_sheet_group_id
       LEFT JOIN tblAccountGroup pl ON pl.group_id = g.profit_loss_group_id
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       WHERE ${where}
       ORDER BY COALESCE(g.display_order, 9999) ASC, g.group_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      primaryGroups: PRIMARY_GROUPS,
      groupNatures: GROUP_NATURES,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No account groups found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.*,
         p.group_name AS parent_group_name,
         bs.group_name AS balance_sheet_group_name,
         pl.group_name AS profit_loss_group_name,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         (
           SELECT COUNT(*) FROM tblAccount a WHERE a.account_group_id = g.group_id
         ) AS ledger_count,
         (
           SELECT COUNT(*) FROM tblAccountGroup c WHERE c.parent_group_id = g.group_id
         ) AS sub_group_count
       FROM tblAccountGroup g
       LEFT JOIN tblAccountGroup p ON p.group_id = g.parent_group_id
       LEFT JOIN tblAccountGroup bs ON bs.group_id = g.balance_sheet_group_id
       LEFT JOIN tblAccountGroup pl ON pl.group_id = g.profit_loss_group_id
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       WHERE g.group_id = ?
       LIMIT 1`,
      [groupId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Account group not found.');
    }

    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body as Record<string, unknown>;
    const groupName = emptyToNull(body.groupName);
    const status = emptyToNull(body.status) ?? 'Active';
    const parentGroupId = intOrNull(body.parentGroupId);

    if (!groupName) {
      throw AppError.validation('Account group name is required.');
    }
    if (!parentGroupId) {
      throw AppError.validation('Group under is required.');
    }

    const [parentRows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, allow_sub_group_creation, primary_group, group_nature, account_type
       FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [parentGroupId]
    );
    if (!parentRows[0]) {
      throw AppError.validation('Parent group not found.');
    }
    if (!parentRows[0].allow_sub_group_creation) {
      throw AppError.validation('Selected parent group does not allow sub group creation.');
    }

    const inheritedPrimary =
      emptyToNull(body.primaryGroup) ?? String(parentRows[0].primary_group ?? 'Assets');
    const inheritedNature =
      emptyToNull(body.groupNature) ?? String(parentRows[0].group_nature ?? 'Asset');
    const inheritedAccountType =
      emptyToNull(body.accountType) ?? String(parentRows[0].account_type ?? 'General');

    if (!PRIMARY_GROUPS.includes(inheritedPrimary as (typeof PRIMARY_GROUPS)[number])) {
      throw AppError.validation('Invalid primary group.');
    }
    if (!GROUP_NATURES.includes(inheritedNature as (typeof GROUP_NATURES)[number])) {
      throw AppError.validation('Invalid group nature.');
    }

    const [nameDup] = await pool.query<RowDataPacket[]>(
      `SELECT group_id FROM tblAccountGroup WHERE LOWER(group_name) = LOWER(?) LIMIT 1`,
      [groupName]
    );
    if (nameDup[0]) {
      throw AppError.exists('Account Group Name already exists.');
    }

    let groupCode = emptyToNull(body.groupCode);
    if (!groupCode) {
      groupCode = await generateGroupCode();
    }

    const [dup] = await pool.query<RowDataPacket[]>(
      `SELECT group_id FROM tblAccountGroup WHERE group_code = ? LIMIT 1`,
      [groupCode]
    );
    if (dup[0]) {
      throw AppError.exists('Group code already exists.');
    }

    const normalBalance =
      emptyToNull(body.normalBalance) ?? resolveNormalBalance(inheritedNature);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblAccountGroup (
         group_code, group_name, short_name, parent_group_id, primary_group, group_nature,
         description, status, account_type, normal_balance, balance_sheet_group_id,
         profit_loss_group_id, allow_ledger_creation, allow_sub_group_creation, branch_applicable,
         is_system_group, branch_id, display_order, opening_balance_allowed, budget_applicable,
         cost_center_required, narration_required, remarks, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        groupCode,
        groupName,
        emptyToNull(body.shortName),
        parentGroupId,
        inheritedPrimary,
        inheritedNature,
        emptyToNull(body.description),
        status,
        inheritedAccountType,
        normalBalance,
        intOrNull(body.balanceSheetGroupId),
        intOrNull(body.profitLossGroupId),
        boolToTiny(body.allowLedgerCreation, true),
        boolToTiny(body.allowSubGroupCreation, true),
        boolToTiny(body.branchApplicable, true),
        boolToTiny(body.isSystemGroup, false),
        intOrNull(body.branchId),
        intOrNull(body.displayOrder),
        boolToTiny(body.openingBalanceAllowed, true),
        boolToTiny(body.budgetApplicable, false),
        boolToTiny(body.costCenterRequired, false),
        boolToTiny(body.narrationRequired, false),
        emptyToNull(body.remarks),
        request.user?.userId ?? null,
      ]
    );

    sendSuccess(
      response,
      { groupId: Number(result.insertId), groupCode },
      'Account group created'
    );
  })
);

router.put(
  '/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Account group not found.');
    }

    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;
    const groupName = emptyToNull(body.groupName);
    const primaryGroup = emptyToNull(body.primaryGroup) ?? existing.primary_group;
    const groupNature = emptyToNull(body.groupNature) ?? existing.group_nature;
    const accountType = emptyToNull(body.accountType) ?? existing.account_type;

    if (!groupName) {
      throw AppError.validation('Group name is required.');
    }

    const [nameDup] = await pool.query<RowDataPacket[]>(
      `SELECT group_id FROM tblAccountGroup
       WHERE LOWER(group_name) = LOWER(?) AND group_id <> ? LIMIT 1`,
      [groupName, groupId]
    );
    if (nameDup[0]) {
      throw AppError.exists('Account Group Name already exists.');
    }
    if (!PRIMARY_GROUPS.includes(primaryGroup as (typeof PRIMARY_GROUPS)[number])) {
      throw AppError.validation('Invalid primary group.');
    }
    if (!GROUP_NATURES.includes(groupNature as (typeof GROUP_NATURES)[number])) {
      throw AppError.validation('Invalid group nature.');
    }

    const parentGroupId = intOrNull(body.parentGroupId);
    if (parentGroupId === groupId) {
      throw AppError.validation('A group cannot be its own parent.');
    }
    if (parentGroupId) {
      const [parentRows] = await pool.query<RowDataPacket[]>(
        `SELECT group_id, allow_sub_group_creation FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
        [parentGroupId]
      );
      if (!parentRows[0]) {
        throw AppError.validation('Parent group not found.');
      }
      if (!parentRows[0].allow_sub_group_creation) {
        throw AppError.validation('Selected parent group does not allow sub group creation.');
      }
    }

    const groupCode = emptyToNull(body.groupCode) ?? existing.group_code;
    if (groupCode !== existing.group_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT group_id FROM tblAccountGroup WHERE group_code = ? AND group_id <> ? LIMIT 1`,
        [groupCode, groupId]
      );
      if (dup[0]) {
        throw AppError.exists('Group code already exists.');
      }
    }

    // System groups: keep system flag and core nature unless admin overrides via payload isSystemGroup=false explicitly not allowed here
    const isSystemGroup = Boolean(existing.is_system_group)
      ? 1
      : boolToTiny(body.isSystemGroup, false);

    const nextParentGroupId =
      body.parentGroupId === undefined ? existing.parent_group_id : parentGroupId;
    const nextDisplayOrder =
      body.displayOrder === undefined
        ? existing.display_order
        : intOrNull(body.displayOrder);

    await pool.query(
      `UPDATE tblAccountGroup
       SET group_code = ?,
           group_name = ?,
           short_name = ?,
           parent_group_id = ?,
           primary_group = ?,
           group_nature = ?,
           description = ?,
           status = ?,
           account_type = ?,
           normal_balance = ?,
           balance_sheet_group_id = ?,
           profit_loss_group_id = ?,
           allow_ledger_creation = ?,
           allow_sub_group_creation = ?,
           branch_applicable = ?,
           is_system_group = ?,
           branch_id = ?,
           display_order = ?,
           opening_balance_allowed = ?,
           budget_applicable = ?,
           cost_center_required = ?,
           narration_required = ?,
           remarks = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE group_id = ?`,
      [
        groupCode,
        groupName,
        body.shortName === undefined ? existing.short_name : emptyToNull(body.shortName),
        nextParentGroupId,
        primaryGroup,
        groupNature,
        body.description === undefined ? existing.description : emptyToNull(body.description),
        emptyToNull(body.status) ?? existing.status,
        accountType,
        emptyToNull(body.normalBalance) ??
          existing.normal_balance ??
          resolveNormalBalance(groupNature),
        body.balanceSheetGroupId === undefined
          ? existing.balance_sheet_group_id
          : intOrNull(body.balanceSheetGroupId),
        body.profitLossGroupId === undefined
          ? existing.profit_loss_group_id
          : intOrNull(body.profitLossGroupId),
        body.allowLedgerCreation === undefined
          ? boolToTiny(existing.allow_ledger_creation, true)
          : boolToTiny(body.allowLedgerCreation, true),
        body.allowSubGroupCreation === undefined
          ? boolToTiny(existing.allow_sub_group_creation, true)
          : boolToTiny(body.allowSubGroupCreation, true),
        body.branchApplicable === undefined
          ? boolToTiny(existing.branch_applicable, true)
          : boolToTiny(body.branchApplicable, true),
        isSystemGroup,
        body.branchId === undefined ? existing.branch_id : intOrNull(body.branchId),
        nextDisplayOrder,
        body.openingBalanceAllowed === undefined
          ? boolToTiny(existing.opening_balance_allowed, true)
          : boolToTiny(body.openingBalanceAllowed, true),
        body.budgetApplicable === undefined
          ? boolToTiny(existing.budget_applicable, false)
          : boolToTiny(body.budgetApplicable, false),
        body.costCenterRequired === undefined
          ? boolToTiny(existing.cost_center_required, false)
          : boolToTiny(body.costCenterRequired, false),
        body.narrationRequired === undefined
          ? boolToTiny(existing.narration_required, false)
          : boolToTiny(body.narrationRequired, false),
        body.remarks === undefined ? existing.remarks : emptyToNull(body.remarks),
        groupId,
      ]
    );

    sendSuccess(response, { groupId }, 'Account group updated');
  })
);

router.patch(
  '/:groupId/deactivate',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, is_system_group, status FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Account group not found.');
    }
    if (Boolean(rows[0].is_system_group)) {
      throw AppError.validation('System account groups cannot be deactivated.');
    }

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccountGroup WHERE parent_group_id = ? AND status = 'Active'`,
      [groupId]
    );
    if (Number(childRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Deactivate or reassign child groups before deactivating this group.');
    }

    const [ledgerRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccount WHERE account_group_id = ? AND status = 'Active'`,
      [groupId]
    );
    if (Number(ledgerRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Account group has linked ledgers and cannot be deactivated.');
    }

    await pool.query(
      `UPDATE tblAccountGroup SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP WHERE group_id = ?`,
      [groupId]
    );

    sendSuccess(response, { groupId, status: 'Inactive' }, 'Account group deactivated');
  })
);

router.patch(
  '/:groupId/activate',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, status FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Account group not found.');
    }

    await pool.query(
      `UPDATE tblAccountGroup SET status = 'Active', updated_at = CURRENT_TIMESTAMP WHERE group_id = ?`,
      [groupId]
    );

    sendSuccess(response, { groupId, status: 'Active' }, 'Account group activated');
  })
);

router.delete(
  '/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, is_system_group FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Account group not found.');
    }
    if (Boolean(rows[0].is_system_group)) {
      throw AppError.validation('System account groups cannot be deleted.');
    }

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccountGroup WHERE parent_group_id = ?`,
      [groupId]
    );
    if (Number(childRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Delete or reassign child groups before deleting this group.');
    }

    const [ledgerRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccount WHERE account_group_id = ?`,
      [groupId]
    );
    if (Number(ledgerRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Account group has linked ledgers and cannot be deleted.');
    }

    await pool.query(`DELETE FROM tblAccountGroup WHERE group_id = ?`, [groupId]);
    sendSuccess(response, { groupId }, 'Account group deleted');
  })
);

export default router;
