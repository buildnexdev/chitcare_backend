/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the account budget routes for the account budgets.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const BUDGET_PERIODS = [
  'Monthly',
  'Quarterly',
  'Half-Yearly',
  'Yearly',
  'Custom Period',
] as const;

const BUDGET_TYPES = [
  'Expense Budget',
  'Income Budget',
  'Asset Budget',
  'Liability Budget',
  'General Budget',
] as const;

const ALLOCATION_METHODS = [
  'Equal Distribution',
  'Percentage Based',
  'Manual Allocation',
] as const;

const BUDGET_STATUSES = ['Draft', 'Active', 'Closed'] as const;
const APPROVAL_LEVELS = ['Level 1', 'Level 2', 'Level 3', 'Multi-Level'] as const;

const MONTH_LABELS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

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
 * This function is used to define the generateBudgetCode type.
*/
const generateBudgetCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblAccountBudget WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `AB-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  budgetId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblAccountBudgetStatusHistory
       (budget_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [budgetId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the staffNameExpr type.
*/
const staffNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.FullName), ''), NULLIF(TRIM(CONCAT(COALESCE(${alias}.firstName, ''), ' ', COALESCE(${alias}.lastName, ''))), ''), CONCAT('User #', ${alias}.UserId))`;

/*
 * This function is used to define the defaultPeriods type.
*/
const defaultPeriods = (budgetPeriod: string) => {
  if (budgetPeriod === 'Monthly') {
    return MONTH_LABELS.map((label, index) => ({
      periodKey: `M${index + 1}`,
      periodLabel: label,
      periodOrder: index + 1,
    }));
  }
  if (budgetPeriod === 'Quarterly') {
    return ['Q1', 'Q2', 'Q3', 'Q4'].map((label, index) => ({
      periodKey: label,
      periodLabel: label,
      periodOrder: index + 1,
    }));
  }
  if (budgetPeriod === 'Half-Yearly') {
    return ['H1', 'H2'].map((label, index) => ({
      periodKey: label,
      periodLabel: label,
      periodOrder: index + 1,
    }));
  }
  if (budgetPeriod === 'Yearly') {
    return [{ periodKey: 'Y1', periodLabel: 'Annual', periodOrder: 1 }];
  }
  return [];
};

/*
 * This function is used to define the parseAllocations type.
*/
const parseAllocations = (value: unknown) => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      const row = item as Record<string, unknown>;
      const periodKey = emptyToNull(row.periodKey) ?? `P${index + 1}`;
      const periodLabel = emptyToNull(row.periodLabel) ?? periodKey;
      const periodOrder = intOrNull(row.periodOrder) ?? index + 1;
      const allocationPercentage = numOrNull(row.allocationPercentage);
      const budgetAmount = numOrNull(row.budgetAmount) ?? 0;
      return {
        periodKey,
        periodLabel,
        periodOrder,
        allocationPercentage,
        budgetAmount,
      };
    })
    .filter((item) => item.periodKey && item.periodLabel);
};

/*
 * This function is used to define the round2 type.
*/
const round2 = (value: number) => Math.round(value * 100) / 100;

