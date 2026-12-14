/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the dashboard routes.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();

const tableExistsCache = new Map<string, boolean>();

/*
 * This function is used to define the tableExists type.
*/
const tableExists = async (tableName: string): Promise<boolean> => {
  const cached = tableExistsCache.get(tableName);
  if (cached !== undefined) return cached;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT 1 AS ok
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = ?
       LIMIT 1`,
      [tableName]
    );
    const exists = rows.length > 0;
    tableExistsCache.set(tableName, exists);
    return exists;
  } catch {
    tableExistsCache.set(tableName, false);
    return false;
  }
};

/*
 * This function is used to define the countOrZero type.
*/
const countOrZero = async (sql: string, params: Array<string | number> = []) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(sql, params);
    return Number(rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
};

const columnCache = new Map<string, Set<string>>();

/*
 * This function is used to define the columnsOf type.
*/
const columnsOf = async (tableName: string): Promise<Set<string>> => {
  const cached = columnCache.get(tableName);
  if (cached) return cached;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT COLUMN_NAME AS name
       FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [tableName]
    );
    const columns = new Set(rows.map((row) => String(row.name)));
    columnCache.set(tableName, columns);
    return columns;
  } catch {
    return new Set();
  }
};

router.use(requireAuthentication);

router.get(
  '/lookups/financial-year',
  asyncHandler(async (_request, response) => {
    if (!(await tableExists('tblFinancialYear'))) {
      sendSuccess(response, null);
      return;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, start_date, end_date, status
       FROM tblFinancialYear
       WHERE status = 'Active'
       ORDER BY start_date DESC, financial_year_id DESC
       LIMIT 1`
    );

    const row = rows[0];
    if (!row) {
      sendSuccess(response, null);
      return;
    }

    sendSuccess(response, {
      financialYearId: Number(row.financial_year_id),
      yearCode: row.year_code ?? null,
      yearName: row.year_name ?? null,
      startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
      endDate: row.end_date ? String(row.end_date).slice(0, 10) : null,
      status: row.status ?? null,
    });
  })
);

/*
 * This function is used to define the PeriodKind type.
*/
type PeriodKind = 'day' | 'week' | 'month' | 'year' | 'custom';

/*
 * This function is used to define the toDateOnly type.
*/
const toDateOnly = (value: unknown): string | null => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.trim())) return null;
  return value.trim();
};

/*
 * This function is used to define the resolvePeriodRange type.
*/
const resolvePeriodRange = (
  period: PeriodKind,
  fromInput: string | null,
  toInput: string | null
): { from: string; to: string; bucket: 'hour' | 'day' | 'week' | 'month' } => {
  const today = new Date();
  const yyyy = today.getFullYear();
  const mm = String(today.getMonth() + 1).padStart(2, '0');
  const dd = String(today.getDate()).padStart(2, '0');
  const todayStr = `${yyyy}-${mm}-${dd}`;

  if (period === 'custom') {
    const from = fromInput ?? todayStr;
    const to = toInput ?? todayStr;
    const start = new Date(`${from}T00:00:00`);
    const end = new Date(`${to}T00:00:00`);
    const days = Math.max(0, Math.round((end.getTime() - start.getTime()) / 86400000));
    const bucket = days <= 1 ? 'hour' : days <= 45 ? 'day' : days <= 180 ? 'week' : 'month';
    return { from, to, bucket };
  }

  if (period === 'day') {
    return { from: todayStr, to: todayStr, bucket: 'day' };
  }

  if (period === 'week') {
    const start = new Date(today);
    start.setDate(today.getDate() - 6);
    const from = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}-${String(start.getDate()).padStart(2, '0')}`;
    return { from, to: todayStr, bucket: 'day' };
  }

  if (period === 'year') {
    return { from: `${yyyy}-01-01`, to: todayStr, bucket: 'month' };
  }

  // month (default)
  return { from: `${yyyy}-${mm}-01`, to: todayStr, bucket: 'day' };
};

router.get(
  '/business-collection',
  asyncHandler(async (request, response) => {
    const rawPeriod = String(request.query.period ?? 'month').toLowerCase();
    const period = (
      ['day', 'week', 'month', 'year', 'custom'].includes(rawPeriod) ? rawPeriod : 'month'
    ) as PeriodKind;
    const fromInput = toDateOnly(request.query.from);
    const toInput = toDateOnly(request.query.to);
    const range = resolvePeriodRange(period, fromInput, toInput);

    const hasReceipt = await tableExists('tblReceipt');
    const hasMember = await tableExists('tblMember');
    const hasGroup = await tableExists('tblChitGroup');

    let collectionTotal = 0;
    let receiptCount = 0;
    let series: Array<{
      key: string;
      label: string;
      collection: number;
      business: number;
      receipts: number;
    }> = [];

    if (hasReceipt) {
      try {
        const [totals] = await pool.query<RowDataPacket[]>(
          `SELECT
             COALESCE(SUM(receipt_amount), 0) AS collection_total,
             COUNT(*) AS receipt_count
           FROM tblReceipt
           WHERE (status = 'Active' OR status IS NULL)
             AND receipt_date >= ?
             AND receipt_date < DATE_ADD(?, INTERVAL 1 DAY)`,
          [range.from, range.to]
        );
        collectionTotal = Number(totals[0]?.collection_total ?? 0);
        receiptCount = Number(totals[0]?.receipt_count ?? 0);

        let groupExpr = `DATE_FORMAT(receipt_date, '%Y-%m-%d')`;
        let labelExpr = `DATE_FORMAT(receipt_date, '%d %b')`;
        if (range.bucket === 'hour') {
          groupExpr = `DATE_FORMAT(receipt_date, '%Y-%m-%d %H:00')`;
          labelExpr = `DATE_FORMAT(receipt_date, '%H:00')`;
        } else if (range.bucket === 'week') {
          groupExpr = `DATE_FORMAT(receipt_date, '%x-W%v')`;
          labelExpr = `CONCAT('W', DATE_FORMAT(receipt_date, '%v'), ' ', DATE_FORMAT(receipt_date, '%b'))`;
        } else if (range.bucket === 'month') {
          groupExpr = `DATE_FORMAT(receipt_date, '%Y-%m')`;
          labelExpr = `DATE_FORMAT(receipt_date, '%b %Y')`;
        }

        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT
             ${groupExpr} AS bucket_key,
             ${labelExpr} AS bucket_label,
             COALESCE(SUM(receipt_amount), 0) AS collection_amount,
             COUNT(*) AS receipt_count
           FROM tblReceipt
           WHERE (status = 'Active' OR status IS NULL)
             AND receipt_date >= ?
             AND receipt_date < DATE_ADD(?, INTERVAL 1 DAY)
           GROUP BY bucket_key, bucket_label
           ORDER BY bucket_key ASC`,
          [range.from, range.to]
        );

        series = rows.map((row) => {
          const collection = Number(row.collection_amount ?? 0);
          const receipts = Number(row.receipt_count ?? 0);
          return {
            key: String(row.bucket_key ?? ''),
            label: String(row.bucket_label ?? row.bucket_key ?? ''),
            collection,
            business: collection,
            receipts,
          };
        });
      } catch {
        collectionTotal = 0;
        receiptCount = 0;
        series = [];
      }
    }

    let newMembers = 0;
    let newGroups = 0;
    if (hasMember) {
      newMembers = await countOrZero(
        `SELECT COUNT(*) AS total FROM tblMember
         WHERE DATE(COALESCE(registration_date, created_at)) >= ?
           AND DATE(COALESCE(registration_date, created_at)) <= ?`,
        [range.from, range.to]
      );
    }
    if (hasGroup) {
      newGroups = await countOrZero(
        `SELECT COUNT(*) AS total FROM tblChitGroup
         WHERE DATE(created_at) >= ? AND DATE(created_at) <= ?`,
        [range.from, range.to]
      );
    }

    const businessTotal = collectionTotal;

    sendSuccess(response, {
      period,
      from: range.from,
      to: range.to,
      bucket: range.bucket,
      collectionTotal,
      businessTotal,
      receiptCount,
      newMembers,
      newGroups,
      averageTicket: receiptCount > 0 ? collectionTotal / receiptCount : 0,
      series,
    });
  })
);

