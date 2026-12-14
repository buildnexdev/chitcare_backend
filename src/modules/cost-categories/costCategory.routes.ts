/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the cost category routes for the cost categories.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const CATEGORY_TYPES = ['Direct Cost', 'Indirect Cost'] as const;
const COST_NATURES = ['Fixed', 'Variable', 'Semi-Variable'] as const;
const BUDGET_PERIODS = ['Monthly', 'Quarterly', 'Yearly'] as const;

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
 * This function is used to define the generateCategoryCode type.
*/
const generateCategoryCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblCostCategory WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `CCAT-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  categoryId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblCostCategoryStatusHistory
       (category_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [categoryId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  categoryId: Number(row.category_id),
  categoryCode: row.category_code,
  categoryName: row.category_name,
  shortName: row.short_name ?? null,
  parentCategoryId: row.parent_category_id ? Number(row.parent_category_id) : null,
  parentCategoryName: row.parent_category_name ?? null,
  categoryType: row.category_type,
  costNature: row.cost_nature,
  description: row.description ?? null,
  status: row.status,
  expenseAccountGroupId: Number(row.expense_account_group_id),
  expenseAccountGroupName: row.expense_account_group_name ?? null,
  expenseLedgerAccountId: Number(row.expense_ledger_account_id),
  expenseLedgerAccountName: row.expense_ledger_account_name ?? null,
  expenseLedgerAccountCode: row.expense_ledger_account_code ?? null,
  defaultCostCenterId: row.default_cost_center_id ? Number(row.default_cost_center_id) : null,
  defaultCostCenterName: row.default_cost_center_name ?? null,
  defaultBranchId: row.default_branch_id ? Number(row.default_branch_id) : null,
  defaultBranchName: row.default_branch_name ?? null,
  gstApplicable: Boolean(row.gst_applicable),
  inputTaxCreditApplicable: Boolean(row.input_tax_credit_applicable),
  tdsApplicable: Boolean(row.tds_applicable),
  requireVoucherApproval: Boolean(row.require_voucher_approval),
  budgetApplicable: Boolean(row.budget_applicable),
  budgetPeriod: row.budget_period ?? null,
  defaultBudgetAmount:
    row.default_budget_amount === null || row.default_budget_amount === undefined
      ? null
      : Number(row.default_budget_amount),
  allowBudgetExceed: Boolean(row.allow_budget_exceed),
  budgetExceedLimitPercent:
    row.budget_exceed_limit_percent === null || row.budget_exceed_limit_percent === undefined
      ? null
      : Number(row.budget_exceed_limit_percent),
  approvalRequired: Boolean(row.approval_required),
  approvalLimit:
    row.approval_limit === null || row.approval_limit === undefined
      ? null
      : Number(row.approval_limit),
  requireSupportingDocument: Boolean(row.require_supporting_document),
  requireRemarks: Boolean(row.require_remarks),
  branchWiseBudget: Boolean(row.branch_wise_budget),
  allowCentralOfficeUsage: Boolean(row.allow_central_office_usage),
  isSystemCategory: Boolean(row.is_system_category),
  displayOrder:
    row.display_order === null || row.display_order === undefined
      ? null
      : Number(row.display_order),
  branchCount: Number(row.branch_count ?? 0),
  branchNames: row.branch_names ?? null,
});

/*
 * This function is used to define the fetchActiveBranchIds type.
*/
const fetchActiveBranchIds = async (connection: PoolConnection): Promise<number[]> => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT branchID AS branch_id FROM tblBranch WHERE COALESCE(isActive, 1) = 1`
  );
  return rows
    .map((row) => Number(row.branch_id))
    .filter((id) => Number.isInteger(id) && id > 0);
};

/*
 * This function is used to define the resolveLedgerAccount type.
*/
const resolveLedgerAccount = async (expenseLedgerAccountId: number) => {
  const [ledgerRows] = await pool.query<RowDataPacket[]>(
    `SELECT account_id, account_group_id, status FROM tblAccount WHERE account_id = ? LIMIT 1`,
    [expenseLedgerAccountId]
  );
  if (!ledgerRows[0]) {
    throw AppError.validation('Expense ledger account not found.');
  }
  return {
    expenseLedgerAccountId: Number(ledgerRows[0].account_id),
    expenseAccountGroupId: Number(ledgerRows[0].account_group_id),
  };
};