/*
 * This function is used to define the buildEqualAllocations type.
*/
const buildEqualAllocations = (budgetPeriod: string, annualAmount: number) => {
  const periods = defaultPeriods(budgetPeriod);
  if (periods.length === 0) return [];
  const base = round2(annualAmount / periods.length);
  let allocated = 0;
  return periods.map((period, index) => {
    const amount =
      index === periods.length - 1 ? round2(annualAmount - allocated) : base;
    allocated = round2(allocated + amount);
    return {
      ...period,
      allocationPercentage: round2(100 / periods.length),
      budgetAmount: amount,
    };
  });
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => {
  const budgetAmount = Number(row.annual_budget_amount ?? 0);
  const actualUtilized = Number(row.actual_utilized ?? 0);
  const availableAmount = round2(budgetAmount - actualUtilized);
  const utilizationPercent =
    budgetAmount > 0 ? round2((actualUtilized / budgetAmount) * 100) : 0;
  const isExceeded = actualUtilized > budgetAmount;

  return {
    budgetId: Number(row.budget_id),
    budgetCode: row.budget_code,
    budgetName: row.budget_name,
    financialYearId: Number(row.financial_year_id),
    financialYearCode: row.year_code ?? null,
    financialYearName: row.year_name ?? null,
    budgetPeriod: row.budget_period,
    budgetType: row.budget_type,
    branchId: Number(row.branch_id),
    branchName: row.branch_name ?? null,
    description: row.description ?? null,
    accountGroupId: Number(row.account_group_id),
    accountGroupName: row.account_group_name ?? null,
    ledgerAccountId: Number(row.ledger_account_id),
    ledgerAccountCode: row.ledger_account_code ?? null,
    ledgerAccountName: row.ledger_account_name ?? null,
    accountNature: row.account_nature ?? row.group_nature ?? null,
    costCategoryId: row.cost_category_id ? Number(row.cost_category_id) : null,
    costCategoryName: row.cost_category_name ?? null,
    costCenterId: row.cost_center_id ? Number(row.cost_center_id) : null,
    costCenterName: row.cost_center_name ?? null,
    departmentId: row.department_id ? Number(row.department_id) : null,
    departmentName: row.department_name ?? null,
    annualBudgetAmount: budgetAmount,
    allocationMethod: row.allocation_method,
    carryForwardUnused: Boolean(row.carry_forward_unused),
    allowBudgetExceed: Boolean(row.allow_budget_exceed),
    maximumExceedPercentage:
      row.maximum_exceed_percentage === null || row.maximum_exceed_percentage === undefined
        ? null
        : Number(row.maximum_exceed_percentage),
    requireApprovalForExceed: Boolean(row.require_approval_for_exceed),
    approvalRequired: Boolean(row.approval_required),
    approvalLevel: row.approval_level ?? null,
    budgetOwnerId: row.budget_owner_id ? Number(row.budget_owner_id) : null,
    budgetOwnerName: row.budget_owner_name ?? null,
    approvedBy: row.approved_by ? Number(row.approved_by) : null,
    approvedByName: row.approved_by_name ?? null,
    approvalDate: row.approval_date ?? null,
    allowBudgetRevision: Boolean(row.allow_budget_revision),
    revisionApprovalRequired: Boolean(row.revision_approval_required),
    remarks: row.remarks ?? null,
    actualUtilized,
    availableAmount,
    utilizationPercent,
    budgetVariance: availableAmount,
    isExceeded,
    status: row.status,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
};

const detailSelect = `
  b.*,
  fy.year_code,
  fy.year_name,
  br.branchName AS branch_name,
  ag.group_name AS account_group_name,
  a.account_code AS ledger_account_code,
  a.account_name AS ledger_account_name,
  COALESCE(a.account_nature, ag.normal_balance, ag.group_nature) AS account_nature,
  ag.group_nature,
  cc.category_name AS cost_category_name,
  cz.cost_center_name AS cost_center_name,
  d.department_name AS department_name,
  ${staffNameExpr('owner')} AS budget_owner_name,
  ${staffNameExpr('approver')} AS approved_by_name
`;

const detailJoins = `
  FROM tblAccountBudget b
  LEFT JOIN tblFinancialYear fy ON fy.financial_year_id = b.financial_year_id
  LEFT JOIN tblBranch br ON br.branchID = b.branch_id
  LEFT JOIN tblAccountGroup ag ON ag.group_id = b.account_group_id
  LEFT JOIN tblAccount a ON a.account_id = b.ledger_account_id
  LEFT JOIN tblCostCategory cc ON cc.category_id = b.cost_category_id
  LEFT JOIN tblCostCenter cz ON cz.cost_center_id = b.cost_center_id
  LEFT JOIN tblDepartment d ON d.department_id = b.department_id
  LEFT JOIN tblUser owner ON owner.UserId = b.budget_owner_id
  LEFT JOIN tblUser approver ON approver.UserId = b.approved_by
`;

/*
 * This function is used to define the upsertAllocations type.
*/
const upsertAllocations = async (
  connection: PoolConnection,
  budgetId: number,
  allocations: Array<{
    periodKey: string;
    periodLabel: string;
    periodOrder: number;
    allocationPercentage: number | null;
    budgetAmount: number;
  }>
) => {
  await connection.query(`DELETE FROM tblAccountBudgetAllocation WHERE budget_id = ?`, [
    budgetId,
  ]);
  for (const item of allocations) {
    await connection.query(
      `INSERT INTO tblAccountBudgetAllocation
         (budget_id, period_key, period_label, period_order, allocation_percentage, budget_amount)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        budgetId,
        item.periodKey,
        item.periodLabel,
        item.periodOrder,
        item.allocationPercentage,
        item.budgetAmount,
      ]
    );
  }
};

/*
 * This function is used to define the validatePayload type.
*/
const validatePayload = async (body: Record<string, unknown>, existing?: RowDataPacket) => {
  const branchId = intOrNull(body.branchId) ?? existing?.branch_id;
  const ledgerAccountId = intOrNull(body.ledgerAccountId) ?? existing?.ledger_account_id;
  if (!branchId) throw AppError.validation('Branch is required.');
  if (!ledgerAccountId) throw AppError.validation('Ledger account / Account name is required.');

  const [accountRows] = await pool.query<RowDataPacket[]>(
    `SELECT account_id, account_name, account_group_id, status
     FROM tblAccount WHERE account_id = ? LIMIT 1`,
    [ledgerAccountId]
  );
  if (!accountRows[0]) {
    throw AppError.validation('Ledger account not found.');
  }
  if (accountRows[0].status !== 'Active' && !existing) {
    throw AppError.validation('Only active ledger accounts can be selected.');
  }

  let financialYearId = intOrNull(body.financialYearId) ?? existing?.financial_year_id;
  if (!financialYearId) {
    const [fyRows] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id FROM tblFinancialYear
       WHERE status = 'Active' ORDER BY financial_year_id DESC LIMIT 1`
    );
    financialYearId = fyRows[0] ? Number(fyRows[0].financial_year_id) : null;
  }
  if (!financialYearId) throw AppError.validation('Financial year is required.');

  const accountGroupId =
    intOrNull(body.accountGroupId) ??
    Number(accountRows[0].account_group_id) ??
    existing?.account_group_id;
  if (!accountGroupId) throw AppError.validation('Account group is required.');

  const budgetName =
    emptyToNull(body.budgetName) ??
    (existing?.budget_name as string | undefined) ??
    `${accountRows[0].account_name} Budget`;
  const budgetPeriod =
    emptyToNull(body.budgetPeriod) ?? existing?.budget_period ?? 'Monthly';
  const budgetType =
    emptyToNull(body.budgetType) ?? existing?.budget_type ?? 'Expense Budget';
  const status = emptyToNull(body.status) ?? existing?.status ?? 'Active';
  const allocationMethod =
    emptyToNull(body.allocationMethod) ??
    existing?.allocation_method ??
    'Manual Allocation';
  const approvalRequired = boolToTiny(
    body.approvalRequired,
    existing ? Boolean(existing.approval_required) : false
  );

  if (!BUDGET_PERIODS.includes(budgetPeriod as (typeof BUDGET_PERIODS)[number])) {
    throw AppError.validation('Valid budget period is required.');
  }
  if (!BUDGET_TYPES.includes(budgetType as (typeof BUDGET_TYPES)[number])) {
    throw AppError.validation('Valid budget type is required.');
  }
  if (!BUDGET_STATUSES.includes(status as (typeof BUDGET_STATUSES)[number])) {
    throw AppError.validation('Invalid budget status.');
  }
  if (
    !ALLOCATION_METHODS.includes(allocationMethod as (typeof ALLOCATION_METHODS)[number])
  ) {
    throw AppError.validation('Invalid allocation method.');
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

  let allocations = parseAllocations(body.allocations);
  let annualBudgetAmount =
    numOrNull(body.annualBudgetAmount) ??
    (existing ? Number(existing.annual_budget_amount) : null);

  if (allocations.length === 0 && annualBudgetAmount !== null && budgetPeriod !== 'Custom Period') {
    allocations = buildEqualAllocations(String(budgetPeriod), annualBudgetAmount);
  }

  if (allocations.length > 0 && (annualBudgetAmount === null || body.allocations)) {
    annualBudgetAmount = round2(
      allocations.reduce((sum, item) => sum + Number(item.budgetAmount || 0), 0)
    );
  }

  if (allocations.length === 0) {
    throw AppError.validation('At least one budget allocation period is required.');
  }
  if (annualBudgetAmount === null || annualBudgetAmount < 0) {
    throw AppError.validation('Annual budget amount is required.');
  }

  const allocationTotal = round2(
    allocations.reduce((sum, item) => sum + Number(item.budgetAmount || 0), 0)
  );
  if (Math.abs(allocationTotal - annualBudgetAmount) > 0.05) {
    throw AppError.validation(
      `Allocation total (${allocationTotal}) must equal annual budget amount (${annualBudgetAmount}).`
    );
  }

  return {
    budgetName,
    financialYearId: Number(financialYearId),
    budgetPeriod: String(budgetPeriod),
    budgetType: String(budgetType),
    branchId: Number(branchId),
    accountGroupId: Number(accountGroupId),
    ledgerAccountId: Number(ledgerAccountId),
    status: String(status),
    allocationMethod: String(allocationMethod),
    annualBudgetAmount,
    approvalRequired,
    allocations,
  };
};

router.use(requireAuthentication);

router.get(
  '/lookup',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const ledgerAccountId = intOrNull(request.query.ledgerAccountId);
    let financialYearId = intOrNull(request.query.financialYearId);
    if (!branchId || !ledgerAccountId) {
      throw AppError.validation('Branch and account are required.');
    }
    if (!financialYearId) {
      const [fyRows] = await pool.query<RowDataPacket[]>(
        `SELECT financial_year_id FROM tblFinancialYear
         WHERE status = 'Active' ORDER BY financial_year_id DESC LIMIT 1`
      );
      financialYearId = fyRows[0] ? Number(fyRows[0].financial_year_id) : null;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT b.budget_id
       FROM tblAccountBudget b
       WHERE b.branch_id = ? AND b.ledger_account_id = ?
         AND (? IS NULL OR b.financial_year_id = ?)
       ORDER BY b.updated_at DESC
       LIMIT 1`,
      [branchId, ledgerAccountId, financialYearId, financialYearId]
    );

    if (!rows[0]) {
      sendNoData(response, null, 'No budget found for branch and account');
      return;
    }

    const budgetId = Number(rows[0].budget_id);
    const [detailRows] = await pool.query<RowDataPacket[]>(
      `SELECT b.*,
         fy.year_code, fy.year_name,
         br.branchName AS branch_name,
         ag.group_name AS account_group_name,
         a.account_code AS ledger_account_code,
         a.account_name AS ledger_account_name,
         a.account_nature
       ${detailJoins}
       WHERE b.budget_id = ?
       LIMIT 1`,
      [budgetId]
    );
    if (!detailRows[0]) {
      sendNoData(response, null, 'No budget found for branch and account');
      return;
    }

    const [allocations] = await pool.query<RowDataPacket[]>(
      `SELECT allocation_id, period_key, period_label, period_order, allocation_percentage,
              budget_amount, actual_amount
       FROM tblAccountBudgetAllocation
       WHERE budget_id = ?
       ORDER BY period_order ASC, allocation_id ASC`,
      [budgetId]
    );

    sendSuccess(response, {
      ...mapRow(detailRows[0]),
      allocations: allocations.map((item) => ({
        allocationId: Number(item.allocation_id),
        periodKey: item.period_key,
        periodLabel: item.period_label,
        periodOrder: Number(item.period_order),
        allocationPercentage:
          item.allocation_percentage === null || item.allocation_percentage === undefined
            ? null
            : Number(item.allocation_percentage),
        budgetAmount: Number(item.budget_amount ?? 0),
        actualAmount: Number(item.actual_amount ?? 0),
      })),
    });
  })
);

router.get(
  '/lookups/meta',
  asyncHandler(async (_request, response) => {
    const [years] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, status
       FROM tblFinancialYear
       ORDER BY start_date DESC, year_name DESC`
    );
    sendSuccess(response, {
      budgetPeriods: BUDGET_PERIODS,
      budgetTypes: BUDGET_TYPES,
      allocationMethods: ALLOCATION_METHODS,
      budgetStatuses: BUDGET_STATUSES,
      approvalLevels: APPROVAL_LEVELS,
      financialYears: years.map((row) => ({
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
    const financialYearId = intOrNull(request.query.financialYearId);
    const branchId = intOrNull(request.query.branchId);
    const accountGroupId = intOrNull(request.query.accountGroupId);
    const ledgerAccountId = intOrNull(request.query.ledgerAccountId);
    const costCenterId = intOrNull(request.query.costCenterId);
    const budgetPeriod =
      typeof request.query.budgetPeriod === 'string' ? request.query.budgetPeriod.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const exceeded =
      typeof request.query.exceeded === 'string' ? request.query.exceeded.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(b.budget_code LIKE ? OR b.budget_name LIKE ? OR a.account_name LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (financialYearId) {
      filters.push('b.financial_year_id = ?');
      params.push(financialYearId);
    }
    if (branchId) {
      filters.push('b.branch_id = ?');
      params.push(branchId);
    }
    if (accountGroupId) {
      filters.push('b.account_group_id = ?');
      params.push(accountGroupId);
    }
    if (ledgerAccountId) {
      filters.push('b.ledger_account_id = ?');
      params.push(ledgerAccountId);
    }
    if (costCenterId) {
      filters.push('b.cost_center_id = ?');
      params.push(costCenterId);
    }
    if (budgetPeriod) {
      filters.push('b.budget_period = ?');
      params.push(budgetPeriod);
    }
    if (status) {
      filters.push('b.status = ?');
      params.push(status);
    }
    if (exceeded === 'Yes' || exceeded === '1' || exceeded === 'true') {
      filters.push('b.actual_utilized > b.annual_budget_amount');
    } else if (exceeded === 'No' || exceeded === '0' || exceeded === 'false') {
      filters.push('b.actual_utilized <= b.annual_budget_amount');
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${detailJoins} WHERE ${where}`,
      params
    );
    const [summaryRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(SUM(annual_budget_amount), 0) AS total_budget,
         COALESCE(SUM(actual_utilized), 0) AS actual_utilized,
         COALESCE(SUM(CASE WHEN annual_budget_amount - actual_utilized > 0 THEN annual_budget_amount - actual_utilized ELSE 0 END), 0) AS available_budget,
         COALESCE(SUM(CASE WHEN actual_utilized > annual_budget_amount THEN 1 ELSE 0 END), 0) AS budget_exceeded
       FROM tblAccountBudget
       WHERE status <> 'Closed'`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE ${where}
       ORDER BY b.updated_at DESC, b.budget_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      summary: {
        totalBudget: Number(summaryRows[0]?.total_budget ?? 0),
        actualUtilized: Number(summaryRows[0]?.actual_utilized ?? 0),
        availableBudget: Number(summaryRows[0]?.available_budget ?? 0),
        budgetExceeded: Number(summaryRows[0]?.budget_exceeded ?? 0),
      },
      budgetPeriods: BUDGET_PERIODS,
      budgetTypes: BUDGET_TYPES,
      allocationMethods: ALLOCATION_METHODS,
      budgetStatuses: BUDGET_STATUSES,
      approvalLevels: APPROVAL_LEVELS,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No account budgets found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:budgetId',
  asyncHandler(async (request, response) => {
    const budgetId = Number(request.params.budgetId);
    if (!Number.isInteger(budgetId) || budgetId < 1) {
      throw AppError.invalid('Invalid budgetId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE b.budget_id = ?
       LIMIT 1`,
      [budgetId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Account budget not found.');
    }

    const [allocations] = await pool.query<RowDataPacket[]>(
      `SELECT allocation_id, period_key, period_label, period_order, allocation_percentage,
              budget_amount, actual_amount
       FROM tblAccountBudgetAllocation
       WHERE budget_id = ?
       ORDER BY period_order ASC, allocation_id ASC`,
      [budgetId]
    );

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblAccountBudgetStatusHistory
       WHERE budget_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [budgetId]
    );

    const mapped = mapRow(rows[0]);
    sendSuccess(response, {
      ...mapped,
      allocations: allocations.map((item) => ({
        allocationId: Number(item.allocation_id),
        periodKey: item.period_key,
        periodLabel: item.period_label,
        periodOrder: Number(item.period_order),
        allocationPercentage:
          item.allocation_percentage === null || item.allocation_percentage === undefined
            ? null
            : Number(item.allocation_percentage),
        budgetAmount: Number(item.budget_amount ?? 0),
        actualAmount: Number(item.actual_amount ?? 0),
        availableAmount: round2(Number(item.budget_amount ?? 0) - Number(item.actual_amount ?? 0)),
      })),
      monitoring: {
        annualBudget: mapped.annualBudgetAmount,
        actualUtilized: mapped.actualUtilized,
        availableBudget: mapped.availableAmount,
        utilizationPercent: mapped.utilizationPercent,
        remainingPercent: round2(100 - mapped.utilizationPercent),
        budgetVariance: mapped.budgetVariance,
        isExceeded: mapped.isExceeded,
      },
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
    const validated = await validatePayload(body);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      let budgetCode = emptyToNull(body.budgetCode);
      if (!budgetCode) {
        budgetCode = await generateBudgetCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT budget_id FROM tblAccountBudget WHERE budget_code = ? LIMIT 1`,
        [budgetCode]
      );
      if (dup[0]) {
        throw AppError.exists('Budget code already exists.');
      }

      const nextStatus = validated.status;
      const approvedBy =
        nextStatus === 'Active' ? (request.user?.userId ?? null) : intOrNull(body.approvedBy);
      const approvalDate =
        nextStatus === 'Active' ? new Date() : emptyToNull(body.approvalDate);

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblAccountBudget (
           budget_code, budget_name, financial_year_id, budget_period, budget_type, branch_id,
           description, account_group_id, ledger_account_id, cost_category_id, cost_center_id,
           department_id, annual_budget_amount, allocation_method, carry_forward_unused,
           allow_budget_exceed, maximum_exceed_percentage, require_approval_for_exceed,
           approval_required, approval_level, budget_owner_id, approved_by, approval_date,
           allow_budget_revision, revision_approval_required, remarks, actual_utilized, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [
          budgetCode,
          validated.budgetName,
          validated.financialYearId,
          validated.budgetPeriod,
          validated.budgetType,
          validated.branchId,
          emptyToNull(body.description),
          validated.accountGroupId,
          validated.ledgerAccountId,
          intOrNull(body.costCategoryId),
          intOrNull(body.costCenterId),
          intOrNull(body.departmentId),
          validated.annualBudgetAmount,
          validated.allocationMethod,
          boolToTiny(body.carryForwardUnused, false),
          boolToTiny(body.allowBudgetExceed, false),
          numOrNull(body.maximumExceedPercentage),
          boolToTiny(body.requireApprovalForExceed, false),
          validated.approvalRequired,
          emptyToNull(body.approvalLevel),
          intOrNull(body.budgetOwnerId),
          approvedBy,
          approvalDate,
          boolToTiny(body.allowBudgetRevision, true),
          boolToTiny(body.revisionApprovalRequired, false),
          emptyToNull(body.remarks),
          nextStatus,
          request.user?.userId ?? null,
        ]
      );

      const budgetId = Number(result.insertId);
      await upsertAllocations(connection, budgetId, validated.allocations);
      await writeStatusHistory(
        connection,
        budgetId,
        null,
        nextStatus,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { budgetId, budgetCode }, 'Account budget created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:budgetId',
  asyncHandler(async (request, response) => {
    const budgetId = Number(request.params.budgetId);
    if (!Number.isInteger(budgetId) || budgetId < 1) {
      throw AppError.invalid('Invalid budgetId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAccountBudget WHERE budget_id = ? LIMIT 1`,
      [budgetId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Account budget not found.');
    }
    const existing = existingRows[0];
    if (existing.status === 'Closed') {
      throw AppError.validation('Closed budgets cannot be edited.');
    }

    const body = request.body as Record<string, unknown>;
    const validated = await validatePayload(body, existing);

    const budgetCode = emptyToNull(body.budgetCode) ?? existing.budget_code;
    if (budgetCode !== existing.budget_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT budget_id FROM tblAccountBudget
         WHERE budget_code = ? AND budget_id <> ? LIMIT 1`,
        [budgetCode, budgetId]
      );
      if (dup[0]) {
        throw AppError.exists('Budget code already exists.');
      }
    }

    const becomingActive = validated.status === 'Active' && existing.status !== 'Active';
    const approvedBy = becomingActive
      ? (request.user?.userId ?? null)
      : intOrNull(body.approvedBy) ?? existing.approved_by;
    const approvalDate = becomingActive
      ? new Date()
      : emptyToNull(body.approvalDate) ?? existing.approval_date;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAccountBudget
         SET budget_code = ?,
             budget_name = ?,
             financial_year_id = ?,
             budget_period = ?,
             budget_type = ?,
             branch_id = ?,
             description = ?,
             account_group_id = ?,
             ledger_account_id = ?,
             cost_category_id = ?,
             cost_center_id = ?,
             department_id = ?,
             annual_budget_amount = ?,
             allocation_method = ?,
             carry_forward_unused = ?,
             allow_budget_exceed = ?,
             maximum_exceed_percentage = ?,
             require_approval_for_exceed = ?,
             approval_required = ?,
             approval_level = ?,
             budget_owner_id = ?,
             approved_by = ?,
             approval_date = ?,
             allow_budget_revision = ?,
             revision_approval_required = ?,
             remarks = ?,
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE budget_id = ?`,
        [
          budgetCode,
          validated.budgetName,
          validated.financialYearId,
          validated.budgetPeriod,
          validated.budgetType,
          validated.branchId,
          emptyToNull(body.description),
          validated.accountGroupId,
          validated.ledgerAccountId,
          intOrNull(body.costCategoryId),
          intOrNull(body.costCenterId),
          intOrNull(body.departmentId),
          validated.annualBudgetAmount,
          validated.allocationMethod,
          boolToTiny(body.carryForwardUnused, false),
          boolToTiny(body.allowBudgetExceed, false),
          numOrNull(body.maximumExceedPercentage),
          boolToTiny(body.requireApprovalForExceed, false),
          validated.approvalRequired,
          emptyToNull(body.approvalLevel),
          intOrNull(body.budgetOwnerId),
          approvedBy,
          approvalDate,
          boolToTiny(body.allowBudgetRevision, true),
          boolToTiny(body.revisionApprovalRequired, false),
          emptyToNull(body.remarks),
          validated.status,
          budgetId,
        ]
      );

      await upsertAllocations(connection, budgetId, validated.allocations);
      await writeStatusHistory(
        connection,
        budgetId,
        existing.status,
        validated.status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { budgetId }, 'Account budget updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:budgetId/status',
  asyncHandler(async (request, response) => {
    const budgetId = Number(request.params.budgetId);
    if (!Number.isInteger(budgetId) || budgetId < 1) {
      throw AppError.invalid('Invalid budgetId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT budget_id, status FROM tblAccountBudget WHERE budget_id = ? LIMIT 1`,
      [budgetId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Account budget not found.');
    }

    const current = String(rows[0].status);
    let nextStatus = 'Closed';
    if (current === 'Closed') {
      nextStatus = 'Active';
    } else if (current === 'Draft') {
      nextStatus = 'Closed';
    } else if (current === 'Active') {
      nextStatus = 'Closed';
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAccountBudget SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE budget_id = ?`,
        [nextStatus, budgetId]
      );
      await writeStatusHistory(
        connection,
        budgetId,
        current,
        nextStatus,
        request.user?.userId ?? null,
        nextStatus === 'Closed' ? 'Budget deactivated/closed' : 'Budget reactivated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { budgetId, status: nextStatus },
        nextStatus === 'Closed' ? 'Account budget closed' : 'Account budget activated'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