/*
 * This function is used to define the MasterEntityKey type.
*/
type MasterEntityKey =
  | 'members'
  | 'chitGroups'
  | 'enrollments'
  | 'selfChits'
  | 'guarantors'
  | 'accounts'
  | 'staff'
  | 'banks';

/*
 * This function is used to define the MasterEntitySql type.
*/
type MasterEntitySql = {
  table: string;
  from: string;
  where: string;
  activeExpr: string;
  dateExpr: string;
  branchClause: string;
  branchParamCount: number;
};

/*
 * This function is used to define the masterEntitySql type.
*/
const masterEntitySql = async (key: MasterEntityKey): Promise<MasterEntitySql | null> => {
  switch (key) {
    case 'members':
      return {
        table: 'tblMember',
        from: 'tblMember m',
        where: '1 = 1',
        activeExpr: `m.status = 'Active'`,
        dateExpr: 'COALESCE(m.registration_date, DATE(m.created_at))',
        branchClause: 'm.branch_id = ?',
        branchParamCount: 1,
      };
    case 'chitGroups':
      return {
        table: 'tblChitGroup',
        from: 'tblChitGroup g',
        where: '1 = 1',
        activeExpr: `LOWER(g.group_status) IN ('active', 'running', 'commenced')`,
        dateExpr: 'DATE(g.created_at)',
        branchClause: 'g.branch_id = ?',
        branchParamCount: 1,
      };
    case 'enrollments':
      return {
        table: 'tblChitGroupMember',
        from: 'tblChitGroupMember gm LEFT JOIN tblChitGroup g ON g.group_id = gm.group_id',
        where: '1 = 1',
        activeExpr: `LOWER(COALESCE(gm.member_status, 'active')) NOT IN ('withdrawn', 'inactive', 'removed', 'cancelled', 'closed')`,
        dateExpr: 'COALESCE(gm.enrollment_date, DATE(gm.created_at))',
        branchClause: 'g.branch_id = ?',
        branchParamCount: 1,
      };
    case 'selfChits':
      return {
        table: 'tblSelfChit',
        from: 'tblSelfChit s',
        where: '1 = 1',
        activeExpr: `s.status = 'Active'`,
        dateExpr: 'DATE(s.created_at)',
        branchClause: 's.branch_id = ?',
        branchParamCount: 1,
      };
    case 'guarantors':
      return {
        table: 'tblGuarantor',
        from: 'tblGuarantor gr',
        where: 'gr.isPublish = 1',
        activeExpr: `gr.guarantor_status = 'Active'`,
        dateExpr: 'DATE(gr.created_at)',
        branchClause: 'gr.branch_id = ?',
        branchParamCount: 1,
      };
    case 'accounts':
      return {
        table: 'tblAccount',
        from: 'tblAccount a',
        where: '1 = 1',
        activeExpr: `a.status = 'Active'`,
        dateExpr: 'DATE(a.created_at)',
        branchClause: '(a.branch_id = ? OR a.branch_id IS NULL)',
        branchParamCount: 1,
      };
    case 'staff': {
      const userColumns = await columnsOf('tblUser');
      const createdColumn = ['CreatedAt', 'created_at', 'createdAt', 'CreatedOn'].find((column) =>
        userColumns.has(column)
      );
      return {
        table: 'tblUser',
        from: 'tblUser u LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId',
        where: `u.isPublish = 1 AND (u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`,
        activeExpr: `COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) = 'Active'`,
        dateExpr: createdColumn
          ? `COALESCE(o.joiningDate, DATE(u.${createdColumn}))`
          : 'o.joiningDate',
        branchClause: 'u.branchID = ?',
        branchParamCount: 1,
      };
    }
    case 'banks':
      return {
        table: 'tblBank',
        from: 'tblBank b',
        where: 'b.isPublish = 1',
        activeExpr: `b.status = 'Active'`,
        dateExpr: 'COALESCE(b.account_opening_date, DATE(b.created_at))',
        branchClause: `(b.branch_scope = 'All Branches' OR b.default_branch_id = ? OR EXISTS (
          SELECT 1 FROM tblBankBranchMapping bm WHERE bm.bank_id = b.bank_id AND bm.branch_id = ?))`,
        branchParamCount: 2,
      };
    default:
      return null;
  }
};

const MASTER_ENTITIES: MasterEntityKey[] = [
  'members',
  'chitGroups',
  'enrollments',
  'selfChits',
  'guarantors',
  'accounts',
  'staff',
  'banks',
];

/*
 * This function is used to define the isoDate type.
*/
const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/*
 * This function is used to define the buildBuckets type.
*/
const buildBuckets = (from: string, to: string) => {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  const days = Math.round((end.getTime() - start.getTime()) / 86400000);
  const bucket: 'day' | 'week' | 'month' = days <= 31 ? 'day' : days <= 180 ? 'week' : 'month';
  const keys: Array<{ key: string; label: string }> = [];
  const cursor = new Date(start);
  if (bucket === 'week') {
    cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
  } else if (bucket === 'month') {
    cursor.setDate(1);
  }
  while (cursor <= end && keys.length < 400) {
    if (bucket === 'month') {
      keys.push({
        key: isoDate(cursor).slice(0, 7),
        label: cursor.toLocaleString('en-IN', { month: 'short', year: '2-digit' }),
      });
      cursor.setMonth(cursor.getMonth() + 1);
    } else {
      keys.push({
        key: isoDate(cursor),
        label: cursor.toLocaleString('en-IN', { day: '2-digit', month: 'short' }),
      });
      cursor.setDate(cursor.getDate() + (bucket === 'week' ? 7 : 1));
    }
  }
  const keyExpr = (dateExpr: string) =>
    bucket === 'month'
      ? `DATE_FORMAT(${dateExpr}, '%Y-%m')`
      : bucket === 'week'
        ? `DATE_FORMAT(DATE_SUB(${dateExpr}, INTERVAL WEEKDAY(${dateExpr}) DAY), '%Y-%m-%d')`
        : `DATE_FORMAT(${dateExpr}, '%Y-%m-%d')`;
  return { bucket, keys, keyExpr };
};