/*
 * This function is used to define the upsertMappings type.
*/
const upsertMappings = async (
  connection: PoolConnection,
  categoryId: number,
  body: Record<string, unknown>,
  mode: 'create' | 'update' = 'create'
) => {
  let branchIds = toIdArray(body.branchIds);
  if (branchIds.length === 0) {
    if (mode === 'update') {
      return;
    }
    branchIds = await fetchActiveBranchIds(connection);
    if (branchIds.length === 0) {
      throw AppError.validation('At least one applicable branch is required.');
    }
  }

  await connection.query(`DELETE FROM tblCostCategoryBranchMapping WHERE category_id = ?`, [
    categoryId,
  ]);
  for (const branchId of branchIds) {
    await connection.query(
      `INSERT INTO tblCostCategoryBranchMapping (category_id, branch_id) VALUES (?, ?)`,
      [categoryId, branchId]
    );
  }

  const departmentIds = toIdArray(body.departmentIds);
  await connection.query(`DELETE FROM tblCostCategoryDepartmentMapping WHERE category_id = ?`, [
    categoryId,
  ]);
  for (const departmentId of departmentIds) {
    await connection.query(
      `INSERT INTO tblCostCategoryDepartmentMapping (category_id, department_id) VALUES (?, ?)`,
      [categoryId, departmentId]
    );
  }

  const costCenterIds = toIdArray(body.costCenterIds);
  await connection.query(`DELETE FROM tblCostCategoryCostCenterMapping WHERE category_id = ?`, [
    categoryId,
  ]);
  for (const costCenterId of costCenterIds) {
    await connection.query(
      `INSERT INTO tblCostCategoryCostCenterMapping (category_id, cost_center_id) VALUES (?, ?)`,
      [categoryId, costCenterId]
    );
  }
};

router.use(requireAuthentication);

