/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the scope metadata for the shared access scope.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';

/*
 * This function is used to define the TableScope type.
*/
export type TableScope = {
  /** actual table name */
  table: string;
  /** column holding the company, when the table is company scoped */
  companyCol: string | null;
  /** column holding the branch, when the table is branch scoped */
  branchCol: string | null;
  /** rows with a NULL branch are shared by every branch of the company (masters) */
  sharedWhenNoBranch: boolean;
  /** custom branch predicate (ef is the table alias, already quoted) when a plain column is not enough */
  branchSql: ((ref: string, branchId: number) => string) | null;
};

/** Catalog / auth tables that are not tied to one company. */
const NO_COMPANY_SCOPE = new Set(['tblpermission', 'tbltoken']);

/** Tables that have a branch_id column but must stay visible to the whole company (none today). */
const NO_BRANCH_SCOPE = new Set<string>();

/** Master tables where a NULL branch means "available to every branch". */
const SHARED_MASTERS = new Set([
  'tblaccount',
  'tblaccountgroup',
  'tblcostcenter',
  'tblarea',
  'tblroute',
  'tblplacearea',
  'tblplaceroute',
  'tbladvocate',
  'tblcourt',
]);

/** Primary tables that only carry the camelCase standard branchId column. */
const CAMEL_BRANCH_TABLES = new Set([
  'tblemployeeattendance',
  'tblleaveapplication',
  'tblsupportticket',
  'tblsupportticketreply',
]);

/** Tables whose branch is resolved through another table. */
const CUSTOM_BRANCH_SQL: Record<string, (ref: string, branchId: number) => string> = {
  tblagent: (ref, branchId) =>
    `EXISTS (SELECT 1 FROM tblAgentBranchAssignment aba WHERE aba.agent_id = ${ref}.agent_id AND aba.branch_id = ${branchId})`,
};

/** Tables whose branch column is not called branch_id. */
const CUSTOM_BRANCH_COLUMN: Record<string, string> = {
  tbluser: 'branchID',
  tblbranch: 'branchID',
};

let metadata = new Map<string, TableScope>();

/*
 * This function is used to define the getTableScope type.
*/
export const getTableScope = (table: string): TableScope | undefined => metadata.get(table.toLowerCase());

/*
 * This function is used to define the loadScopeMetadata type.
*/
export const loadScopeMetadata = async (pool: Pool): Promise<Map<string, TableScope>> => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT c.TABLE_NAME AS tableName, c.COLUMN_NAME AS columnName
     FROM information_schema.COLUMNS c
     JOIN information_schema.TABLES t
       ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
     WHERE c.TABLE_SCHEMA = DATABASE()`
  );

  const columns = new Map<string, Map<string, string>>();
  const names = new Map<string, string>();
  for (const row of rows) {
    const table = String(row.tableName);
    const key = table.toLowerCase();
    names.set(key, table);
    if (!columns.has(key)) columns.set(key, new Map());
    columns.get(key)!.set(String(row.columnName).toLowerCase(), String(row.columnName));
  }

  const next = new Map<string, TableScope>();
  for (const [key, cols] of columns) {
    const companyCol = NO_COMPANY_SCOPE.has(key) ? null : (cols.get('companyid') ?? null);
    let branchCol: string | null = null;
    if (CUSTOM_BRANCH_COLUMN[key]) {
      branchCol = cols.get(CUSTOM_BRANCH_COLUMN[key].toLowerCase()) ?? null;
    } else if (!NO_BRANCH_SCOPE.has(key)) {
      branchCol = cols.get('branch_id') ?? (CAMEL_BRANCH_TABLES.has(key) ? (cols.get('branchid') ?? null) : null);
    }
    const branchSql = CUSTOM_BRANCH_SQL[key] ?? null;
    if (!companyCol && !branchCol && !branchSql) continue;
    next.set(key, {
      table: names.get(key)!,
      companyCol,
      branchCol,
      sharedWhenNoBranch: SHARED_MASTERS.has(key),
      branchSql,
    });
  }
  metadata = next;
  return next;
};