router.get(
  '/masters',
  asyncHandler(async (request, response) => {
    const today = isoDate(new Date());
    const toInput = toDateOnly(request.query.to) ?? today;
    const fromInput = toDateOnly(request.query.from) ?? `${toInput.slice(0, 7)}-01`;
    const [from, to] = fromInput <= toInput ? [fromInput, toInput] : [toInput, fromInput];
    const branchId = Number(request.query.branchId) > 0 ? Number(request.query.branchId) : null;

    const cards: Record<
      MasterEntityKey,
      { total: number; active: number; inactive: number; newInPeriod: number }
    > = {} as never;
    const scoped = new Map<MasterEntityKey, { sql: MasterEntitySql; where: string; params: Array<string | number> }>();

    for (const key of MASTER_ENTITIES) {
      cards[key] = { total: 0, active: 0, inactive: 0, newInPeriod: 0 };
      const sql = await masterEntitySql(key);
      if (!sql || !(await tableExists(sql.table))) continue;
      const filters = [sql.where, `(${sql.dateExpr} IS NULL OR ${sql.dateExpr} <= ?)`];
      const params: Array<string | number> = [to];
      if (branchId) {
        filters.push(sql.branchClause);
        for (let i = 0; i < sql.branchParamCount; i += 1) params.push(branchId);
      }
      const where = filters.join(' AND ');
      scoped.set(key, { sql, where, params });
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS total,
                  COALESCE(SUM(CASE WHEN ${sql.activeExpr} THEN 1 ELSE 0 END), 0) AS active,
                  COALESCE(SUM(CASE WHEN ${sql.dateExpr} >= ? THEN 1 ELSE 0 END), 0) AS new_in_period
           FROM ${sql.from}
           WHERE ${where}`,
          [from, ...params]
        );
        const total = Number(rows[0]?.total ?? 0);
        const active = Number(rows[0]?.active ?? 0);
        cards[key] = {
          total,
          active,
          inactive: Math.max(0, total - active),
          newInPeriod: Number(rows[0]?.new_in_period ?? 0),
        };
      } catch {
        // Leave zeros when a table is missing expected columns.
      }
    }

    const { bucket, keys, keyExpr } = buildBuckets(from, to);
    const trendSeries: Array<'members' | 'enrollments' | 'guarantors'> = [
      'members',
      'enrollments',
      'guarantors',
    ];
    const trendMap = new Map(
      keys.map((item) => [item.key, { ...item, members: 0, enrollments: 0, guarantors: 0 }])
    );
    for (const key of trendSeries) {
      const entry = scoped.get(key);
      if (!entry) continue;
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT ${keyExpr(entry.sql.dateExpr)} AS bucket_key, COUNT(*) AS total
           FROM ${entry.sql.from}
           WHERE ${entry.where} AND ${entry.sql.dateExpr} >= ?
           GROUP BY bucket_key`,
          [...entry.params, from]
        );
        for (const row of rows) {
          const point = trendMap.get(String(row.bucket_key));
          if (point) point[key] = Number(row.total ?? 0);
        }
      } catch {
        // Trend stays at zero for this series.
      }
    }

    const statusBreakdown = async (key: MasterEntityKey, statusExpr: string) => {
      const entry = scoped.get(key);
      if (!entry) return [];
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COALESCE(NULLIF(TRIM(${statusExpr}), ''), 'Unknown') AS status, COUNT(*) AS count
           FROM ${entry.sql.from}
           WHERE ${entry.where}
           GROUP BY status
           ORDER BY count DESC, status ASC`,
          entry.params
        );
        return rows.map((row) => ({ status: String(row.status), count: Number(row.count ?? 0) }));
      } catch {
        return [];
      }
    };

    const groupsByStatus = await statusBreakdown('chitGroups', 'g.group_status');
    const enrollmentsByApproval = await statusBreakdown('enrollments', 'gm.approval_status');
    const guarantorsByVerification = await statusBreakdown('guarantors', 'gr.verification_status');

    let branchSummary: Array<{
      branchId: number;
      branchName: string;
      members: number;
      chitGroups: number;
      enrollments: number;
      staff: number;
    }> = [];
    try {
      const branchParams: Array<string | number> = [to, to, to, to];
      const branchFilter = branchId ? 'AND b.branchID = ?' : '';
      if (branchId) branchParams.push(branchId);
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT b.branchID AS branch_id,
                b.branchName AS branch_name,
                (SELECT COUNT(*) FROM tblMember m
                  WHERE m.branch_id = b.branchID
                    AND COALESCE(m.registration_date, DATE(m.created_at)) <= ?) AS members,
                (SELECT COUNT(*) FROM tblChitGroup g
                  WHERE g.branch_id = b.branchID
                    AND DATE(g.created_at) <= ?) AS chit_groups,
                (SELECT COUNT(*) FROM tblChitGroupMember gm
                  JOIN tblChitGroup g2 ON g2.group_id = gm.group_id
                  WHERE g2.branch_id = b.branchID
                    AND COALESCE(gm.enrollment_date, DATE(gm.created_at)) <= ?) AS enrollments,
                (SELECT COUNT(*) FROM tblUser u
                  LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
                  WHERE u.branchID = b.branchID AND u.isPublish = 1
                    AND (u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)
                    AND (o.joiningDate IS NULL OR o.joiningDate <= ?)) AS staff
         FROM tblBranch b
         WHERE 1 = 1 ${branchFilter}
         ORDER BY b.branchName ASC`,
        branchParams
      );
      branchSummary = rows.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: String(row.branch_name ?? `Branch ${row.branch_id}`),
        members: Number(row.members ?? 0),
        chitGroups: Number(row.chit_groups ?? 0),
        enrollments: Number(row.enrollments ?? 0),
        staff: Number(row.staff ?? 0),
      }));
    } catch {
      branchSummary = [];
    }

    sendSuccess(response, {
      from,
      to,
      branchId,
      bucket,
      cards,
      trend: Array.from(trendMap.values()),
      groupsByStatus,
      enrollmentsByApproval,
      guarantorsByVerification,
      branchSummary,
    });
  })
);

/*
 * This function is used to define the TxnFlow type.
*/
type TxnFlow = 'in' | 'out' | 'none';

/*
 * This function is used to define the TxnSource type.
*/
type TxnSource = {
  key: string;
  table: string;
  from: string;
  where: string;
  date: string;
  amount: string;
  branch: string;
  group: string | null;
  flow: TxnFlow;
  requires: string[];
  typeExpr: string;
  refExpr: string;
  partyExpr: string;
  createdExpr: string;
  pathFor: (type: string) => string;
};

const RECEIPT_TYPE_LABEL = `CASE COALESCE(NULLIF(r.receipt_type, ''), 'Member')
  WHEN 'Daily' THEN 'Daily Receipt'
  WHEN 'DailyAdj' THEN 'Daily Adj Receipt'
  WHEN 'Weekly' THEN 'Weekly Receipt'
  WHEN 'SelfChit' THEN 'Self Chit Receipt'
  WHEN 'Advance' THEN 'Advance Receipt'
  ELSE 'Member Receipt' END`;

const ALL_RECEIPTS_WHERE = `COALESCE(r.status, 'Active') <> 'Cancelled'`;

const RECEIPT_LIST_PATHS: Record<string, string> = {
  'Daily Receipt': '/transactions/members/daily-receipt-entry-list',
  'Daily Adj Receipt': '/transactions/members/daily-adj-receipt-entry-list',
  'Weekly Receipt': '/transactions/members/weekly-receipt-entry-list',
  'Self Chit Receipt': '/transactions/members/self-chit-receipt-entry-list',
  'Advance Receipt': '/transactions/members/advance-receipt-entry-list',
  'Member Receipt': '/transactions/members/member-receipt-entry-list',
};

const VOUCHER_TYPE_LABEL = `CASE v.voucher_type
  WHEN 'CashReceipt' THEN 'Cash Receipt'
  WHEN 'CashPayment' THEN 'Cash Payment'
  WHEN 'PettyCashReceipt' THEN 'Petty Cash Receipt'
  WHEN 'PettyCashPayment' THEN 'Petty Cash Payment'
  WHEN 'BankDeposit' THEN 'Bank Deposit'
  WHEN 'BankPayment' THEN 'Bank Payment'
  WHEN 'Journal' THEN 'Journal'
  ELSE v.voucher_type END`;

const VOUCHER_LIST_PATHS: Record<string, string> = {
  'Cash Receipt': '/transactions/accounts/cash-receipts-list',
  'Cash Payment': '/transactions/accounts/cash-payments-list',
  'Petty Cash Receipt': '/transactions/accounts/petty-cash-receipts-list',
  'Petty Cash Payment': '/transactions/accounts/petty-cash-payments-list',
  'Bank Deposit': '/transactions/accounts/bank-deposit-entry-list',
  'Bank Payment': '/transactions/accounts/bank-payments-list',
  Journal: '/transactions/accounts/journal-voucher-list',
};