router.get(
  '/lookups/cost-centers',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id, cost_center_code, cost_center_name, status
       FROM tblCostCenter
       WHERE status = 'Active'
       ORDER BY cost_center_name ASC`
    );
    sendSuccess(
      response,
      rows.map((row) => ({
        costCenterId: Number(row.cost_center_id),
        costCenterCode: row.cost_center_code,
        costCenterName: row.cost_center_name,
        status: row.status,
      }))
    );
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const accountName =
      typeof request.query.accountName === 'string' ? request.query.accountName.trim() : '';
    const categoryType =
      typeof request.query.categoryType === 'string' ? request.query.categoryType.trim() : '';
    const costNature =
      typeof request.query.costNature === 'string' ? request.query.costNature.trim() : '';
    const parentCategoryId = intOrNull(request.query.parentCategoryId);
    const branchId = intOrNull(request.query.branchId);
    const costCenterId = intOrNull(request.query.costCenterId);
    const budgetApplicable =
      typeof request.query.budgetApplicable === 'string'
        ? request.query.budgetApplicable.trim()
        : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(c.category_code LIKE ? OR c.category_name LIKE ? OR c.short_name LIKE ? OR a.account_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (accountName) {
      filters.push('a.account_name LIKE ?');
      params.push(`%${accountName}%`);
    }
    if (categoryType) {
      filters.push('c.category_type = ?');
      params.push(categoryType);
    }
    if (costNature) {
      filters.push('c.cost_nature = ?');
      params.push(costNature);
    }
    if (parentCategoryId) {
      filters.push('c.parent_category_id = ?');
      params.push(parentCategoryId);
    }
    if (branchId) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblCostCategoryBranchMapping bm
           WHERE bm.category_id = c.category_id AND bm.branch_id = ?
         )`
      );
      params.push(branchId);
    }
    if (costCenterId) {
      filters.push(
        `(c.default_cost_center_id = ? OR EXISTS (
           SELECT 1 FROM tblCostCategoryCostCenterMapping cm
           WHERE cm.category_id = c.category_id AND cm.cost_center_id = ?
         ))`
      );
      params.push(costCenterId, costCenterId);
    }
    if (budgetApplicable === 'Yes' || budgetApplicable === '1' || budgetApplicable === 'true') {
      filters.push('c.budget_applicable = 1');
    } else if (
      budgetApplicable === 'No' ||
      budgetApplicable === '0' ||
      budgetApplicable === 'false'
    ) {
      filters.push('c.budget_applicable = 0');
    }
    if (status) {
      filters.push('c.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblCostCategory c
       LEFT JOIN tblAccount a ON a.account_id = c.expense_ledger_account_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         c.*,
         p.category_name AS parent_category_name,
         g.group_name AS expense_account_group_name,
         a.account_name AS expense_ledger_account_name,
         a.account_code AS expense_ledger_account_code,
         cc.cost_center_name AS default_cost_center_name,
         b.branchName AS default_branch_name,
         (
           SELECT COUNT(*) FROM tblCostCategoryBranchMapping bm WHERE bm.category_id = c.category_id
         ) AS branch_count,
         (
           SELECT GROUP_CONCAT(br.branchName ORDER BY br.branchName SEPARATOR ', ')
           FROM tblCostCategoryBranchMapping bm
           INNER JOIN tblBranch br ON br.branchID = bm.branch_id
           WHERE bm.category_id = c.category_id
         ) AS branch_names
       FROM tblCostCategory c
       LEFT JOIN tblCostCategory p ON p.category_id = c.parent_category_id
       LEFT JOIN tblAccountGroup g ON g.group_id = c.expense_account_group_id
       LEFT JOIN tblAccount a ON a.account_id = c.expense_ledger_account_id
       LEFT JOIN tblCostCenter cc ON cc.cost_center_id = c.default_cost_center_id
       LEFT JOIN tblBranch b ON b.branchID = c.default_branch_id
       WHERE ${where}
       ORDER BY COALESCE(c.display_order, 9999) ASC, c.category_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      categoryTypes: CATEGORY_TYPES,
      costNatures: COST_NATURES,
      budgetPeriods: BUDGET_PERIODS,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No cost categories found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:categoryId',
  asyncHandler(async (request, response) => {
    const categoryId = Number(request.params.categoryId);
    if (!Number.isInteger(categoryId) || categoryId < 1) {
      throw AppError.invalid('Invalid categoryId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         c.*,
         p.category_name AS parent_category_name,
         g.group_name AS expense_account_group_name,
         a.account_name AS expense_ledger_account_name,
         a.account_code AS expense_ledger_account_code,
         cc.cost_center_name AS default_cost_center_name,
         b.branchName AS default_branch_name
       FROM tblCostCategory c
       LEFT JOIN tblCostCategory p ON p.category_id = c.parent_category_id
       LEFT JOIN tblAccountGroup g ON g.group_id = c.expense_account_group_id
       LEFT JOIN tblAccount a ON a.account_id = c.expense_ledger_account_id
       LEFT JOIN tblCostCenter cc ON cc.cost_center_id = c.default_cost_center_id
       LEFT JOIN tblBranch b ON b.branchID = c.default_branch_id
       WHERE c.category_id = ?
       LIMIT 1`,
      [categoryId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost category not found.');
    }

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT bm.branch_id, b.branchName AS branch_name, b.branchCode AS branch_code
       FROM tblCostCategoryBranchMapping bm
       LEFT JOIN tblBranch b ON b.branchID = bm.branch_id
       WHERE bm.category_id = ?`,
      [categoryId]
    );
    const [departments] = await pool.query<RowDataPacket[]>(
      `SELECT dm.department_id, d.department_name, d.department_code
       FROM tblCostCategoryDepartmentMapping dm
       LEFT JOIN tblDepartment d ON d.department_id = dm.department_id
       WHERE dm.category_id = ?`,
      [categoryId]
    );
    const [costCenters] = await pool.query<RowDataPacket[]>(
      `SELECT cm.cost_center_id, cc.cost_center_name, cc.cost_center_code
       FROM tblCostCategoryCostCenterMapping cm
       LEFT JOIN tblCostCenter cc ON cc.cost_center_id = cm.cost_center_id
       WHERE cm.category_id = ?`,
      [categoryId]
    );
    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblCostCategoryStatusHistory WHERE category_id = ? ORDER BY changed_at DESC`,
      [categoryId]
    );

    sendSuccess(response, {
      ...mapRow({
        ...rows[0],
        branch_count: branches.length,
        branch_names: branches.map((item) => item.branch_name).filter(Boolean).join(', '),
      }),
      branchIds: branches.map((item) => Number(item.branch_id)),
      branches: branches.map((item) => ({
        branchId: Number(item.branch_id),
        branchName: item.branch_name,
        branchCode: item.branch_code,
      })),
      departmentIds: departments.map((item) => Number(item.department_id)),
      departments: departments.map((item) => ({
        departmentId: Number(item.department_id),
        departmentName: item.department_name,
        departmentCode: item.department_code,
      })),
      costCenterIds: costCenters.map((item) => Number(item.cost_center_id)),
      costCenters: costCenters.map((item) => ({
        costCenterId: Number(item.cost_center_id),
        costCenterName: item.cost_center_name,
        costCenterCode: item.cost_center_code,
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
    const categoryName = emptyToNull(body.categoryName);
    const categoryType = emptyToNull(body.categoryType) ?? 'Indirect Cost';
    const costNature = emptyToNull(body.costNature) ?? 'Variable';
    let expenseAccountGroupId = intOrNull(body.expenseAccountGroupId);
    const expenseLedgerAccountId = intOrNull(body.expenseLedgerAccountId);
    const status = emptyToNull(body.status) ?? 'Active';
    const budgetApplicable = boolToTiny(body.budgetApplicable, false);

    if (!categoryName || !expenseLedgerAccountId) {
      throw AppError.validation('Category name and expense ledger account are required.');
    }
    if (!CATEGORY_TYPES.includes(categoryType as (typeof CATEGORY_TYPES)[number])) {
      throw AppError.validation('Invalid category type.');
    }
    if (!COST_NATURES.includes(costNature as (typeof COST_NATURES)[number])) {
      throw AppError.validation('Invalid cost nature.');
    }
    if (budgetApplicable && !emptyToNull(body.budgetPeriod)) {
      throw AppError.validation('Budget period is required when budget is applicable.');
    }

    const ledgerAccount = await resolveLedgerAccount(expenseLedgerAccountId);
    if (!expenseAccountGroupId) {
      expenseAccountGroupId = ledgerAccount.expenseAccountGroupId;
    } else if (expenseAccountGroupId !== ledgerAccount.expenseAccountGroupId) {
      throw AppError.validation(
        'Expense ledger must belong to the selected expense account group.'
      );
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, primary_group FROM tblAccountGroup WHERE group_id = ? LIMIT 1`,
      [expenseAccountGroupId]
    );
    if (!groupRows[0]) {
      throw AppError.validation('Expense account group not found.');
    }

    const [nameDup] = await pool.query<RowDataPacket[]>(
      `SELECT category_id FROM tblCostCategory WHERE LOWER(category_name) = LOWER(?) LIMIT 1`,
      [categoryName]
    );
    if (nameDup[0]) {
      throw AppError.exists('Cost category name already exists.');
    }

    const parentCategoryId = intOrNull(body.parentCategoryId);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let categoryCode = emptyToNull(body.categoryCode);
      if (!categoryCode) {
        categoryCode = await generateCategoryCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT category_id FROM tblCostCategory WHERE category_code = ? LIMIT 1`,
        [categoryCode]
      );
      if (dup[0]) {
        throw AppError.exists('Category code already exists.');
      }

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblCostCategory (
           category_code, category_name, short_name, parent_category_id, category_type, cost_nature,
           description, status, expense_account_group_id, expense_ledger_account_id,
           default_cost_center_id, default_branch_id, gst_applicable, input_tax_credit_applicable,
           tds_applicable, require_voucher_approval, budget_applicable, budget_period,
           default_budget_amount, allow_budget_exceed, budget_exceed_limit_percent,
           approval_required, approval_limit, require_supporting_document, require_remarks,
           branch_wise_budget, allow_central_office_usage, is_system_category, display_order, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          categoryCode,
          categoryName,
          emptyToNull(body.shortName),
          parentCategoryId,
          categoryType,
          costNature,
          emptyToNull(body.description),
          status,
          expenseAccountGroupId,
          expenseLedgerAccountId,
          intOrNull(body.defaultCostCenterId),
          intOrNull(body.defaultBranchId),
          boolToTiny(body.gstApplicable, false),
          boolToTiny(body.inputTaxCreditApplicable, false),
          boolToTiny(body.tdsApplicable, false),
          boolToTiny(body.requireVoucherApproval, true),
          budgetApplicable,
          emptyToNull(body.budgetPeriod),
          numOrNull(body.defaultBudgetAmount),
          boolToTiny(body.allowBudgetExceed, false),
          numOrNull(body.budgetExceedLimitPercent),
          boolToTiny(body.approvalRequired, true),
          numOrNull(body.approvalLimit),
          boolToTiny(body.requireSupportingDocument, true),
          boolToTiny(body.requireRemarks, false),
          boolToTiny(body.branchWiseBudget, false),
          boolToTiny(body.allowCentralOfficeUsage, false),
          boolToTiny(body.isSystemCategory, false),
          intOrNull(body.displayOrder),
          request.user?.userId ?? null,
        ]
      );

      const categoryId = Number(result.insertId);
      await upsertMappings(connection, categoryId, body, 'create');
      await writeStatusHistory(
        connection,
        categoryId,
        null,
        status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { categoryId, categoryCode }, 'Cost category created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:categoryId',
  asyncHandler(async (request, response) => {
    const categoryId = Number(request.params.categoryId);
    if (!Number.isInteger(categoryId) || categoryId < 1) {
      throw AppError.invalid('Invalid categoryId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblCostCategory WHERE category_id = ? LIMIT 1`,
      [categoryId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Cost category not found.');
    }
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;

    const categoryName = emptyToNull(body.categoryName);
    const categoryType = emptyToNull(body.categoryType) ?? existing.category_type;
    const costNature = emptyToNull(body.costNature) ?? existing.cost_nature;
    let expenseAccountGroupId =
      intOrNull(body.expenseAccountGroupId) ?? Number(existing.expense_account_group_id);
    let expenseLedgerAccountId =
      intOrNull(body.expenseLedgerAccountId) ?? Number(existing.expense_ledger_account_id);
    const status = emptyToNull(body.status) ?? existing.status;
    const budgetApplicable = boolToTiny(body.budgetApplicable, Boolean(existing.budget_applicable));

    if (!categoryName || !expenseLedgerAccountId) {
      throw AppError.validation('Category name and expense ledger account are required.');
    }
    if (budgetApplicable && !emptyToNull(body.budgetPeriod) && !existing.budget_period) {
      throw AppError.validation('Budget period is required when budget is applicable.');
    }

    const parentCategoryId = intOrNull(body.parentCategoryId);
    if (parentCategoryId === categoryId) {
      throw AppError.validation('A category cannot be its own parent.');
    }

    const ledgerAccount = await resolveLedgerAccount(expenseLedgerAccountId);
    expenseLedgerAccountId = ledgerAccount.expenseLedgerAccountId;
    if (intOrNull(body.expenseAccountGroupId)) {
      if (expenseAccountGroupId !== ledgerAccount.expenseAccountGroupId) {
        throw AppError.validation(
          'Expense ledger must belong to the selected expense account group.'
        );
      }
    } else {
      expenseAccountGroupId = ledgerAccount.expenseAccountGroupId;
    }

    const [nameDup] = await pool.query<RowDataPacket[]>(
      `SELECT category_id FROM tblCostCategory
       WHERE LOWER(category_name) = LOWER(?) AND category_id <> ? LIMIT 1`,
      [categoryName, categoryId]
    );
    if (nameDup[0]) {
      throw AppError.exists('Cost category name already exists.');
    }

    const categoryCode = emptyToNull(body.categoryCode) ?? existing.category_code;
    if (categoryCode !== existing.category_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT category_id FROM tblCostCategory
         WHERE category_code = ? AND category_id <> ? LIMIT 1`,
        [categoryCode, categoryId]
      );
      if (dup[0]) {
        throw AppError.exists('Category code already exists.');
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCategory
         SET category_code = ?,
             category_name = ?,
             short_name = ?,
             parent_category_id = ?,
             category_type = ?,
             cost_nature = ?,
             description = ?,
             status = ?,
             expense_account_group_id = ?,
             expense_ledger_account_id = ?,
             default_cost_center_id = ?,
             default_branch_id = ?,
             gst_applicable = ?,
             input_tax_credit_applicable = ?,
             tds_applicable = ?,
             require_voucher_approval = ?,
             budget_applicable = ?,
             budget_period = ?,
             default_budget_amount = ?,
             allow_budget_exceed = ?,
             budget_exceed_limit_percent = ?,
             approval_required = ?,
             approval_limit = ?,
             require_supporting_document = ?,
             require_remarks = ?,
             branch_wise_budget = ?,
             allow_central_office_usage = ?,
             is_system_category = ?,
             display_order = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE category_id = ?`,
        [
          categoryCode,
          categoryName,
          emptyToNull(body.shortName),
          parentCategoryId,
          categoryType,
          costNature,
          emptyToNull(body.description),
          status,
          expenseAccountGroupId,
          expenseLedgerAccountId,
          intOrNull(body.defaultCostCenterId),
          intOrNull(body.defaultBranchId),
          boolToTiny(body.gstApplicable, false),
          boolToTiny(body.inputTaxCreditApplicable, false),
          boolToTiny(body.tdsApplicable, false),
          boolToTiny(body.requireVoucherApproval, true),
          budgetApplicable,
          emptyToNull(body.budgetPeriod) ?? existing.budget_period,
          numOrNull(body.defaultBudgetAmount),
          boolToTiny(body.allowBudgetExceed, false),
          numOrNull(body.budgetExceedLimitPercent),
          boolToTiny(body.approvalRequired, true),
          numOrNull(body.approvalLimit),
          boolToTiny(body.requireSupportingDocument, true),
          boolToTiny(body.requireRemarks, false),
          boolToTiny(body.branchWiseBudget, false),
          boolToTiny(body.allowCentralOfficeUsage, false),
          Boolean(existing.is_system_category) ? 1 : boolToTiny(body.isSystemCategory, false),
          intOrNull(body.displayOrder),
          categoryId,
        ]
      );

      await upsertMappings(connection, categoryId, body, 'update');
      await writeStatusHistory(
        connection,
        categoryId,
        existing.status,
        status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { categoryId }, 'Cost category updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:categoryId/activate',
  asyncHandler(async (request, response) => {
    const categoryId = Number(request.params.categoryId);
    if (!Number.isInteger(categoryId) || categoryId < 1) {
      throw AppError.invalid('Invalid categoryId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT category_id, status FROM tblCostCategory WHERE category_id = ? LIMIT 1`,
      [categoryId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost category not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCategory SET status = 'Active', updated_at = CURRENT_TIMESTAMP WHERE category_id = ?`,
        [categoryId]
      );
      await writeStatusHistory(
        connection,
        categoryId,
        rows[0].status,
        'Active',
        request.user?.userId ?? null,
        'Cost category activated'
      );
      await connection.commit();
      sendSuccess(response, { categoryId, status: 'Active' }, 'Cost category activated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:categoryId/deactivate',
  asyncHandler(async (request, response) => {
    const categoryId = Number(request.params.categoryId);
    if (!Number.isInteger(categoryId) || categoryId < 1) {
      throw AppError.invalid('Invalid categoryId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT category_id, status, is_system_category FROM tblCostCategory WHERE category_id = ? LIMIT 1`,
      [categoryId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost category not found.');
    }
    if (Boolean(rows[0].is_system_category)) {
      throw AppError.validation('System cost categories cannot be deactivated.');
    }

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblCostCategory
       WHERE parent_category_id = ? AND status = 'Active'`,
      [categoryId]
    );
    if (Number(childRows[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Deactivate or reassign child categories before deactivating this category.'
      );
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCategory SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP WHERE category_id = ?`,
        [categoryId]
      );
      await writeStatusHistory(
        connection,
        categoryId,
        rows[0].status,
        'Inactive',
        request.user?.userId ?? null,
        'Cost category deactivated'
      );
      await connection.commit();
      sendSuccess(response, { categoryId, status: 'Inactive' }, 'Cost category deactivated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:categoryId',
  asyncHandler(async (request, response) => {
    const categoryId = Number(request.params.categoryId);
    if (!Number.isInteger(categoryId) || categoryId < 1) {
      throw AppError.invalid('Invalid categoryId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT category_id, is_system_category FROM tblCostCategory WHERE category_id = ? LIMIT 1`,
      [categoryId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost category not found.');
    }
    if (Boolean(rows[0].is_system_category)) {
      throw AppError.validation('System cost categories cannot be deleted.');
    }

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblCostCategory WHERE parent_category_id = ?`,
      [categoryId]
    );
    if (Number(childRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Delete or reassign child categories before deleting this category.');
    }

    const [budgetRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAccountBudget WHERE cost_category_id = ?`,
      [categoryId]
    );
    if (Number(budgetRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Cost category is linked to account budgets and cannot be deleted.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `DELETE FROM tblCostCategoryBranchMapping WHERE category_id = ?`,
        [categoryId]
      );
      await connection.query(
        `DELETE FROM tblCostCategoryDepartmentMapping WHERE category_id = ?`,
        [categoryId]
      );
      await connection.query(
        `DELETE FROM tblCostCategoryCostCenterMapping WHERE category_id = ?`,
        [categoryId]
      );
      await connection.query(
        `DELETE FROM tblCostCategoryStatusHistory WHERE category_id = ?`,
        [categoryId]
      );
      await connection.query(`DELETE FROM tblCostCategory WHERE category_id = ?`, [categoryId]);
      await connection.commit();
      sendSuccess(response, { categoryId }, 'Cost category deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
