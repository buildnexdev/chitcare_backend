/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the cost center routes for the cost centers.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const COST_CENTER_TYPES = [
  'Head Office',
  'Branch',
  'Department',
  'Division',
  'Project',
  'Collection Unit',
  'Other',
] as const;

const COST_CENTER_NATURES = ['Revenue', 'Expense', 'Both'] as const;
const BUDGET_PERIODS = ['Monthly', 'Quarterly', 'Yearly'] as const;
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
 * This function is used to define the generateCostCenterCode type.
*/
const generateCostCenterCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblCostCenter WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `CC-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  costCenterId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblCostCenterStatusHistory
       (cost_center_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [costCenterId, fromStatus, toStatus, remarks, changedBy]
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
const mapRow = (row: RowDataPacket) => {
  const budgetAmount =
    row.budget_amount === null || row.budget_amount === undefined
      ? null
      : Number(row.budget_amount);
  const actualExpense = Number(row.actual_expense ?? 0);
  const budgetBalance =
    budgetAmount === null ? null : Number((budgetAmount - actualExpense).toFixed(2));

  return {
    costCenterId: Number(row.cost_center_id),
    costCenterCode: row.cost_center_code,
    costCenterName: row.cost_center_name,
    shortName: row.short_name ?? null,
    costCenterType: row.cost_center_type,
    parentCostCenterId: row.parent_cost_center_id ? Number(row.parent_cost_center_id) : null,
    parentCostCenterName: row.parent_cost_center_name ?? null,
    parentCostCenterCode: row.parent_cost_center_code ?? null,
    description: row.description ?? null,
    effectiveFrom: row.effective_from ?? null,
    effectiveTo: row.effective_to ?? null,
    companyName: row.company_name ?? null,
    branchId: row.branch_id ? Number(row.branch_id) : null,
    branchName: row.branch_name ?? null,
    departmentId: row.department_id ? Number(row.department_id) : null,
    departmentName: row.department_name ?? null,
    reportingManagerId: row.reporting_manager_id ? Number(row.reporting_manager_id) : null,
    reportingManagerName: row.reporting_manager_name ?? null,
    responsiblePersonId: row.responsible_person_id ? Number(row.responsible_person_id) : null,
    responsiblePersonName: row.responsible_person_name ?? null,
    costCenterNature: row.cost_center_nature,
    defaultAccountGroupId: row.default_account_group_id
      ? Number(row.default_account_group_id)
      : null,
    defaultAccountGroupName: row.default_account_group_name ?? null,
    defaultAccountId: row.default_account_id ? Number(row.default_account_id) : null,
    defaultAccountName: row.default_account_name ?? null,
    defaultAccountCode: row.default_account_code ?? null,
    costCategoryId: row.cost_category_id ? Number(row.cost_category_id) : null,
    costCategoryName: row.cost_category_name ?? null,
    costCategoryApplicable: Boolean(row.cost_category_applicable),
    budgetApplicable: Boolean(row.budget_applicable),
    budgetPeriod: row.budget_period ?? null,
    budgetAmount,
    allowBudgetExceed: Boolean(row.allow_budget_exceed),
    budgetExceedLimitPercent:
      row.budget_exceed_limit_percent === null || row.budget_exceed_limit_percent === undefined
        ? null
        : Number(row.budget_exceed_limit_percent),
    allowTransactionPosting: Boolean(row.allow_transaction_posting),
    requireApproval: Boolean(row.require_approval),
    requireRemarks: Boolean(row.require_remarks),
    requireSupportingDocuments: Boolean(row.require_supporting_documents),
    includeInMisReports: Boolean(row.include_in_mis_reports),
    displayOrder:
      row.display_order === null || row.display_order === undefined
        ? null
        : Number(row.display_order),
    isSystemCostCenter: Boolean(row.is_system_cost_center),
    status: row.status,
    actualExpense,
    budgetBalance,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
};

const detailSelect = `
  c.*,
  p.cost_center_name AS parent_cost_center_name,
  p.cost_center_code AS parent_cost_center_code,
  b.branchName AS branch_name,
  d.department_name AS department_name,
  ${staffNameExpr('rm')} AS reporting_manager_name,
  ${staffNameExpr('rp')} AS responsible_person_name,
  ag.group_name AS default_account_group_name,
  a.account_name AS default_account_name,
  a.account_code AS default_account_code,
  cc.category_name AS cost_category_name,
  0 AS actual_expense