/*
 * This function is used to define the seriesRef type.
*/
const seriesRef = (alias: string, series: string, no: string) =>
  `CONCAT_WS('/', NULLIF(${alias}.${series}, ''), ${alias}.${no})`;

/*
 * This function is used to define the paymentSource type.
*/
const paymentSource = (
  key: string,
  table: string,
  alias: string,
  typeLabel: string,
  partyColumn: string,
  path: string
): TxnSource => ({
  key,
  table,
  from: `${table} ${alias}`,
  where: `COALESCE(${alias}.status, 'Active') <> 'Cancelled'`,
  date: `${alias}.payment_date`,
  amount: `${alias}.amount`,
  branch: `${alias}.branch_id`,
  group: null,
  flow: 'out',
  requires: ['payment_date', 'amount', 'branch_id', 'status', 'payment_series', 'payment_no', partyColumn],
  typeExpr: `'${typeLabel}'`,
  refExpr: seriesRef(alias, 'payment_series', 'payment_no'),
  partyExpr: `${alias}.${partyColumn}`,
  createdExpr: `${alias}.created_at`,
  pathFor: () => path,
});

/*
 * This function is used to define the buildTxnSources type.
*/
const buildTxnSources = (withGroupJoin: boolean): TxnSource[] => {
  const receiptFrom = withGroupJoin
    ? 'tblReceipt r LEFT JOIN tblChitGroup rg ON rg.group_id = r.group_id'
    : 'tblReceipt r';
  const receiptBranch = withGroupJoin ? 'COALESCE(r.branch_id, rg.branch_id)' : 'r.branch_id';
  const receiptBase: Omit<TxnSource, 'key' | 'where'> = {
    table: 'tblReceipt',
    from: receiptFrom,
    date: 'r.receipt_date',
    amount: 'r.receipt_amount',
    branch: receiptBranch,
    group: 'r.group_id',
    flow: 'in',
    requires: ['receipt_date', 'receipt_amount', 'branch_id', 'status', 'receipt_type', 'receipt_number', 'subscriber_name', 'group_id'],
    typeExpr: RECEIPT_TYPE_LABEL,
    refExpr: 'r.receipt_number',
    partyExpr: 'r.subscriber_name',
    createdExpr: 'r.created_at',
    pathFor: (type) => RECEIPT_LIST_PATHS[type] ?? RECEIPT_LIST_PATHS['Member Receipt'],
  };
  return [
    {
      ...receiptBase,
      key: 'memberReceipts',
      where: `COALESCE(r.status, 'Active') <> 'Cancelled' AND COALESCE(r.receipt_type, 'Member') <> 'Advance'`,
    },
    {
      ...receiptBase,
      key: 'advanceReceipts',
      where: `COALESCE(r.status, 'Active') <> 'Cancelled' AND r.receipt_type = 'Advance'`,
    },
    {
      key: 'suitReceipts',
      table: 'tblSuitFileReceipt',
      from: 'tblSuitFileReceipt sr',
      where: `COALESCE(sr.status, 'Active') <> 'Cancelled'`,
      date: 'sr.receipt_date',
      amount: 'sr.receipt_amount',
      branch: 'sr.branch_id',
      group: 'sr.group_id',
      flow: 'in',
      requires: ['receipt_date', 'receipt_amount', 'branch_id', 'status', 'receipt_series', 'receipt_no', 'subscriber_name', 'group_id'],
      typeExpr: `'Suit File Receipt'`,
      refExpr: seriesRef('sr', 'receipt_series', 'receipt_no'),
      partyExpr: 'sr.subscriber_name',
      createdExpr: 'sr.created_at',
      pathFor: () => '/transactions/suite-file/suite-filed-receipt-entry-list',
    },
    {
      key: 'voucherReceipts',
      table: 'tblAccountVoucher',
      from: 'tblAccountVoucher v',
      where: `COALESCE(v.status, 'Active') <> 'Cancelled' AND v.voucher_type IN ('CashReceipt', 'PettyCashReceipt', 'BankDeposit')`,
      date: 'v.voucher_date',
      amount: 'v.grand_total',
      branch: 'v.branch_id',
      group: null,
      flow: 'in',
      requires: ['voucher_date', 'grand_total', 'branch_id', 'status', 'voucher_type', 'voucher_series', 'voucher_no', 'header_account_name'],
      typeExpr: VOUCHER_TYPE_LABEL,
      refExpr: seriesRef('v', 'voucher_series', 'voucher_no'),
      partyExpr: 'v.header_account_name',
      createdExpr: 'v.created_at',
      pathFor: (type) => VOUCHER_LIST_PATHS[type] ?? VOUCHER_LIST_PATHS['Cash Receipt'],
    },
    {
      key: 'voucherPayments',
      table: 'tblAccountVoucher',
      from: 'tblAccountVoucher v',
      where: `COALESCE(v.status, 'Active') <> 'Cancelled' AND v.voucher_type IN ('CashPayment', 'PettyCashPayment', 'BankPayment')`,
      date: 'v.voucher_date',
      amount: 'v.grand_total',
      branch: 'v.branch_id',
      group: null,
      flow: 'out',
      requires: ['voucher_date', 'grand_total', 'branch_id', 'status', 'voucher_type', 'voucher_series', 'voucher_no', 'header_account_name'],
      typeExpr: VOUCHER_TYPE_LABEL,
      refExpr: seriesRef('v', 'voucher_series', 'voucher_no'),
      partyExpr: 'v.header_account_name',
      createdExpr: 'v.created_at',
      pathFor: (type) => VOUCHER_LIST_PATHS[type] ?? VOUCHER_LIST_PATHS['Cash Payment'],
    },
    {
      key: 'journals',
      table: 'tblAccountVoucher',
      from: 'tblAccountVoucher v',
      where: `COALESCE(v.status, 'Active') <> 'Cancelled' AND v.voucher_type = 'Journal'`,
      date: 'v.voucher_date',
      amount: 'v.grand_total',
      branch: 'v.branch_id',
      group: null,
      flow: 'none',
      requires: ['voucher_date', 'grand_total', 'branch_id', 'status', 'voucher_type', 'voucher_series', 'voucher_no', 'header_account_name'],
      typeExpr: VOUCHER_TYPE_LABEL,
      refExpr: seriesRef('v', 'voucher_series', 'voucher_no'),
      partyExpr: 'v.header_account_name',
      createdExpr: 'v.created_at',
      pathFor: () => VOUCHER_LIST_PATHS.Journal,
    },
    paymentSource('bidPayments', 'tblBidPayment', 'bp', 'Bid Payment', 'paid_to', '/transactions/members/bid-payment-entry-list'),
    paymentSource('bidAdvances', 'tblBidAdvance', 'ba', 'Bid Advance', 'paid_to', '/transactions/members/bid-advance-entry-list'),
    paymentSource('subRefPayments', 'tblSubRefPayment', 'sp', 'Sub. Refund Payment', 'subscriber_name', '/transactions/members/payments-to-sub-ref-entry-list'),
    paymentSource('removalPayments', 'tblRemovalPayment', 'rp', 'Removal Payment', 'cancel_member', '/transactions/members/payments-to-member-removal-entry-list'),
    paymentSource('creditReturns', 'tblCreditBalanceReturn', 'cb', 'Credit Bal. Return', 'paid_to', '/transactions/members/credit-balance-return-entry-list'),
    paymentSource('agentCommission', 'tblAgentCommissionPayment', 'ac', 'Agent Commission', 'agent_name', '/transactions/agents/agent-commission-payment-entry-list'),
    paymentSource('agentAdvance', 'tblAgentAdvancePayment', 'aa', 'Agent Advance', 'agent_name', '/transactions/agents/agent-advance-payment-entry-list'),
    {
      key: 'auctions',
      table: 'tblAuctionEntry',
      from: 'tblAuctionEntry ae',
      where: `COALESCE(ae.status, 'Active') <> 'Cancelled'`,
      date: 'ae.auction_date',
      amount: 'ae.bid_amount',
      branch: 'ae.branch_id',
      group: 'ae.group_id',
      flow: 'none',
      requires: ['auction_date', 'bid_amount', 'branch_id', 'status', 'auction_no', 'bidder_name', 'group_id'],
      typeExpr: `'Auction'`,
      refExpr: `CONCAT('Auction #', ae.auction_no)`,
      partyExpr: 'COALESCE(NULLIF(ae.prized_subscriber_name, \'\'), ae.bidder_name)',
      createdExpr: 'ae.created_at',
      pathFor: () => '/transactions/members/auction-entry-list',
    },
    {
      key: 'penalties',
      table: 'tblPenalty',
      from: 'tblPenalty pn',
      where: `COALESCE(pn.status, 'Active') <> 'Cancelled'`,
      date: 'pn.transaction_date',
      amount: 'pn.total_amount',
      branch: 'pn.branch_id',
      group: 'pn.group_id',
      flow: 'none',
      requires: ['transaction_date', 'total_amount', 'branch_id', 'status', 'payment_series', 'payment_no', 'member_name'],
      typeExpr: `'Penalty'`,
      refExpr: seriesRef('pn', 'payment_series', 'payment_no'),
      partyExpr: 'pn.member_name',
      createdExpr: 'pn.created_at',
      pathFor: () => '/transactions/members/penalties-entry-list',
    },
  ];
};

/*
 * This function is used to define the shiftIso type.
*/
const shiftIso = (value: string, days: number) => {
  const date = new Date(`${value}T00:00:00`);
  date.setDate(date.getDate() + days);
  return isoDate(date);
};

router.get(
  '/transactions',
  asyncHandler(async (request, response) => {
    const today = isoDate(new Date());
    const toInput = toDateOnly(request.query.to) ?? today;
    const fromInput = toDateOnly(request.query.from) ?? `${toInput.slice(0, 7)}-01`;
    const [from, to] = fromInput <= toInput ? [fromInput, toInput] : [toInput, fromInput];
    const branchId = Number(request.query.branchId) > 0 ? Number(request.query.branchId) : null;

    const spanDays =
      Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000) + 1;
    const prevTo = shiftIso(from, -1);
    const prevFrom = shiftIso(prevTo, -(spanDays - 1));

    const hasGroup = await tableExists('tblChitGroup');
    const sources = new Map<string, TxnSource>();
    for (const source of buildTxnSources(hasGroup)) {
      if (!(await tableExists(source.table))) continue;
      const columns = await columnsOf(source.table);
      if (!source.requires.every((column) => columns.has(column))) continue;
      sources.set(source.key, source);
    }

    const scope = (source: TxnSource, start: string, end: string, baseWhere = source.where) => {
      const filters = [baseWhere, `${source.date} >= ?`, `${source.date} <= ?`];
      const params: Array<string | number> = [start, end];
      if (branchId) {
        filters.push(`${source.branch} = ?`);
        params.push(branchId);
      }
      return { where: filters.join(' AND '), params };
    };

    type Totals = { amount: number; count: number; prevAmount: number; prevCount: number };
    const totals = new Map<string, Totals>();
    for (const source of sources.values()) {
      const { where, params } = scope(source, prevFrom, to);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT
             COALESCE(SUM(CASE WHEN ${source.date} >= ? THEN ${source.amount} ELSE 0 END), 0) AS amount,
             COALESCE(SUM(CASE WHEN ${source.date} >= ? THEN 1 ELSE 0 END), 0) AS cnt,
             COALESCE(SUM(CASE WHEN ${source.date} < ? THEN ${source.amount} ELSE 0 END), 0) AS prev_amount,
             COALESCE(SUM(CASE WHEN ${source.date} < ? THEN 1 ELSE 0 END), 0) AS prev_cnt
           FROM ${source.from}
           WHERE ${where}`,
          [from, from, from, from, ...params]
        );
        totals.set(source.key, {
          amount: Number(rows[0]?.amount ?? 0),
          count: Number(rows[0]?.cnt ?? 0),
          prevAmount: Number(rows[0]?.prev_amount ?? 0),
          prevCount: Number(rows[0]?.prev_cnt ?? 0),
        });
      } catch {
        totals.set(source.key, { amount: 0, count: 0, prevAmount: 0, prevCount: 0 });
      }
    }

    const breakdown = async (key: string, labelExpr: string, extraWhere = '') => {
      const source = sources.get(key);
      if (!source) return [];
      const { where, params } = scope(source, from, to);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COALESCE(NULLIF(TRIM(${labelExpr}), ''), 'Unknown') AS label_key,
                  COUNT(*) AS cnt,
                  COALESCE(SUM(${source.amount}), 0) AS amount
           FROM ${source.from}
           WHERE ${where} ${extraWhere}
           GROUP BY label_key
           ORDER BY amount DESC, cnt DESC`,
          params
        );
        return rows.map((row) => ({
          status: String(row.label_key),
          count: Number(row.cnt ?? 0),
          amount: Number(row.amount ?? 0),
        }));
      } catch {
        return [];
      }
    };

    const mergeBreakdowns = (lists: Array<Array<{ status: string; count: number; amount: number }>>) => {
      const merged = new Map<string, { status: string; count: number; amount: number }>();
      for (const list of lists) {
        for (const row of list) {
          const entry = merged.get(row.status) ?? { status: row.status, count: 0, amount: 0 };
          entry.count += row.count;
          entry.amount += row.amount;
          merged.set(row.status, entry);
        }
      }
      return Array.from(merged.values()).sort((a, b) => b.amount - a.amount || b.count - a.count);
    };

    type Card = Totals & {
      available: boolean;
      split: Array<{ label: string; amount: number; count: number }>;
    };
    const combine = (keys: string[]): Card => {
      const present = keys.filter((key) => sources.has(key));
      const card: Card = { available: present.length > 0, amount: 0, count: 0, prevAmount: 0, prevCount: 0, split: [] };
      for (const key of present) {
        const t = totals.get(key);
        if (!t) continue;
        card.amount += t.amount;
        card.count += t.count;
        card.prevAmount += t.prevAmount;
        card.prevCount += t.prevCount;
      }
      return card;
    };
    const splitFrom = (rows: Array<{ status: string; count: number; amount: number }>) =>
      rows.map((row) => ({ label: row.status, amount: row.amount, count: row.count }));
    const splitByKey = (pairs: Array<[string, string]>) =>
      pairs
        .filter(([key]) => sources.has(key))
        .map(([key, label]) => ({
          label,
          amount: totals.get(key)?.amount ?? 0,
          count: totals.get(key)?.count ?? 0,
        }));

    const memberByType = await breakdown('memberReceipts', RECEIPT_TYPE_LABEL);
    const voucherReceiptsByType = await breakdown('voucherReceipts', VOUCHER_TYPE_LABEL);
    const voucherPaymentsByType = await breakdown('voucherPayments', VOUCHER_TYPE_LABEL);
    const journalsByType = await breakdown('journals', VOUCHER_TYPE_LABEL);

    const receiptModeExpr = `COALESCE(NULLIF(TRIM(r.mode), ''), NULLIF(TRIM(r.payment_mode), ''))`;
    const receiptsByMode = sources.has('memberReceipts') && (await columnsOf('tblReceipt')).has('mode')
      ? mergeBreakdowns([
          await breakdown('memberReceipts', receiptModeExpr),
          await breakdown('advanceReceipts', receiptModeExpr),
        ])
      : [];

    const chequeStatusExpr = `COALESCE(NULLIF(TRIM(r.cheque_status), ''), 'Pending')`;
    const receiptColumns = await columnsOf('tblReceipt');
    const hasReceivedCheques =
      sources.has('memberReceipts') && receiptColumns.has('cheque_number') && receiptColumns.has('cheque_status');
    const chequeWhere = `AND COALESCE(r.cheque_number, '') <> ''`;
    const receivedChequesByStatus = hasReceivedCheques
      ? mergeBreakdowns([
          await breakdown('memberReceipts', chequeStatusExpr, chequeWhere),
          await breakdown('advanceReceipts', chequeStatusExpr, chequeWhere),
        ])
      : [];

    let issuedChequesByStatus: Array<{ status: string; count: number; amount: number }> = [];
    let hasIssuedCheques = false;
    if (await tableExists('tblIssuedCheque')) {
      const issuedColumns = await columnsOf('tblIssuedCheque');
      hasIssuedCheques = ['cheque_status', 'cheque_date', 'amount', 'record_status', 'branch_id'].every((c) =>
        issuedColumns.has(c)
      );
      if (hasIssuedCheques) {
        try {
          const params: Array<string | number> = [from, to];
          if (branchId) params.push(branchId);
          const [rows] = await pool.query<RowDataPacket[]>(
            `SELECT COALESCE(NULLIF(TRIM(c.cheque_status), ''), 'To be deposited') AS label_key,
                    COUNT(*) AS cnt,
                    COALESCE(SUM(c.amount), 0) AS amount
             FROM tblIssuedCheque c
             WHERE c.record_status = 'Active'
               AND COALESCE(c.cheque_date, DATE(c.created_at)) >= ?
               AND COALESCE(c.cheque_date, DATE(c.created_at)) <= ?
               ${branchId ? 'AND c.branch_id = ?' : ''}
             GROUP BY label_key
             ORDER BY amount DESC`,
            params
          );
          issuedChequesByStatus = rows.map((row) => ({
            status: String(row.label_key),
            count: Number(row.cnt ?? 0),
            amount: Number(row.amount ?? 0),
          }));
        } catch {
          issuedChequesByStatus = [];
        }
      }
    }

    const isClearedCheque = (status: string) => /honou?r|clear/i.test(status) && !/dis/i.test(status);
    const isReturnedCheque = (status: string) => /return|bounce|dishon|dis honou?r|stop/i.test(status);
    const chequeCard: Card = {
      available: hasReceivedCheques,
      amount: receivedChequesByStatus.reduce((sum, row) => sum + row.amount, 0),
      count: receivedChequesByStatus.reduce((sum, row) => sum + row.count, 0),
      prevAmount: 0,
      prevCount: 0,
      split: [
        { label: 'Cleared', rows: receivedChequesByStatus.filter((row) => isClearedCheque(row.status)) },
        { label: 'Returned', rows: receivedChequesByStatus.filter((row) => isReturnedCheque(row.status)) },
        {
          label: 'Pending',
          rows: receivedChequesByStatus.filter((row) => !isClearedCheque(row.status) && !isReturnedCheque(row.status)),
        },
      ].map((group) => ({
        label: group.label,
        amount: group.rows.reduce((sum, row) => sum + row.amount, 0),
        count: group.rows.reduce((sum, row) => sum + row.count, 0),
      })),
    };
    if (hasReceivedCheques) {
      const source = sources.get('memberReceipts')!;
      const { where, params } = scope(source, prevFrom, prevTo, ALL_RECEIPTS_WHERE);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COUNT(*) AS cnt, COALESCE(SUM(r.receipt_amount), 0) AS amount
           FROM ${source.from}
           WHERE ${where} ${chequeWhere}`,
          params
        );
        chequeCard.prevAmount = Number(rows[0]?.amount ?? 0);
        chequeCard.prevCount = Number(rows[0]?.cnt ?? 0);
      } catch {
        // Previous-period comparison stays at zero.
      }
    }

    let auctionCard = combine(['auctions']);
    if (sources.has('auctions')) {
      const { where, params } = scope(sources.get('auctions')!, from, to);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COALESCE(SUM(ae.dividend), 0) AS dividend,
                  COALESCE(SUM(ae.company_commission), 0) AS commission
           FROM ${sources.get('auctions')!.from}
           WHERE ${where}`,
          params
        );
        auctionCard = {
          ...auctionCard,
          split: [
            { label: 'Dividend', amount: Number(rows[0]?.dividend ?? 0), count: 0 },
            { label: 'Commission', amount: Number(rows[0]?.commission ?? 0), count: 0 },
          ],
        };
      } catch {
        // Auction split stays empty.
      }
    }

    const cards: Record<string, Card> = {
      memberCollection: { ...combine(['memberReceipts']), split: splitFrom(memberByType) },
      advanceReceipts: { ...combine(['advanceReceipts']), split: [] },
      auctions: auctionCard,
      bidPayments: {
        ...combine(['bidPayments', 'bidAdvances']),
        split: splitByKey([
          ['bidPayments', 'Bid Payments'],
          ['bidAdvances', 'Bid Advances'],
        ]),
      },
      refunds: {
        ...combine(['subRefPayments', 'removalPayments', 'creditReturns']),
        split: splitByKey([
          ['subRefPayments', 'Sub. Refund'],
          ['removalPayments', 'Removal'],
          ['creditReturns', 'Credit Return'],
        ]),
      },
      agentPayouts: {
        ...combine(['agentCommission', 'agentAdvance']),
        split: splitByKey([
          ['agentCommission', 'Commission'],
          ['agentAdvance', 'Advance'],
        ]),
      },
      accountReceipts: { ...combine(['voucherReceipts']), split: splitFrom(voucherReceiptsByType) },
      accountPayments: { ...combine(['voucherPayments']), split: splitFrom(voucherPaymentsByType) },
      chequesReceived: chequeCard,
      penalties: { ...combine(['penalties']), split: [] },
    };

    const { bucket, keys, keyExpr } = buildBuckets(from, to);
    const trendMap = new Map(keys.map((item) => [item.key, { ...item, collection: 0, payments: 0 }]));
    const inflowSources = Array.from(sources.values()).filter((source) => source.flow === 'in');
    const outflowSources = Array.from(sources.values()).filter((source) => source.flow === 'out');
    for (const source of [...inflowSources, ...outflowSources]) {
      const { where, params } = scope(source, from, to);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT ${keyExpr(source.date)} AS bucket_key, COALESCE(SUM(${source.amount}), 0) AS amount
           FROM ${source.from}
           WHERE ${where}
           GROUP BY bucket_key`,
          params
        );
        for (const row of rows) {
          const point = trendMap.get(String(row.bucket_key));
          if (!point) continue;
          if (source.flow === 'in') point.collection += Number(row.amount ?? 0);
          else point.payments += Number(row.amount ?? 0);
        }
      } catch {
        // Trend stays at zero for this source.
      }
    }

    const paymentMix = [
      ...splitByKey([
        ['bidPayments', 'Bid Payments'],
        ['bidAdvances', 'Bid Advances'],
        ['subRefPayments', 'Sub. Refunds'],
        ['removalPayments', 'Removal Payments'],
        ['creditReturns', 'Credit Returns'],
        ['agentCommission', 'Agent Commission'],
        ['agentAdvance', 'Agent Advance'],
      ]),
      ...voucherPaymentsByType.map((row) => ({ label: row.status, amount: row.amount, count: row.count })),
    ]
      .filter((row) => row.amount > 0 || row.count > 0)
      .sort((a, b) => b.amount - a.amount)
      .map((row) => ({ status: row.label, count: row.count, amount: row.amount }));

    const vouchersByType = mergeBreakdowns([voucherReceiptsByType, voucherPaymentsByType, journalsByType]);

    let topGroups: Array<{
      groupId: number;
      groupCode: string | null;
      groupName: string;
      collection: number;
      receipts: number;
    }> = [];
    if (hasGroup && sources.has('memberReceipts')) {
      const source = sources.get('memberReceipts')!;
      const { where, params } = scope(source, from, to, ALL_RECEIPTS_WHERE);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COALESCE(CAST(r.group_id AS CHAR), CONCAT('name:', TRIM(r.chit_group_name))) AS group_key,
                  MAX(r.group_id) AS group_id,
                  MAX(rg.group_code) AS group_code,
                  MAX(COALESCE(rg.group_name, r.chit_group_name)) AS group_name,
                  COALESCE(SUM(r.receipt_amount), 0) AS collection,
                  COUNT(*) AS receipts
           FROM ${source.from}
           WHERE ${where}
             AND (r.group_id IS NOT NULL OR COALESCE(TRIM(r.chit_group_name), '') <> '')
           GROUP BY group_key
           ORDER BY collection DESC
           LIMIT 8`,
          params
        );
        topGroups = rows.map((row, index) => ({
          groupId: row.group_id != null ? Number(row.group_id) : -(index + 1),
          groupCode: row.group_code ? String(row.group_code) : null,
          groupName: String(row.group_name ?? row.group_code ?? `Group #${row.group_id}`),
          collection: Number(row.collection ?? 0),
          receipts: Number(row.receipts ?? 0),
        }));
      } catch {
        topGroups = [];
      }
    }

    const branchTotals = new Map<number, { collection: number; payments: number; receipts: number }>();
    for (const source of [...inflowSources, ...outflowSources]) {
      const { where, params } = scope(source, from, to);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT COALESCE(${source.branch}, 0) AS branch_key, COUNT(*) AS cnt, COALESCE(SUM(${source.amount}), 0) AS amount
           FROM ${source.from}
           WHERE ${where}
           GROUP BY branch_key`,
          params
        );
        for (const row of rows) {
          const id = Number(row.branch_key);
          const entry = branchTotals.get(id) ?? { collection: 0, payments: 0, receipts: 0 };
          if (source.flow === 'in') {
            entry.collection += Number(row.amount ?? 0);
            entry.receipts += Number(row.cnt ?? 0);
          } else {
            entry.payments += Number(row.amount ?? 0);
          }
          branchTotals.set(id, entry);
        }
      } catch {
        // Skip this source for the branch summary.
      }
    }
    let branchSummary: Array<{
      branchId: number;
      branchName: string;
      collection: number;
      payments: number;
      receipts: number;
    }> = [];
    try {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT branchID AS branch_id, branchName AS branch_name
         FROM tblBranch
         ${branchId ? 'WHERE branchID = ?' : ''}
         ORDER BY branchName ASC`,
        branchId ? [branchId] : []
      );
      branchSummary = rows.map((row) => {
        const id = Number(row.branch_id);
        const entry = branchTotals.get(id) ?? { collection: 0, payments: 0, receipts: 0 };
        return { branchId: id, branchName: String(row.branch_name ?? `Branch ${id}`), ...entry };
      });
      const unassigned = branchTotals.get(0);
      if (!branchId && unassigned && (unassigned.collection || unassigned.payments)) {
        branchSummary.push({ branchId: 0, branchName: 'Unassigned branch', ...unassigned });
      }
      branchSummary.sort((a, b) => b.collection + b.payments - (a.collection + a.payments));
    } catch {
      branchSummary = [];
    }

    type RecentRow = {
      type: string;
      flow: TxnFlow;
      refNo: string;
      date: string | null;
      party: string | null;
      amount: number;
      path: string;
      createdAt: string;
    };
    const recent: RecentRow[] = [];
    for (const source of sources.values()) {
      const { where, params } = scope(source, from, to);
      try {
        const [rows] = await pool.query<RowDataPacket[]>(
          `SELECT ${source.typeExpr} AS txn_type,
                  ${source.refExpr} AS ref_no,
                  DATE_FORMAT(${source.date}, '%Y-%m-%d') AS txn_date,
                  ${source.partyExpr} AS party,
                  ${source.amount} AS amount,
                  DATE_FORMAT(${source.createdExpr}, '%Y-%m-%d %H:%i:%s') AS created_at
           FROM ${source.from}
           WHERE ${where}
           ORDER BY ${source.date} DESC, ${source.createdExpr} DESC
           LIMIT 8`,
          params
        );
        for (const row of rows) {
          const type = String(row.txn_type ?? '');
          recent.push({
            type,
            flow: source.flow,
            refNo: String(row.ref_no ?? ''),
            date: row.txn_date ? String(row.txn_date) : null,
            party: row.party ? String(row.party) : null,
            amount: Number(row.amount ?? 0),
            path: source.pathFor(type),
            createdAt: String(row.created_at ?? ''),
          });
        }
      } catch {
        // Skip this source in recent transactions.
      }
    }
    recent.sort(
      (a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.createdAt.localeCompare(a.createdAt)
    );

    sendSuccess(response, {
      from,
      to,
      prevFrom,
      prevTo,
      branchId,
      bucket,
      cards,
      trend: Array.from(trendMap.values()),
      receiptsByMode,
      paymentMix,
      vouchersByType,
      receivedChequesByStatus,
      issuedChequesByStatus,
      topGroups,
      branchSummary,
      recent: recent.slice(0, 10).map(({ createdAt: _createdAt, ...row }) => row),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (_request, response) => {
    const hasAgent = await tableExists('tblAgent');
    const hasReceipt = await tableExists('tblReceipt');
    const hasLoginHistory = await tableExists('tblLoginHistory');
    const hasStatusHistory = await tableExists('tblChitGroupStatusHistory');
    const hasPso = await tableExists('tblPso');
    const hasCommencement = await tableExists('tblGroupCommencement');
    const hasGroupMember = await tableExists('tblChitGroupMember');

    // Members: prefer Active status (tblMember.status defaults to Active in member.routes)
    const totalMembers = await countOrZero(
      `SELECT COUNT(*) AS total FROM tblMember WHERE status = 'Active'`
    );

    const activeChitGroups = await countOrZero(
      `SELECT COUNT(*) AS total FROM tblChitGroup WHERE group_status = 'Active'`
    );
    const totalChitGroups = await countOrZero(`SELECT COUNT(*) AS total FROM tblChitGroup`);
    const totalBranches = await countOrZero(`SELECT COUNT(*) AS total FROM tblBranch`);
    const totalAgents = hasAgent
      ? await countOrZero(`SELECT COUNT(*) AS total FROM tblAgent`)
      : 0;

    const pendingPso = hasPso
      ? await countOrZero(`SELECT COUNT(*) AS total FROM tblPso WHERE pso_status = 'Pending'`)
      : 0;
    const pendingCommencements = hasCommencement
      ? await countOrZero(
          `SELECT COUNT(*) AS total FROM tblGroupCommencement WHERE status = 'Pending'`
        )
      : 0;
    const pendingSubscribers = hasGroupMember
      ? await countOrZero(
          `SELECT COUNT(*) AS total FROM tblChitGroupMember WHERE approval_status = 'Pending'`
        )
      : 0;
    const pendingApprovals = pendingPso + pendingCommencements + pendingSubscribers;

    // todayAuctions: no dedicated auction event/transaction table for daily auction runs yet
    // (only tblChitGroupAuction config exists). Keep honest empty until auction schedule posting lands.
    const todayAuctions = 0;

    // Collection KPIs from tblReceipt when available.
    let todayCollection = 0;
    let thisMonthCollection = 0;
    let lastMonthCollection = 0;
    let totalCollection = 0;
    let monthlyTrend: Array<{ month: string; label: string; amount: number }> = [];
    if (hasReceipt) {
      try {
        const [receiptRows] = await pool.query<RowDataPacket[]>(
          `SELECT
             COALESCE(SUM(CASE WHEN DATE(receipt_date) = CURDATE() THEN receipt_amount ELSE 0 END), 0) AS today_total,
             COALESCE(SUM(CASE
               WHEN receipt_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
                AND receipt_date < DATE_ADD(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 1 MONTH)
               THEN receipt_amount ELSE 0 END), 0) AS month_total,
             COALESCE(SUM(CASE
               WHEN receipt_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 MONTH), '%Y-%m-01')
                AND receipt_date < DATE_FORMAT(CURDATE(), '%Y-%m-01')
               THEN receipt_amount ELSE 0 END), 0) AS last_month_total,
             COALESCE(SUM(receipt_amount), 0) AS grand_total
           FROM tblReceipt
           WHERE status = 'Active' OR status IS NULL`
        );
        todayCollection = Number(receiptRows[0]?.today_total ?? 0);
        thisMonthCollection = Number(receiptRows[0]?.month_total ?? 0);
        lastMonthCollection = Number(receiptRows[0]?.last_month_total ?? 0);
        totalCollection = Number(receiptRows[0]?.grand_total ?? 0);
      } catch {
        todayCollection = 0;
        thisMonthCollection = 0;
        lastMonthCollection = 0;
        totalCollection = 0;
      }

      try {
        const [trendRows] = await pool.query<RowDataPacket[]>(
          `SELECT DATE_FORMAT(receipt_date, '%Y-%m') AS month_key,
                  DATE_FORMAT(receipt_date, '%b %Y') AS month_label,
                  COALESCE(SUM(receipt_amount), 0) AS amount
           FROM tblReceipt
           WHERE (status = 'Active' OR status IS NULL)
             AND receipt_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 5 MONTH), '%Y-%m-01')
           GROUP BY DATE_FORMAT(receipt_date, '%Y-%m'), DATE_FORMAT(receipt_date, '%b %Y')
           ORDER BY month_key ASC`
        );
        monthlyTrend = trendRows.map((row) => ({
          month: String(row.month_key ?? ''),
          label: String(row.month_label ?? row.month_key ?? ''),
          amount: Number(row.amount ?? 0),
        }));
      } catch {
        monthlyTrend = [];
      }
    }
    const totalOutstanding = 0;

    type ActivityItem = {
      id: string;
      type: string;
      title: string;
      detail: string | null;
      occurredAt: string | null;
    };
    const activities: ActivityItem[] = [];

    if (hasLoginHistory) {
      try {
        const [loginRows] = await pool.query<RowDataPacket[]>(
          `SELECT login_history_id, user_name, login_status, login_at, ip_address
           FROM tblLoginHistory
           ORDER BY login_at DESC
           LIMIT 10`
        );
        for (const row of loginRows) {
          activities.push({
            id: `login-${row.login_history_id}`,
            type: 'login',
            title: `${row.user_name ?? 'User'} logged in`,
            detail: [row.login_status, row.ip_address].filter(Boolean).join(' · ') || null,
            occurredAt: row.login_at ? String(row.login_at) : null,
          });
        }
      } catch {
        // ignore and fall through to other sources
      }
    }

    if (activities.length < 10 && hasStatusHistory) {
      try {
        const [statusRows] = await pool.query<RowDataPacket[]>(
          `SELECT h.history_id, h.group_id, h.from_status, h.to_status, h.remarks, h.changed_at,
                  g.group_code, g.group_name
           FROM tblChitGroupStatusHistory h
           LEFT JOIN tblChitGroup g ON g.group_id = h.group_id
           ORDER BY h.changed_at DESC, h.history_id DESC
           LIMIT ?`,
          [10 - activities.length]
        );
        for (const row of statusRows) {
          const label = row.group_code || row.group_name || `Group #${row.group_id}`;
          activities.push({
            id: `status-${row.history_id}`,
            type: 'group-status',
            title: `${label}: ${row.from_status ?? '—'} → ${row.to_status ?? '—'}`,
            detail: row.remarks ? String(row.remarks) : null,
            occurredAt: row.changed_at ? String(row.changed_at) : null,
          });
        }
      } catch {
        // ignore
      }
    }

    if (activities.length < 10) {
      try {
        const [groupRows] = await pool.query<RowDataPacket[]>(
          `SELECT group_id, group_code, group_name, group_status, updated_at, created_at
           FROM tblChitGroup
           ORDER BY COALESCE(updated_at, created_at) DESC
           LIMIT ?`,
          [10 - activities.length]
        );
        for (const row of groupRows) {
          activities.push({
            id: `group-${row.group_id}`,
            type: 'group',
            title: `${row.group_code ?? row.group_name ?? `Group #${row.group_id}`} updated`,
            detail: row.group_status ? `Status: ${row.group_status}` : null,
            occurredAt: row.updated_at
              ? String(row.updated_at)
              : row.created_at
                ? String(row.created_at)
                : null,
          });
        }
      } catch {
        // ignore
      }
    }

    activities.sort((a, b) => {
      const ta = a.occurredAt ? Date.parse(a.occurredAt) : 0;
      const tb = b.occurredAt ? Date.parse(b.occurredAt) : 0;
      return tb - ta;
    });
    const recentActivities = activities.slice(0, 10);

    let branchSummary: Array<{
      branchId: number;
      branchCode: string | null;
      branchName: string;
      memberCount: number;
      groupCount: number;
    }> = [];
    try {
      const [branchRows] = await pool.query<RowDataPacket[]>(
        `SELECT b.branchID AS branch_id,
                b.branchCode AS branch_code,
                b.branchName AS branch_name,
                (SELECT COUNT(*) FROM tblMember m
                  WHERE m.branch_id = b.branchID AND m.status = 'Active') AS member_count,
                (SELECT COUNT(*) FROM tblChitGroup g
                  WHERE g.branch_id = b.branchID) AS group_count
         FROM tblBranch b
         ORDER BY b.branchName ASC`
      );
      branchSummary = branchRows.map((row) => ({
        branchId: Number(row.branch_id),
        branchCode: row.branch_code ?? null,
        branchName: row.branch_name ?? `Branch ${row.branch_id}`,
        memberCount: Number(row.member_count ?? 0),
        groupCount: Number(row.group_count ?? 0),
      }));
    } catch {
      branchSummary = [];
    }

    let groupsByStatus: Array<{ status: string; count: number }> = [];
    try {
      const [statusRows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(group_status, 'Unknown') AS status, COUNT(*) AS count
         FROM tblChitGroup
         GROUP BY group_status
         ORDER BY count DESC, status ASC`
      );
      groupsByStatus = statusRows.map((row) => ({
        status: String(row.status ?? 'Unknown'),
        count: Number(row.count ?? 0),
      }));
    } catch {
      groupsByStatus = [];
    }

    sendSuccess(response, {
      totalMembers,
      activeChitGroups,
      totalChitGroups,
      totalBranches,
      totalAgents,
      pendingApprovals,
      todayAuctions,
      todayCollection,
      thisMonthCollection,
      lastMonthCollection,
      totalCollection,
      totalOutstanding,
      monthlyTrend,
      recentActivities,
      branchSummary,
      groupsByStatus,
    });
  })
);

export default router;