`;

const detailJoins = `
  FROM tblCostCenter c
  LEFT JOIN tblCostCenter p ON p.cost_center_id = c.parent_cost_center_id
  LEFT JOIN tblBranch b ON b.branchID = c.branch_id
  LEFT JOIN tblDepartment d ON d.department_id = c.department_id
  LEFT JOIN tblUser rm ON rm.UserId = c.reporting_manager_id
  LEFT JOIN tblUser rp ON rp.UserId = c.responsible_person_id
  LEFT JOIN tblAccountGroup ag ON ag.group_id = c.default_account_group_id
  LEFT JOIN tblAccount a ON a.account_id = c.default_account_id
  LEFT JOIN tblCostCategory cc ON cc.category_id = c.cost_category_id
`;

/*
 * This function is used to define the validatePayload type.
*/
const validatePayload = async (body: Record<string, unknown>, existing?: RowDataPacket) => {
  const costCenterName = emptyToNull(body.costCenterName);
  const costCenterType =
    emptyToNull(body.costCenterType) ?? existing?.cost_center_type ?? 'Other';
  const companyName = emptyToNull(body.companyName) ?? existing?.company_name ?? COMPANIES[0];
  const costCenterNature =
    emptyToNull(body.costCenterNature) ?? existing?.cost_center_nature ?? 'Both';
  const status = emptyToNull(body.status) ?? existing?.status ?? 'Active';
  const effectiveFrom =
    emptyToNull(body.effectiveFrom) ??
    existing?.effective_from ??
    new Date().toISOString().slice(0, 10);
  const budgetApplicable = boolToTiny(
    body.budgetApplicable,
    existing ? Boolean(existing.budget_applicable) : false
  );
  const branchId = intOrNull(body.branchId);
  const departmentId = intOrNull(body.departmentId);

  if (!costCenterName) {
    throw AppError.validation('Cost center name is required.');
  }
  if (!COST_CENTER_TYPES.includes(costCenterType as (typeof COST_CENTER_TYPES)[number])) {
    throw AppError.validation('Valid cost center type is required.');
  }
  if (!companyName) {
    throw AppError.validation('Company is required.');
  }
  if (!COST_CENTER_NATURES.includes(costCenterNature as (typeof COST_CENTER_NATURES)[number])) {
    throw AppError.validation('Invalid cost center nature.');
  }
  const explicitType = emptyToNull(body.costCenterType) !== null;
  if (explicitType && costCenterType === 'Branch' && !branchId && !existing?.branch_id) {
    throw AppError.validation('Branch is required when cost center type is Branch.');
  }
  if (
    explicitType &&
    costCenterType === 'Department' &&
    !departmentId &&
    !existing?.department_id
  ) {
    throw AppError.validation('Department is required when cost center type is Department.');
  }
  if (budgetApplicable) {
    const budgetPeriod = emptyToNull(body.budgetPeriod) ?? existing?.budget_period;
    if (!budgetPeriod || !BUDGET_PERIODS.includes(budgetPeriod as (typeof BUDGET_PERIODS)[number])) {
      throw AppError.validation('Budget period is required when budget is applicable.');
    }
    const budgetAmount = numOrNull(body.budgetAmount);
    if (budgetAmount === null && (existing?.budget_amount === null || existing?.budget_amount === undefined)) {
      throw AppError.validation('Budget amount is required when budget is applicable.');
    }
  }

  const parentCostCenterId = intOrNull(body.parentCostCenterId);
  if (parentCostCenterId) {
    const [parentRows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id FROM tblCostCenter WHERE cost_center_id = ? LIMIT 1`,
      [parentCostCenterId]
    );
    if (!parentRows[0]) {
      throw AppError.validation('Parent cost center not found.');
    }
  }

  const costCategoryId =
    body.costCategoryId === undefined
      ? existing?.cost_category_id
        ? Number(existing.cost_category_id)
        : null
      : intOrNull(body.costCategoryId);
  if (costCategoryId) {
    const [categoryRows] = await pool.query<RowDataPacket[]>(
      `SELECT category_id FROM tblCostCategory WHERE category_id = ? LIMIT 1`,
      [costCategoryId]
    );
    if (!categoryRows[0]) {
      throw AppError.validation('Cost category not found.');
    }
  }

  let defaultAccountGroupId =
    body.defaultAccountGroupId === undefined
      ? existing?.default_account_group_id
        ? Number(existing.default_account_group_id)
        : null
      : intOrNull(body.defaultAccountGroupId);
  let defaultAccountId =
    body.defaultAccountId === undefined
      ? existing?.default_account_id
        ? Number(existing.default_account_id)
        : null
      : intOrNull(body.defaultAccountId);
  if (defaultAccountId) {
    const [accountRows] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, account_group_id FROM tblAccount WHERE account_id = ? LIMIT 1`,
      [defaultAccountId]
    );
    if (!accountRows[0]) {
      throw AppError.validation('Default account not found.');
    }
    if (defaultAccountGroupId && Number(accountRows[0].account_group_id) !== defaultAccountGroupId) {
      throw AppError.validation('Default account must belong to the selected account group.');
    }
    if (!defaultAccountGroupId) {
      defaultAccountGroupId = Number(accountRows[0].account_group_id);
    }
  } else {
    defaultAccountId = null;
  }

  return {
    costCenterName,
    costCenterType: String(costCenterType),
    companyName: String(companyName),
    costCenterNature: String(costCenterNature),
    status: String(status),
    effectiveFrom: String(effectiveFrom),
    budgetApplicable,
    branchId: branchId ?? (existing?.branch_id ? Number(existing.branch_id) : null),
    departmentId:
      departmentId ?? (existing?.department_id ? Number(existing.department_id) : null),
    parentCostCenterId,
    defaultAccountGroupId,
    defaultAccountId,
    costCategoryId,
  };
};

router.use(requireAuthentication);

router.get(
  '/lookups/meta',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, {
      costCenterTypes: COST_CENTER_TYPES,
      costCenterNatures: COST_CENTER_NATURES,
      budgetPeriods: BUDGET_PERIODS,
      companies: COMPANIES,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const costCenterType =
      typeof request.query.costCenterType === 'string' ? request.query.costCenterType.trim() : '';
    const parentCostCenterId = intOrNull(request.query.parentCostCenterId);
    const branchId = intOrNull(request.query.branchId);
    const departmentId = intOrNull(request.query.departmentId);
    const responsiblePersonId = intOrNull(request.query.responsiblePersonId);
    const budgetApplicable =
      typeof request.query.budgetApplicable === 'string'
        ? request.query.budgetApplicable.trim()
        : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const accountSearch =
      typeof request.query.accountSearch === 'string'
        ? request.query.accountSearch.trim()
        : typeof request.query.account === 'string'
          ? request.query.account.trim()
          : '';
    const costCategoryId = intOrNull(request.query.costCategoryId);
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(c.cost_center_code LIKE ? OR c.cost_center_name LIKE ? OR c.short_name LIKE ? OR b.branchName LIKE ? OR d.department_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (costCenterType) {
      filters.push('c.cost_center_type = ?');
      params.push(costCenterType);
    }
    if (parentCostCenterId) {
      filters.push('c.parent_cost_center_id = ?');
      params.push(parentCostCenterId);
    }
    if (branchId) {
      filters.push('c.branch_id = ?');
      params.push(branchId);
    }
    if (departmentId) {
      filters.push('c.department_id = ?');
      params.push(departmentId);
    }
    if (responsiblePersonId) {
      filters.push('c.responsible_person_id = ?');
      params.push(responsiblePersonId);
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
    if (accountSearch) {
      filters.push(`(a.account_name LIKE ? OR a.account_code LIKE ?)`);
      const accountLike = `%${accountSearch}%`;
      params.push(accountLike, accountLike);
    }
    if (costCategoryId) {
      filters.push('c.cost_category_id = ?');
      params.push(costCategoryId);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       ${detailJoins}
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE ${where}
       ORDER BY COALESCE(c.display_order, 9999) ASC, c.cost_center_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      costCenterTypes: COST_CENTER_TYPES,
      costCenterNatures: COST_CENTER_NATURES,
      budgetPeriods: BUDGET_PERIODS,
      companies: COMPANIES,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No cost centers found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:costCenterId',
  asyncHandler(async (request, response) => {
    const costCenterId = Number(request.params.costCenterId);
    if (!Number.isInteger(costCenterId) || costCenterId < 1) {
      throw AppError.invalid('Invalid costCenterId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect}
       ${detailJoins}
       WHERE c.cost_center_id = ?
       LIMIT 1`,
      [costCenterId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost center not found.');
    }

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblCostCenterStatusHistory
       WHERE cost_center_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [costCenterId]
    );

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id, cost_center_code, cost_center_name, cost_center_type, status
       FROM tblCostCenter
       WHERE parent_cost_center_id = ?
       ORDER BY COALESCE(display_order, 9999) ASC, cost_center_name ASC`,
      [costCenterId]
    );

    sendSuccess(response, {
      ...mapRow(rows[0]),
      childCostCenters: childRows.map((row) => ({
        costCenterId: Number(row.cost_center_id),
        costCenterCode: row.cost_center_code,
        costCenterName: row.cost_center_name,
        costCenterType: row.cost_center_type,
        status: row.status,
      })),
      statusHistory: statusHistory.map((item) => ({
        historyId: Number(item.history_id),
        fromStatus: item.from_status,
        toStatus: item.to_status,
        remarks: item.remarks,
        changedBy: item.changed_by ? Number(item.changed_by) : null,
        changedAt: item.changed_at,
      })),
      expenseTransactions: [],
      incomeTransactions: [],
      accountLedger: [],
      budgetVsActual: {
        budgetAmount: mapRow(rows[0]).budgetAmount,
        actualExpense: 0,
        actualIncome: 0,
        variance: mapRow(rows[0]).budgetAmount,
      },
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
      let costCenterCode = emptyToNull(body.costCenterCode);
      if (!costCenterCode) {
        costCenterCode = await generateCostCenterCode(connection);
      }

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT cost_center_id FROM tblCostCenter WHERE cost_center_code = ? LIMIT 1`,
        [costCenterCode]
      );
      if (dup[0]) {
        throw AppError.exists('Cost center code already exists.');
      }

      const [nameDup] = await connection.query<RowDataPacket[]>(
        `SELECT cost_center_id FROM tblCostCenter WHERE LOWER(cost_center_name) = LOWER(?) LIMIT 1`,
        [validated.costCenterName]
      );
      if (nameDup[0]) {
        throw AppError.exists('Cost center name already exists.');
      }

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblCostCenter (
           cost_center_code, cost_center_name, short_name, cost_center_type, parent_cost_center_id,
           description, effective_from, effective_to, company_name, branch_id, department_id,
           reporting_manager_id, responsible_person_id, cost_center_nature,
           default_account_group_id, default_account_id, cost_category_id, cost_category_applicable,
           budget_applicable, budget_period, budget_amount, allow_budget_exceed,
           budget_exceed_limit_percent, allow_transaction_posting, require_approval,
           require_remarks, require_supporting_documents, include_in_mis_reports,
           display_order, is_system_cost_center, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          costCenterCode,
          validated.costCenterName,
          emptyToNull(body.shortName),
          validated.costCenterType,
          validated.parentCostCenterId,
          emptyToNull(body.description),
          validated.effectiveFrom,
          emptyToNull(body.effectiveTo),
          validated.companyName,
          validated.branchId,
          validated.departmentId,
          intOrNull(body.reportingManagerId),
          intOrNull(body.responsiblePersonId),
          validated.costCenterNature,
          validated.defaultAccountGroupId,
          validated.defaultAccountId,
          validated.costCategoryId,
          boolToTiny(body.costCategoryApplicable, true),
          validated.budgetApplicable,
          emptyToNull(body.budgetPeriod),
          numOrNull(body.budgetAmount),
          boolToTiny(body.allowBudgetExceed, false),
          numOrNull(body.budgetExceedLimitPercent),
          boolToTiny(body.allowTransactionPosting, true),
          boolToTiny(body.requireApproval, false),
          boolToTiny(body.requireRemarks, false),
          boolToTiny(body.requireSupportingDocuments, false),
          boolToTiny(body.includeInMisReports, true),
          intOrNull(body.displayOrder),
          boolToTiny(body.isSystemCostCenter, false),
          validated.status,
          request.user?.userId ?? null,
        ]
      );

      const costCenterId = Number(result.insertId);
      await writeStatusHistory(
        connection,
        costCenterId,
        null,
        validated.status,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { costCenterId, costCenterCode }, 'Cost center created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:costCenterId',
  asyncHandler(async (request, response) => {
    const costCenterId = Number(request.params.costCenterId);
    if (!Number.isInteger(costCenterId) || costCenterId < 1) {
      throw AppError.invalid('Invalid costCenterId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblCostCenter WHERE cost_center_id = ? LIMIT 1`,
      [costCenterId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Cost center not found.');
    }
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;
    const validated = await validatePayload(body, existing);

    if (validated.parentCostCenterId === costCenterId) {
      throw AppError.validation('A cost center cannot be its own parent.');
    }

    const costCenterCode = emptyToNull(body.costCenterCode) ?? existing.cost_center_code;
    if (costCenterCode !== existing.cost_center_code) {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT cost_center_id FROM tblCostCenter
         WHERE cost_center_code = ? AND cost_center_id <> ? LIMIT 1`,
        [costCenterCode, costCenterId]
      );
      if (dup[0]) {
        throw AppError.exists('Cost center code already exists.');
      }
    }

    const [nameDup] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id FROM tblCostCenter
       WHERE LOWER(cost_center_name) = LOWER(?) AND cost_center_id <> ? LIMIT 1`,
      [validated.costCenterName, costCenterId]
    );
    if (nameDup[0]) {
      throw AppError.exists('Cost center name already exists.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCenter
         SET cost_center_code = ?,
             cost_center_name = ?,
             short_name = ?,
             cost_center_type = ?,
             parent_cost_center_id = ?,
             description = ?,
             effective_from = ?,
             effective_to = ?,
             company_name = ?,
             branch_id = ?,
             department_id = ?,
             reporting_manager_id = ?,
             responsible_person_id = ?,
             cost_center_nature = ?,
             default_account_group_id = ?,
             default_account_id = ?,
             cost_category_id = ?,
             cost_category_applicable = ?,
             budget_applicable = ?,
             budget_period = ?,
             budget_amount = ?,
             allow_budget_exceed = ?,
             budget_exceed_limit_percent = ?,
             allow_transaction_posting = ?,
             require_approval = ?,
             require_remarks = ?,
             require_supporting_documents = ?,
             include_in_mis_reports = ?,
             display_order = ?,
             status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE cost_center_id = ?`,
        [
          costCenterCode,
          validated.costCenterName,
          emptyToNull(body.shortName),
          validated.costCenterType,
          validated.parentCostCenterId,
          emptyToNull(body.description),
          validated.effectiveFrom,
          emptyToNull(body.effectiveTo),
          validated.companyName,
          validated.branchId,
          validated.departmentId,
          intOrNull(body.reportingManagerId),
          intOrNull(body.responsiblePersonId),
          validated.costCenterNature,
          validated.defaultAccountGroupId,
          validated.defaultAccountId,
          validated.costCategoryId,
          boolToTiny(body.costCategoryApplicable, true),
          validated.budgetApplicable,
          emptyToNull(body.budgetPeriod) ?? existing.budget_period,
          numOrNull(body.budgetAmount) ?? existing.budget_amount,
          boolToTiny(body.allowBudgetExceed, false),
          numOrNull(body.budgetExceedLimitPercent),
          boolToTiny(body.allowTransactionPosting, true),
          boolToTiny(body.requireApproval, false),
          boolToTiny(body.requireRemarks, false),
          boolToTiny(body.requireSupportingDocuments, false),
          boolToTiny(body.includeInMisReports, true),
          intOrNull(body.displayOrder),
          validated.status,
          costCenterId,
        ]
      );

      await writeStatusHistory(
        connection,
        costCenterId,
        existing.status,
        validated.status,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { costCenterId }, 'Cost center updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:costCenterId/status',
  asyncHandler(async (request, response) => {
    const costCenterId = Number(request.params.costCenterId);
    if (!Number.isInteger(costCenterId) || costCenterId < 1) {
      throw AppError.invalid('Invalid costCenterId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id, status, is_system_cost_center FROM tblCostCenter
       WHERE cost_center_id = ? LIMIT 1`,
      [costCenterId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost center not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    if (nextStatus === 'Inactive' && Boolean(rows[0].is_system_cost_center)) {
      throw AppError.validation('System cost centers cannot be deactivated.');
    }

    if (nextStatus === 'Inactive') {
      const [childRows] = await pool.query<RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM tblCostCenter
         WHERE parent_cost_center_id = ? AND status = 'Active'`,
        [costCenterId]
      );
      if (Number(childRows[0]?.total ?? 0) > 0) {
        throw AppError.validation(
          'Deactivate or reassign child cost centers before deactivating this cost center.'
        );
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCenter SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE cost_center_id = ?`,
        [nextStatus, costCenterId]
      );
      await writeStatusHistory(
        connection,
        costCenterId,
        rows[0].status,
        nextStatus,
        request.user?.userId ?? null,
        nextStatus === 'Inactive' ? 'Cost center deactivated' : 'Cost center activated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { costCenterId, status: nextStatus },
        nextStatus === 'Inactive' ? 'Cost center deactivated' : 'Cost center activated'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:costCenterId/deactivate',
  asyncHandler(async (request, response) => {
    const costCenterId = Number(request.params.costCenterId);
    if (!Number.isInteger(costCenterId) || costCenterId < 1) {
      throw AppError.invalid('Invalid costCenterId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id, status, is_system_cost_center FROM tblCostCenter
       WHERE cost_center_id = ? LIMIT 1`,
      [costCenterId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost center not found.');
    }
    if (Boolean(rows[0].is_system_cost_center)) {
      throw AppError.validation('System cost centers cannot be deactivated.');
    }

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblCostCenter
       WHERE parent_cost_center_id = ? AND status = 'Active'`,
      [costCenterId]
    );
    if (Number(childRows[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Deactivate or reassign child cost centers before deactivating this cost center.'
      );
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCenter SET status = 'Inactive', updated_at = CURRENT_TIMESTAMP WHERE cost_center_id = ?`,
        [costCenterId]
      );
      await writeStatusHistory(
        connection,
        costCenterId,
        rows[0].status,
        'Inactive',
        request.user?.userId ?? null,
        'Cost center deactivated'
      );
      await connection.commit();
      sendSuccess(response, { costCenterId, status: 'Inactive' }, 'Cost center deactivated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:costCenterId/activate',
  asyncHandler(async (request, response) => {
    const costCenterId = Number(request.params.costCenterId);
    if (!Number.isInteger(costCenterId) || costCenterId < 1) {
      throw AppError.invalid('Invalid costCenterId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id, status FROM tblCostCenter WHERE cost_center_id = ? LIMIT 1`,
      [costCenterId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost center not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblCostCenter SET status = 'Active', updated_at = CURRENT_TIMESTAMP WHERE cost_center_id = ?`,
        [costCenterId]
      );
      await writeStatusHistory(
        connection,
        costCenterId,
        rows[0].status,
        'Active',
        request.user?.userId ?? null,
        'Cost center activated'
      );
      await connection.commit();
      sendSuccess(response, { costCenterId, status: 'Active' }, 'Cost center activated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:costCenterId',
  asyncHandler(async (request, response) => {
    const costCenterId = Number(request.params.costCenterId);
    if (!Number.isInteger(costCenterId) || costCenterId < 1) {
      throw AppError.invalid('Invalid costCenterId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id, is_system_cost_center FROM tblCostCenter WHERE cost_center_id = ? LIMIT 1`,
      [costCenterId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Cost center not found.');
    }
    if (Boolean(rows[0].is_system_cost_center)) {
      throw AppError.validation('System cost centers cannot be deleted.');
    }

    const [childRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblCostCenter WHERE parent_cost_center_id = ?`,
      [costCenterId]
    );
    if (Number(childRows[0]?.total ?? 0) > 0) {
      throw AppError.validation('Delete or reassign child cost centers before deleting.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`DELETE FROM tblCostCenterStatusHistory WHERE cost_center_id = ?`, [
        costCenterId,
      ]);
      await connection.query(`DELETE FROM tblCostCenter WHERE cost_center_id = ?`, [costCenterId]);
      await connection.commit();
      sendSuccess(response, { costCenterId }, 'Cost center deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
