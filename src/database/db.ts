/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file is used to initialize the database and create the tables.
 */
// import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import bcrypt from 'bcryptjs';
import { flattenPermissionSeedRows } from '../modules/access-control/permissionCatalog';
import { encryptField, lastDigits } from '../shared/fieldEncryption';
import { mysqlBaseOptions, mysqlDatabase as database } from './mysqlConfig';
import { createHrTables } from './hrSchema';
import { createStaffTables } from './staffSchema';
import { createSupportTables } from './supportSchema';
import { createScopedPool } from '../shared/accessScope/scopedPool';
import { ensureAccessScopeSchema } from '../shared/accessScope/scopeSchema';

/* Create a pool of connections to the database */
const rawPool: Pool = mysql.createPool({
  ...mysqlBaseOptions,
  database,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  multipleStatements: true,
  dateStrings: true,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10_000,
});

/* Shared pool: queries issued while a request scope is active are company/branch scoped (see shared/accessScope). */
export const pool: Pool = createScopedPool(rawPool);

/* Ensure a column exists in a table */
async function ensureColumn(table: string, column: string, definition: string): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [database, table, column]
  );
  if (Number(rows[0]?.count ?? 0) === 0) {
    try {
      await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    } catch (error: unknown) {
      // Concurrent boot / race: column may already exist
      if ((error as { code?: string })?.code !== 'ER_DUP_FIELDNAME') {
        throw error;
      }
    }
  }
}

const ENTRY_CODE_TABLES: Array<[string, string]> = [
  ['tblReceipt', 'receipt_id'],
  ['tblReceiptCancellation', 'cancellation_id'],
  ['tblSubscriptionRefund', 'refund_id'],
  ['tblSubRefPayment', 'payment_id'],
  ['tblBidOfferLetter', 'bid_offer_id'],
  ['tblAuctionEntry', 'auction_entry_id'],
  ['tblBidPayment', 'payment_id'],
  ['tblMemberRemoval', 'removal_id'],
  ['tblMemberTransfer', 'transfer_id'],
  ['tblRemovalPayment', 'payment_id'],
  ['tblBadDebitDeclaration', 'declaration_id'],
  ['tblBidAdvance', 'advance_id'],
  ['tblCreditBalanceReturn', 'return_id'],
  ['tblReallotment', 'reallotment_id'],
  ['tblPenalty', 'penalty_id'],
  ['tblSuretyFormIssue', 'issue_id'],
  ['tblSuretyFormSubmission', 'submission_id'],
  ['tblSuretyFormApproval', 'approval_id'],
  ['tblChitPledge', 'pledge_id'],
  ['tblAgentCommissionBill', 'bill_id'],
  ['tblAgentCommissionPayment', 'payment_id'],
  ['tblAgentAdvancePayment', 'payment_id'],
  ['tblAccountVoucher', 'voucher_id'],
  ['tblSuitFileExpense', 'expense_id'],
  ['tblSuitFileEpDeclaration', 'ep_id'],
  ['tblSuitFileEpAttachment', 'attachment_id'],
  ['tblSuitFileSettlement', 'settlement_id'],
  ['tblSuitFileEpClosing', 'closing_id'],
  ['tblSuitFileReceipt', 'receipt_id'],
  ['tblCourtDairy', 'dairy_id'],
  ['tblSuitFileDecree', 'decree_id'],
  ['tblIssuedCheque', 'issued_cheque_id'],
  ['tblStaffTRBookEntry', 'entry_id'],
  ['tblStaffTRBookIssue', 'issue_id'],
  ['tblReportFooter', 'footer_id'],
  ['tblLeaveApplication', 'leaveApplicationID'],
];

async function ensureEntryUniqueCodes(): Promise<void> {
  for (const [table] of ENTRY_CODE_TABLES) {
    const [tables] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS count
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [database, table]
    );
    if (Number(tables[0]?.count ?? 0) === 0) continue;
    await ensureColumn(table, 'entry_code', 'VARCHAR(40) NULL');
  }

  const { stampUniqueCode, UNIQUE_CODE_CATALOG } = await import('../shared/uniqueCode');
  for (const [entity, spec] of Object.entries(UNIQUE_CODE_CATALOG)) {
    if (spec.column !== 'entry_code') continue;
    const [tables] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS count
       FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
      [database, spec.table]
    );
    if (Number(tables[0]?.count ?? 0) === 0) continue;
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT \`${spec.idColumn}\` AS id
       FROM \`${spec.table}\`
       WHERE entry_code IS NULL OR entry_code = ''`
    );
    for (const row of rows) {
      await stampUniqueCode(entity, Number(row.id));
    }
    await ensureIndex(spec.table, `uq_${spec.table}_entry_code`, '(`entry_code`)');
  }
}

/* Ensure an index exists on a table */
async function ensureIndex(table: string, indexName: string, columnsSql: string): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?`,
    [database, table, indexName]
  );
  if (Number(rows[0]?.count ?? 0) === 0) {
    try {
      await pool.query(`ALTER TABLE \`${table}\` ADD INDEX \`${indexName}\` ${columnsSql}`);
    } catch (error: unknown) {
      const code = (error as { code?: string })?.code;
      if (code !== 'ER_DUP_KEYNAME' && code !== 'ER_DUP_INDEX') {
        throw error;
      }
    }
  }
}

/*
 * Standard row-state / audit columns on every table:
 *   isPublish = 0 → soft-deleted (never shown in the UI); isActive = active/inactive toggle.
 * Existing columns (any letter case) are left untouched; when a snake_case created_by /
 * updated_by already exists, the new camelCase column is back-filled from it once.
 */
async function ensureStandardColumns(): Promise<void> {
  const [tableRows] = await pool.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS tableName
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'`,
    [database]
  );
  const [columnRows] = await pool.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ?`,
    [database]
  );

  const columnsByTable = new Map<string, Set<string>>();
  for (const row of columnRows) {
    const table = String(row.tableName);
    if (!columnsByTable.has(table)) columnsByTable.set(table, new Set());
    columnsByTable.get(table)!.add(String(row.columnName).toLowerCase());
  }

  const standard: Array<{ column: string; definition: string; aliases: string[]; backfillFrom?: string }> = [
    { column: 'isPublish', definition: 'TINYINT(1) NOT NULL DEFAULT 1', aliases: ['ispublish', 'is_publish'] },
    { column: 'isActive', definition: 'TINYINT(1) NOT NULL DEFAULT 1', aliases: ['isactive', 'is_active'] },
    { column: 'createdBy', definition: 'BIGINT NULL', aliases: ['createdby'], backfillFrom: 'created_by' },
    { column: 'updatedBy', definition: 'BIGINT NULL', aliases: ['updatedby'], backfillFrom: 'updated_by' },
    {
      column: 'createdOn',
      definition: 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP',
      aliases: ['createdon', 'created_on', 'createdat', 'created_at'],
    },
    {
      column: 'updatedOn',
      definition: 'DATETIME NULL ON UPDATE CURRENT_TIMESTAMP',
      aliases: ['updatedon', 'updated_on', 'updatedat', 'updated_at'],
    },
    { column: 'companyId', definition: 'BIGINT NULL', aliases: ['companyid', 'company_id'] },
    { column: 'branchId', definition: 'BIGINT NULL', aliases: ['branchid', 'branch_id'] },
  ];

  for (const row of tableRows) {
    const table = String(row.tableName);
    const existing = columnsByTable.get(table) ?? new Set<string>();
    for (const item of standard) {
      if (item.aliases.some((alias) => existing.has(alias))) continue;
      try {
        await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${item.column}\` ${item.definition}`);
        if (item.backfillFrom && existing.has(item.backfillFrom)) {
          await pool.query(
            `UPDATE \`${table}\` SET \`${item.column}\` = \`${item.backfillFrom}\` WHERE \`${item.column}\` IS NULL`
          );
        }
      } catch (error: unknown) {
        if ((error as { code?: string })?.code !== 'ER_DUP_FIELDNAME') {
          console.error(`[db] Unable to add ${table}.${item.column}:`, error);
        }
      }
    }
  }
}

/* Initialize the database */
export async function initDatabase(): Promise<void> {
  const rootConn = await mysql.createConnection({ ...mysqlBaseOptions });
  try {
    await rootConn.query(`SET GLOBAL max_allowed_packet = 67108864`);
    await rootConn.query(`SET GLOBAL net_read_timeout = 120`);
    await rootConn.query(`SET GLOBAL net_write_timeout = 120`);
  } catch (error: unknown) {
    console.warn(
      '[db] Unable to raise MySQL packet/timeout limits:',
      error instanceof Error ? error.message : error
    );
  }
  await rootConn.query(
    `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await rootConn.end();

  const schemaFile = path.join(__dirname, 'schema.mysql.sql');
  if (fs.existsSync(schemaFile)) {
    await pool.query(fs.readFileSync(schemaFile, 'utf8'));
  }

  /* Extend tblUser with personal employee fields (compatible with existing auth columns) */
  const userColumns: Array<[string, string]> = [
    ['employeeCode', 'VARCHAR(40) NULL'],
    ['employeePhoto', 'VARCHAR(500) NULL'],
    ['firstName', 'VARCHAR(100) NULL'],
    ['middleName', 'VARCHAR(100) NULL'],
    ['lastName', 'VARCHAR(100) NULL'],
    ['fatherName', 'VARCHAR(100) NULL'],
    ['motherName', 'VARCHAR(100) NULL'],
    ['dateOfBirth', 'DATE NULL'],
    ['gender', 'VARCHAR(20) NULL'],
    ['maritalStatus', 'VARCHAR(30) NULL'],
    ['bloodGroup', 'VARCHAR(10) NULL'],
    ['alternatePhoneNumber', 'VARCHAR(20) NULL'],
    ['emailID', 'VARCHAR(255) NULL'],
    ['personalEmailID', 'VARCHAR(255) NULL'],
    ['addressLine1', 'VARCHAR(255) NULL'],
    ['addressLine2', 'VARCHAR(255) NULL'],
    ['country', 'VARCHAR(100) NULL'],
    ['state', 'VARCHAR(100) NULL'],
    ['district', 'VARCHAR(100) NULL'],
    ['city', 'VARCHAR(100) NULL'],
    ['pincode', 'VARCHAR(20) NULL'],
    ['emergencyContactName', 'VARCHAR(150) NULL'],
    ['emergencyContactNumber', 'VARCHAR(20) NULL'],
    ['relationship', 'VARCHAR(50) NULL'],
    ['branchID', 'INT NULL'],
    ['staff_meta', 'TEXT NULL'],
    ['signaturePhoto', 'VARCHAR(500) NULL'],
    ['fingerprintAuth', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ];

  for (const [column, definition] of userColumns) {
    await ensureColumn('tblUser', column, definition);
  }

  /* Related employee detail tables (FK to existing UserId) */
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserOfficialDetails (
      userOfficialDetailsID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      employeeID VARCHAR(40) NULL,
      employeeName VARCHAR(200) NULL,
      companyName VARCHAR(150) NULL,
      branch VARCHAR(150) NULL,
      department VARCHAR(150) NULL,
      designation VARCHAR(150) NULL,
      reportingManagerID INT NULL,
      employmentType VARCHAR(50) NULL,
      joiningDate DATE NULL,
      probationPeriod INT NULL,
      confirmationDate DATE NULL,
      workLocation VARCHAR(150) NULL,
      shiftName VARCHAR(100) NULL,
      weeklyOff VARCHAR(50) NULL,
      employeeStatus VARCHAR(30) NOT NULL DEFAULT 'Active',
      loginUsername VARCHAR(100) NULL,
      loginEmail VARCHAR(255) NULL,
      rolePermissions VARCHAR(100) NULL,
      basicSalary DECIMAL(12,2) NULL DEFAULT 0,
      hra DECIMAL(12,2) NULL DEFAULT 0,
      allowances DECIMAL(12,2) NULL DEFAULT 0,
      grossSalary DECIMAL(12,2) NULL DEFAULT 0,
      pfDeduction DECIMAL(12,2) NULL DEFAULT 0,
      esiDeduction DECIMAL(12,2) NULL DEFAULT 0,
      otherDeductions DECIMAL(12,2) NULL DEFAULT 0,
      netSalary DECIMAL(12,2) NULL DEFAULT 0,
      salaryPaymentMode VARCHAR(50) NULL,
      salaryEffectiveDate DATE NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_official_user (userID),
      INDEX idx_official_department (department),
      INDEX idx_official_status (employeeStatus)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  /* Create tblUserEducationDetails table */
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserEducationDetails (
      userEducationDetailsID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      highestQualification VARCHAR(100) NULL,
      degreeCourseName VARCHAR(150) NULL,
      specialization VARCHAR(150) NULL,
      institutionName VARCHAR(200) NULL,
      universityBoard VARCHAR(200) NULL,
      yearOfPassing VARCHAR(10) NULL,
      percentageCgpa DECIMAL(6,2) NULL,
      educationType VARCHAR(50) NULL,
      certificateFile VARCHAR(500) NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_education_user (userID)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  /* Create tblUserExperienceDetails table */
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserExperienceDetails (
      userExperienceDetailsID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      isFresher TINYINT(1) NOT NULL DEFAULT 0,
      previousCompanyName VARCHAR(200) NULL,
      previousDesignation VARCHAR(150) NULL,
      previousDepartment VARCHAR(150) NULL,
      employmentType VARCHAR(50) NULL,
      joiningDate DATE NULL,
      relievingDate DATE NULL,
      previousSalary DECIMAL(12,2) NULL,
      lastDrawnSalary DECIMAL(12,2) NULL,
      totalExperience VARCHAR(50) NULL,
      reasonForLeaving TEXT NULL,
      previousCompanyHrName VARCHAR(150) NULL,
      previousCompanyContact VARCHAR(20) NULL,
      experienceLetterFile VARCHAR(500) NULL,
      relievingLetterFile VARCHAR(500) NULL,
      sortOrder INT NOT NULL DEFAULT 0,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_experience_user (userID)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  /* Create tblUserKycDetails table */
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserKycDetails (
      userKycDetailsID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      aadhaarNumber VARCHAR(64) NULL,
      panNumber VARCHAR(20) NULL,
      voterId VARCHAR(40) NULL,
      passportNumber VARCHAR(40) NULL,
      drivingLicenceNumber VARCHAR(40) NULL,
      aadhaarVerificationStatus VARCHAR(20) NOT NULL DEFAULT 'Pending',
      panVerificationStatus VARCHAR(20) NOT NULL DEFAULT 'Pending',
      kycVerifiedBy INT NULL,
      kycVerifiedDate DATE NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_kyc_user (userID)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserDocumentDetails (
      userDocumentDetailsID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      documentName VARCHAR(150) NOT NULL,
      documentType VARCHAR(100) NULL,
      documentNumber VARCHAR(100) NULL,
      filePath VARCHAR(500) NULL,
      uploadDate DATE NULL,
      expiryDate DATE NULL,
      verificationStatus VARCHAR(30) NOT NULL DEFAULT 'Pending',
      verifiedBy INT NULL,
      remarks TEXT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_document_user (userID),
      INDEX idx_document_type (documentType)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBranch (
      branchID INT AUTO_INCREMENT PRIMARY KEY,
      branchCode VARCHAR(40) NOT NULL,
      branchName VARCHAR(150) NOT NULL,
      branchPhoneNumber VARCHAR(20) NULL,
      branchMailId VARCHAR(255) NULL,
      branchAddressLine1 VARCHAR(255) NULL,
      branchAddressLine2 VARCHAR(255) NULL,
      branchPincode VARCHAR(12) NULL,
      branchCity VARCHAR(100) NULL,
      branchState VARCHAR(100) NULL,
      branchCountry VARCHAR(100) NULL,
      branchManagerID INT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      isPublish TINYINT(1) NOT NULL DEFAULT 0,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_branch_code (branchCode),
      INDEX idx_branch_name (branchName),
      INDEX idx_branch_pincode (branchPincode),
      INDEX idx_branch_manager (branchManagerID)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblBranch', 'isPublish', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER isActive');
  await ensureColumn(
    'tblBranch',
    'branchAddressLine3',
    'VARCHAR(255) NULL AFTER branchAddressLine2'
  );
  await ensureColumn('tblBranch', 'branchDistrict', 'VARCHAR(100) NULL AFTER branchCity');
  await ensureColumn('tblBranch', 'branchAccount', 'VARCHAR(150) NULL AFTER branchDistrict');
  await ensureColumn('tblBranch', 'bankAccount', 'VARCHAR(150) NULL AFTER branchAccount');
  await ensureColumn('tblBranch', 'createdBy', 'INT NULL AFTER updatedAt');
  await ensureColumn('tblBranch', 'updatedBy', 'INT NULL AFTER createdBy');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblDepartment (
      department_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      department_code VARCHAR(30) NOT NULL,
      department_name VARCHAR(100) NOT NULL,
      short_name VARCHAR(30) NULL,
      branch_id BIGINT NOT NULL,
      department_head_id BIGINT NULL,
      description TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_department_code (department_code),
      INDEX idx_department_name (department_name),
      INDEX idx_department_branch (branch_id),
      INDEX idx_department_head (department_head_id),
      INDEX idx_department_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblDesignation (
      designation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      designation_code VARCHAR(30) NOT NULL,
      designation_name VARCHAR(100) NOT NULL,
      short_name VARCHAR(30) NULL,
      department_id BIGINT NOT NULL,
      reporting_designation_id BIGINT NULL,
      job_level VARCHAR(30) NULL,
      description TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_designation_code (designation_code),
      INDEX idx_designation_name (designation_name),
      INDEX idx_designation_department (department_id),
      INDEX idx_designation_reporting (reporting_designation_id),
      INDEX idx_designation_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblRoute (
      route_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      route_code VARCHAR(30) NOT NULL,
      route_name VARCHAR(100) NOT NULL,
      branch_id BIGINT NOT NULL,
      route_type VARCHAR(30) NULL,
      assigned_agent_id BIGINT NULL,
      start_location VARCHAR(255) NULL,
      end_location VARCHAR(255) NULL,
      estimated_distance DECIMAL(10,2) NULL,
      estimated_duration INT NULL,
      description TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_route_code (route_code),
      INDEX idx_route_name (route_name),
      INDEX idx_route_branch (branch_id),
      INDEX idx_route_agent (assigned_agent_id),
      INDEX idx_route_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblRoute', 'route_type', 'VARCHAR(30) NULL AFTER branch_id');
  await ensureColumn('tblRoute', 'assigned_agent_id', 'BIGINT NULL AFTER route_type');
  await ensureColumn('tblRoute', 'start_location', 'VARCHAR(255) NULL AFTER assigned_agent_id');
  await ensureColumn('tblRoute', 'end_location', 'VARCHAR(255) NULL AFTER start_location');
  await ensureColumn('tblRoute', 'estimated_distance', 'DECIMAL(10,2) NULL AFTER end_location');
  await ensureColumn('tblRoute', 'estimated_duration', 'INT NULL AFTER estimated_distance');
  await ensureColumn('tblRoute', 'description', 'TEXT NULL AFTER estimated_duration');
  await ensureColumn('tblRoute', 'created_by', 'BIGINT NULL AFTER status');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblRouteArea (
      route_area_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      route_id BIGINT NOT NULL,
      area_id BIGINT NOT NULL,
      sequence_order INT NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_route_area (route_id, area_id),
      INDEX idx_route_area_route (route_id),
      INDEX idx_route_area_area (area_id),
      INDEX idx_route_area_sequence (route_id, sequence_order)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblArea (
      area_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      area_code VARCHAR(30) NOT NULL,
      area_name VARCHAR(100) NOT NULL,
      branch_id BIGINT NOT NULL,
      state VARCHAR(100) NOT NULL,
      district VARCHAR(100) NOT NULL,
      taluk VARCHAR(100) NULL,
      city VARCHAR(100) NULL,
      pincode VARCHAR(10) NULL,
      description TEXT NULL,
      assigned_agent_id BIGINT NULL,
      route_id BIGINT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_area_code (area_code),
      INDEX idx_area_name (area_name),
      INDEX idx_area_branch (branch_id),
      INDEX idx_area_district (district),
      INDEX idx_area_agent (assigned_agent_id),
      INDEX idx_area_route (route_id),
      INDEX idx_area_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblFinancialYear (
      financial_year_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      year_code VARCHAR(20) NOT NULL,
      year_name VARCHAR(100) NOT NULL,
      start_date DATE NULL,
      end_date DATE NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_financial_year_code (year_code),
      INDEX idx_financial_year_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccount (
      account_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_code VARCHAR(30) NOT NULL,
      account_name VARCHAR(100) NOT NULL,
      account_type VARCHAR(30) NOT NULL,
      branch_id BIGINT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_account_code (account_code),
      INDEX idx_account_type (account_type),
      INDEX idx_account_branch (branch_id),
      INDEX idx_account_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBranchSettings (
      setting_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      financial_year_id BIGINT NULL,
      date_format VARCHAR(20) NULL,
      currency VARCHAR(10) NULL,
      timezone VARCHAR(50) NULL,
      default_cash_account_id BIGINT NULL,
      default_bank_account_id BIGINT NULL,
      voucher_prefix VARCHAR(20) NULL,
      receipt_prefix VARCHAR(20) NULL,
      invoice_prefix VARCHAR(20) NULL,
      collection_mode VARCHAR(30) NULL,
      collection_account_id BIGINT NULL,
      allow_backdated_entries TINYINT(1) NOT NULL DEFAULT 0,
      backdate_limit_days INT NULL,
      default_auction_mode VARCHAR(30) NULL,
      default_auction_day VARCHAR(20) NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_branch_settings_branch (branch_id),
      INDEX idx_branch_settings_status (status),
      INDEX idx_branch_settings_fy (financial_year_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblRole (
      roleID INT AUTO_INCREMENT PRIMARY KEY,
      roleCode VARCHAR(40) NOT NULL,
      roleName VARCHAR(150) NOT NULL,
      level TINYINT NOT NULL,
      description TEXT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_role_code (roleCode),
      INDEX idx_role_name (roleName),
      INDEX idx_role_level (level)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn('tblRole', 'description', 'TEXT NULL AFTER level');
  await ensureColumn('tblRole', 'createdBy', 'INT NULL AFTER updatedAt');
  await ensureColumn('tblRole', 'updatedBy', 'INT NULL AFTER createdBy');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMember (
      member_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_code VARCHAR(30) NOT NULL,
      member_type VARCHAR(20) NULL,
      member_name VARCHAR(150) NOT NULL,
      father_husband_name VARCHAR(150) NULL,
      gender VARCHAR(20) NULL,
      date_of_birth DATE NULL,
      marital_status VARCHAR(20) NULL,
      occupation VARCHAR(100) NULL,
      mobile_number VARCHAR(15) NOT NULL,
      alternate_mobile VARCHAR(15) NULL,
      email VARCHAR(150) NULL,
      branch_id BIGINT NOT NULL,
      area_id BIGINT NULL,
      agent_id BIGINT NULL,
      route_id BIGINT NULL,
      registration_date DATE NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      remarks TEXT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      UNIQUE KEY uq_member_code (member_code),
      INDEX idx_member_name (member_name),
      INDEX idx_member_mobile (mobile_number),
      INDEX idx_member_branch (branch_id),
      INDEX idx_member_area (area_id),
      INDEX idx_member_agent (agent_id),
      INDEX idx_member_route (route_id),
      INDEX idx_member_status (status),
      INDEX idx_member_registration (registration_date),
      INDEX idx_member_is_active (isActive),
      INDEX idx_member_is_publish (isPublish)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn('tblMember', 'password_hash', 'VARCHAR(255) NULL AFTER remarks');
  await ensureColumn('tblMember', 'isActive', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER remarks');
  await ensureColumn('tblMember', 'isPublish', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER isActive');
  await ensureColumn('tblMember', 'updated_by', 'BIGINT NULL AFTER created_by');
  await ensureIndex('tblMember', 'idx_member_is_active', '(isActive)');
  await ensureIndex('tblMember', 'idx_member_is_publish', '(isPublish)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberAddress (
      address_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT NOT NULL,
      address_type VARCHAR(20) NOT NULL,
      address_line1 VARCHAR(255) NULL,
      address_line2 VARCHAR(255) NULL,
      city VARCHAR(100) NULL,
      district VARCHAR(100) NULL,
      state VARCHAR(100) NULL,
      pincode VARCHAR(10) NULL,
      country VARCHAR(100) NULL DEFAULT 'India',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_member_address_member (member_id),
      INDEX idx_member_address_type (address_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberKyc (
      kyc_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT NOT NULL,
      pan_encrypted TEXT NULL,
      pan_last4 VARCHAR(4) NULL,
      aadhaar_encrypted TEXT NULL,
      aadhaar_last4 VARCHAR(4) NULL,
      verification_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      verified_at DATETIME NULL,
      verified_by BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_member_kyc_member (member_id),
      INDEX idx_member_kyc_status (verification_status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberDocument (
      document_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT NOT NULL,
      document_type VARCHAR(50) NOT NULL,
      file_name VARCHAR(255) NULL,
      file_path VARCHAR(500) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Uploaded',
      uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_member_document_member (member_id),
      INDEX idx_member_document_type (document_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberNominee (
      nominee_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT NOT NULL,
      nominee_name VARCHAR(150) NOT NULL,
      relationship VARCHAR(50) NULL,
      mobile VARCHAR(15) NULL,
      date_of_birth DATE NULL,
      share_percent DECIMAL(5,2) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_member_nominee_member (member_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberBankAccount (
      bank_account_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT NOT NULL,
      account_holder_name VARCHAR(150) NULL,
      bank_name VARCHAR(150) NULL,
      branch_name VARCHAR(150) NULL,
      ifsc VARCHAR(20) NULL,
      account_number_encrypted TEXT NULL,
      account_number_last4 VARCHAR(4) NULL,
      account_type VARCHAR(30) NULL,
      is_primary TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_member_bank_member (member_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberContact (
      contact_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_id BIGINT NOT NULL,
      contact_name VARCHAR(150) NOT NULL,
      relationship VARCHAR(50) NULL,
      mobile VARCHAR(15) NULL,
      email VARCHAR(150) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_member_contact_member (member_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroup (
      group_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_code VARCHAR(30) NOT NULL,
      group_name VARCHAR(150) NOT NULL,
      branch_id BIGINT NOT NULL,
      chit_type VARCHAR(50) NOT NULL,
      group_category VARCHAR(50) NULL,
      number_of_members INT NOT NULL,
      group_start_date DATE NOT NULL,
      group_end_date DATE NOT NULL,
      group_status VARCHAR(30) NOT NULL DEFAULT 'running',
      description TEXT NULL,
      remarks TEXT NULL,
      group_manager_id BIGINT NULL,
      assigned_agent_id BIGINT NULL,
      supporting_documents LONGTEXT NULL,
      has_transactions TINYINT(1) NOT NULL DEFAULT 0,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      isPublish TINYINT(1) NOT NULL DEFAULT 0,
      createdon DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      createdby BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_chit_group_code (group_code),
      INDEX idx_chit_group_branch (branch_id),
      INDEX idx_chit_group_status (group_status),
      INDEX idx_chit_group_type (chit_type),
      INDEX idx_chit_group_dates (group_start_date, group_end_date),
      INDEX idx_chit_group_is_active (isActive),
      INDEX idx_chit_group_is_publish (isPublish)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn('tblChitGroup', 'remarks', 'TEXT NULL AFTER description');
  await ensureColumn('tblChitGroup', 'group_manager_id', 'BIGINT NULL AFTER remarks');
  await ensureColumn('tblChitGroup', 'assigned_agent_id', 'BIGINT NULL AFTER group_manager_id');
  await ensureColumn(
    'tblChitGroup',
    'supporting_documents',
    'LONGTEXT NULL AFTER assigned_agent_id'
  );
  try {
    await pool.query(
      `ALTER TABLE tblChitGroup MODIFY COLUMN supporting_documents LONGTEXT NULL`
    );
  } catch {
    // Ignore if already LONGTEXT / unavailable during first boot race
  }
  await ensureColumn(
    'tblChitGroup',
    'isActive',
    'TINYINT(1) NOT NULL DEFAULT 1 AFTER has_transactions'
  );
  await ensureColumn(
    'tblChitGroup',
    'isPublish',
    'TINYINT(1) NOT NULL DEFAULT 0 AFTER isActive'
  );
  await ensureColumn(
    'tblChitGroup',
    'createdon',
    'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP AFTER isPublish'
  );
  await ensureColumn('tblChitGroup', 'createdby', 'BIGINT NULL AFTER createdon');
  await ensureIndex('tblChitGroup', 'idx_chit_group_is_active', '(isActive)');
  await ensureIndex('tblChitGroup', 'idx_chit_group_is_publish', '(isPublish)');
  await ensureColumn(
    'tblChitGroup',
    'show_on_website',
    'TINYINT(1) NOT NULL DEFAULT 0 AFTER isPublish'
  );
  await ensureIndex('tblChitGroup', 'idx_chit_group_show_on_website', '(show_on_website)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblWebsiteEnquiry (
      enquiry_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      member_name VARCHAR(150) NOT NULL,
      mobile_number VARCHAR(15) NOT NULL,
      location VARCHAR(150) NULL,
      chit_amount DECIMAL(14,2) NULL,
      group_id BIGINT NULL,
      group_name VARCHAR(150) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'New',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_website_enquiry_created (created_at),
      INDEX idx_website_enquiry_group (group_id),
      INDEX idx_website_enquiry_mobile (mobile_number)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn('tblWebsiteEnquiry', 'branch_id', 'BIGINT NULL AFTER group_name');
  await ensureColumn('tblWebsiteEnquiry', 'branch_name', 'VARCHAR(150) NULL AFTER branch_id');
  await ensureColumn('tblWebsiteEnquiry', 'address', 'VARCHAR(255) NULL AFTER location');
  await ensureColumn('tblWebsiteEnquiry', 'email', 'VARCHAR(150) NULL AFTER address');
  await ensureColumn('tblWebsiteEnquiry', 'father_name', 'VARCHAR(150) NULL AFTER member_name');
  try {
    await pool.query(
      `ALTER TABLE tblChitGroup MODIFY COLUMN group_status VARCHAR(30) NOT NULL DEFAULT 'running'`
    );
  } catch {
    // Ignore if table/column unavailable during first boot race
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupFinancial (
      financial_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_id BIGINT NOT NULL,
      total_chit_value DECIMAL(14,2) NOT NULL,
      monthly_subscription_amount DECIMAL(14,2) NOT NULL,
      chit_duration_months INT NOT NULL,
      commission_percentage DECIMAL(8,2) NOT NULL,
      foreman_commission DECIMAL(14,2) NULL,
      gst_percentage DECIMAL(8,2) NULL,
      late_payment_penalty DECIMAL(14,2) NULL,
      late_payment_penalty_type VARCHAR(20) NULL,
      minimum_bid_percentage DECIMAL(8,2) NULL,
      maximum_bid_percentage DECIMAL(8,2) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_chit_group_financial (group_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupAuction (
      auction_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_id BIGINT NOT NULL,
      auction_type VARCHAR(50) NOT NULL,
      auction_frequency VARCHAR(50) NOT NULL,
      auction_day VARCHAR(30) NOT NULL,
      auction_time TIME NULL,
      auction_location VARCHAR(255) NULL,
      minimum_bid DECIMAL(14,2) NULL,
      maximum_bid DECIMAL(14,2) NULL,
      bid_increment_amount DECIMAL(14,2) NULL,
      dividend_distribution VARCHAR(50) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_chit_group_auction (group_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupEnrollment (
      enrollment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_id BIGINT NOT NULL,
      enrollment_start_date DATE NOT NULL,
      enrollment_end_date DATE NOT NULL,
      maximum_members INT NOT NULL,
      allow_new_enrollment TINYINT(1) NOT NULL DEFAULT 1,
      require_guarantor TINYINT(1) NOT NULL DEFAULT 1,
      require_kyc TINYINT(1) NOT NULL DEFAULT 1,
      allow_member_transfer TINYINT(1) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_chit_group_enrollment (group_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupAccount (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_id BIGINT NOT NULL,
      collection_account_id BIGINT NOT NULL,
      liability_account_id BIGINT NOT NULL,
      commission_income_account_id BIGINT NOT NULL,
      penalty_income_account_id BIGINT NULL,
      dividend_payable_account_id BIGINT NOT NULL,
      auction_prize_payable_account_id BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_chit_group_account (group_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn(
    'tblChitGroupAccount',
    'auction_prize_payable_account_id',
    'BIGINT NULL AFTER dividend_payable_account_id'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupMember (
      group_member_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_id BIGINT NOT NULL,
      member_id BIGINT NOT NULL,
      ticket_number VARCHAR(30) NULL,
      enrollment_date DATE NULL,
      subscription_amount DECIMAL(14,2) NULL,
      first_installment_due_date DATE NULL,
      enrollment_fee DECIMAL(14,2) NULL,
      agent_id BIGINT NULL,
      area_id BIGINT NULL,
      mobile_number VARCHAR(20) NULL,
      address_text VARCHAR(500) NULL,
      guarantor_id BIGINT NULL,
      guarantor_relationship VARCHAR(100) NULL,
      guarantor_contact VARCHAR(20) NULL,
      guarantor_verification_status VARCHAR(30) NULL,
      kyc_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      approval_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      member_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      remarks TEXT NULL,
      document_file_name VARCHAR(255) NULL,
      document_file_path VARCHAR(500) NULL,
      approved_by BIGINT NULL,
      approved_at DATETIME NULL,
      withdrawn_at DATETIME NULL,
      withdrawn_remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      UNIQUE KEY uq_chit_group_member (group_id, member_id),
      UNIQUE KEY uq_chit_group_ticket (group_id, ticket_number),
      INDEX idx_chit_group_member_group (group_id),
      INDEX idx_chit_group_member_member (member_id),
      INDEX idx_chit_group_member_status (member_status),
      INDEX idx_chit_group_member_agent (agent_id),
      INDEX idx_chit_group_member_approval (approval_status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn(
    'tblChitGroupMember',
    'first_installment_due_date',
    'DATE NULL AFTER subscription_amount'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'enrollment_fee',
    'DECIMAL(14,2) NULL AFTER first_installment_due_date'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'enrollment_code',
    'VARCHAR(30) NULL AFTER ticket_number'
  );
  await ensureColumn('tblChitGroupMember', 'agent_id', 'BIGINT NULL AFTER enrollment_fee');
  await ensureColumn('tblChitGroupMember', 'area_id', 'BIGINT NULL AFTER agent_id');
  await ensureColumn(
    'tblChitGroupMember',
    'mobile_number',
    'VARCHAR(20) NULL AFTER area_id'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'address_text',
    'VARCHAR(500) NULL AFTER mobile_number'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'guarantor_relationship',
    'VARCHAR(100) NULL AFTER guarantor_id'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'guarantor_contact',
    'VARCHAR(20) NULL AFTER guarantor_relationship'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'guarantor_verification_status',
    "VARCHAR(30) NULL AFTER guarantor_contact"
  );
  await ensureColumn(
    'tblChitGroupMember',
    'kyc_status',
    "VARCHAR(30) NOT NULL DEFAULT 'Pending' AFTER guarantor_verification_status"
  );
  await ensureColumn(
    'tblChitGroupMember',
    'approval_status',
    "VARCHAR(30) NOT NULL DEFAULT 'Pending' AFTER kyc_status"
  );
  await ensureColumn(
    'tblChitGroupMember',
    'remarks',
    'TEXT NULL AFTER member_status'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'document_file_name',
    'VARCHAR(255) NULL AFTER remarks'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'document_file_path',
    'VARCHAR(500) NULL AFTER document_file_name'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'withdrawn_at',
    'DATETIME NULL AFTER approved_at'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'withdrawn_remarks',
    'TEXT NULL AFTER withdrawn_at'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'created_by',
    'BIGINT NULL AFTER updated_at'
  );
  await ensureColumn(
    'tblChitGroupMember',
    'updated_by',
    'BIGINT NULL AFTER created_by'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupMemberHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_member_id BIGINT NOT NULL,
      change_type VARCHAR(50) NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NULL,
      snapshot_json LONGTEXT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chit_group_member_history (group_member_id),
      INDEX idx_chit_group_member_history_changed (changed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitGroupStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_chit_group_history_group (group_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPso (
      pso_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      pso_number VARCHAR(50) NOT NULL,
      pso_date DATE NOT NULL,
      pso_validity_date DATE NOT NULL,
      registrar_office VARCHAR(150) NOT NULL,
      application_reference_number VARCHAR(100) NULL,
      group_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      chit_value DECIMAL(14,2) NOT NULL,
      number_of_tickets INT NOT NULL,
      chit_duration INT NOT NULL,
      number_of_installments INT NOT NULL,
      security_deposit_type VARCHAR(50) NULL,
      security_deposit_amount DECIMAL(14,2) NULL,
      security_deposit_reference_number VARCHAR(100) NULL,
      remarks TEXT NULL,
      document_file_name VARCHAR(255) NULL,
      document_file_path VARCHAR(500) NULL,
      pso_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      UNIQUE KEY uq_pso_number (pso_number),
      INDEX idx_pso_group (group_id),
      INDEX idx_pso_branch (branch_id),
      INDEX idx_pso_status (pso_status),
      INDEX idx_pso_validity (pso_validity_date),
      INDEX idx_pso_active (is_active)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPsoHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      pso_id BIGINT NOT NULL,
      change_type VARCHAR(50) NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NULL,
      snapshot_json LONGTEXT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_pso_history_pso (pso_id),
      INDEX idx_pso_history_changed (changed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblFdr (
      fdr_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      fdr_code VARCHAR(30) NOT NULL,
      fdr_number VARCHAR(50) NOT NULL,
      fdr_date DATE NOT NULL,
      group_id BIGINT NOT NULL,
      pso_id BIGINT NULL,
      branch_id BIGINT NOT NULL,
      bank_id BIGINT NULL,
      bank_name VARCHAR(150) NOT NULL,
      bank_branch VARCHAR(150) NULL,
      depositor_name VARCHAR(150) NOT NULL,
      deposit_amount DECIMAL(14,2) NOT NULL,
      interest_rate DECIMAL(8,2) NOT NULL,
      deposit_type VARCHAR(30) NOT NULL,
      deposit_period INT NOT NULL,
      deposit_start_date DATE NOT NULL,
      maturity_date DATE NOT NULL,
      maturity_amount DECIMAL(14,2) NOT NULL,
      interest_payment_frequency VARCHAR(50) NULL,
      account_number VARCHAR(50) NULL,
      ifsc_code VARCHAR(20) NULL,
      nominee_name VARCHAR(150) NULL,
      fdr_certificate_number VARCHAR(100) NULL,
      document_file_name VARCHAR(255) NULL,
      document_file_path VARCHAR(500) NULL,
      remarks TEXT NULL,
      fdr_status VARCHAR(30) NOT NULL DEFAULT 'Active',
      verification_status VARCHAR(30) NOT NULL DEFAULT 'Pending',
      verified_by BIGINT NULL,
      verification_date DATE NULL,
      renewed_from_fdr_id BIGINT NULL,
      renewed_to_fdr_id BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      UNIQUE KEY uq_fdr_code (fdr_code),
      UNIQUE KEY uq_fdr_number (fdr_number),
      INDEX idx_fdr_group (group_id),
      INDEX idx_fdr_pso (pso_id),
      INDEX idx_fdr_branch (branch_id),
      INDEX idx_fdr_bank (bank_id),
      INDEX idx_fdr_status (fdr_status),
      INDEX idx_fdr_verification (verification_status),
      INDEX idx_fdr_maturity (maturity_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblFdrHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      fdr_id BIGINT NOT NULL,
      change_type VARCHAR(50) NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NULL,
      snapshot_json LONGTEXT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_fdr_history_fdr (fdr_id),
      INDEX idx_fdr_history_changed (changed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGroupCommencement (
      commencement_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      commencement_code VARCHAR(30) NOT NULL,
      group_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      pso_id BIGINT NULL,
      fdr_id BIGINT NULL,
      commencement_date DATE NULL,
      first_auction_date DATE NULL,
      auction_day VARCHAR(30) NULL,
      auction_time TIME NULL,
      commencement_venue VARCHAR(255) NULL,
      first_installment_due_date DATE NULL,
      collection_start_date DATE NULL,
      group_manager_id BIGINT NULL,
      assigned_agent_id BIGINT NULL,
      commencement_remarks TEXT NULL,
      document_file_name VARCHAR(255) NULL,
      document_file_path VARCHAR(500) NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'Draft',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      UNIQUE KEY uq_group_commencement_code (commencement_code),
      UNIQUE KEY uq_group_commencement_group (group_id),
      INDEX idx_group_commencement_branch (branch_id),
      INDEX idx_group_commencement_pso (pso_id),
      INDEX idx_group_commencement_fdr (fdr_id),
      INDEX idx_group_commencement_status (status),
      INDEX idx_group_commencement_date (commencement_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGroupCommencementVerification (
      verification_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      commencement_id BIGINT NOT NULL,
      pso_verified TINYINT(1) NOT NULL DEFAULT 0,
      fdr_verified TINYINT(1) NOT NULL DEFAULT 0,
      subscriber_enrollment_verified TINYINT(1) NOT NULL DEFAULT 0,
      required_documents_verified TINYINT(1) NOT NULL DEFAULT 0,
      verification_remarks TEXT NULL,
      verified_by BIGINT NULL,
      verification_date DATE NULL,
      UNIQUE KEY uq_group_commencement_verification (commencement_id),
      INDEX idx_group_commencement_verified_by (verified_by)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGroupCommencementDocument (
      doc_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      commencement_id BIGINT NOT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_path VARCHAR(500) NOT NULL,
      uploaded_by BIGINT NULL,
      uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_group_commencement_doc (commencement_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGroupCommencementHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      commencement_id BIGINT NOT NULL,
      change_type VARCHAR(50) NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NULL,
      snapshot_json LONGTEXT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_group_commencement_history (commencement_id),
      INDEX idx_group_commencement_history_changed (changed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantor (
      guarantor_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_code VARCHAR(30) NOT NULL,
      guarantor_type VARCHAR(20) NOT NULL DEFAULT 'Individual',
      guarantor_name VARCHAR(150) NOT NULL,
      father_husband_name VARCHAR(150) NULL,
      gender VARCHAR(20) NULL,
      date_of_birth DATE NULL,
      marital_status VARCHAR(30) NULL,
      occupation VARCHAR(100) NULL,
      mobile_number VARCHAR(15) NOT NULL,
      alternate_mobile VARCHAR(15) NULL,
      email VARCHAR(150) NULL,
      photo_file_name VARCHAR(255) NULL,
      branch_id BIGINT NULL,
      guarantor_status VARCHAR(20) NOT NULL DEFAULT 'Active',
      verification_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      verified_by BIGINT NULL,
      verification_date DATE NULL,
      verification_remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_guarantor_code (guarantor_code),
      INDEX idx_guarantor_branch (branch_id),
      INDEX idx_guarantor_status (guarantor_status),
      INDEX idx_guarantor_verification (verification_status),
      INDEX idx_guarantor_mobile (mobile_number)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblGuarantor', 'remarks', 'LONGTEXT NULL AFTER verification_remarks');
  try {
    // Holds the registration meta JSON, including base64 photo/signature images.
    await pool.query(`ALTER TABLE tblGuarantor MODIFY COLUMN remarks LONGTEXT NULL`);
  } catch {
    // Ignore if already LONGTEXT / unavailable during first boot race
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorAddress (
      address_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      address_line1 VARCHAR(255) NOT NULL,
      address_line2 VARCHAR(255) NULL,
      state VARCHAR(100) NOT NULL,
      district VARCHAR(100) NOT NULL,
      taluk VARCHAR(100) NULL,
      city VARCHAR(100) NOT NULL,
      pincode VARCHAR(10) NOT NULL,
      address_proof_type VARCHAR(50) NULL,
      address_proof_file_name VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_guarantor_address (guarantor_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorKyc (
      kyc_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      pan_encrypted TEXT NULL,
      pan_last4 VARCHAR(4) NULL,
      aadhaar_encrypted TEXT NULL,
      aadhaar_last4 VARCHAR(4) NULL,
      voter_id VARCHAR(50) NULL,
      driving_licence VARCHAR(50) NULL,
      passport_number VARCHAR(50) NULL,
      kyc_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      verification_remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_guarantor_kyc (guarantor_id),
      INDEX idx_guarantor_kyc_status (kyc_status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorDocument (
      document_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      document_type VARCHAR(50) NOT NULL,
      file_name VARCHAR(255) NULL,
      file_path VARCHAR(500) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Uploaded',
      uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_guarantor_document_guarantor (guarantor_id),
      INDEX idx_guarantor_document_type (document_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorEmployment (
      employment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      employment_type VARCHAR(50) NULL,
      company_name VARCHAR(150) NULL,
      designation VARCHAR(100) NULL,
      monthly_income DECIMAL(14,2) NULL,
      annual_income DECIMAL(14,2) NULL,
      income_proof_type VARCHAR(50) NULL,
      income_proof_file_name VARCHAR(255) NULL,
      existing_loan_details TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_guarantor_employment (guarantor_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorMemberMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      member_id BIGINT NOT NULL,
      chit_group_id BIGINT NOT NULL,
      ticket_id BIGINT NULL,
      ticket_number VARCHAR(30) NULL,
      relationship VARCHAR(50) NOT NULL,
      guarantee_amount DECIMAL(14,2) NOT NULL,
      guarantee_date DATE NOT NULL,
      mapping_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      approved_by BIGINT NULL,
      approved_at DATETIME NULL,
      remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_gmm_guarantor (guarantor_id),
      INDEX idx_gmm_member (member_id),
      INDEX idx_gmm_group (chit_group_id),
      INDEX idx_gmm_status (mapping_status),
      UNIQUE KEY uq_gmm_unique (guarantor_id, member_id, chit_group_id, ticket_number)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorVerificationHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_guarantor_ver_history (guarantor_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGuarantorStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      guarantor_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_guarantor_status_history (guarantor_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSelfChit (
      self_chit_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      primary_member_id BIGINT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_self_chit_branch (branch_id),
      INDEX idx_self_chit_primary (primary_member_id),
      INDEX idx_self_chit_status (status),
      INDEX idx_self_chit_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn(
    'tblSelfChit',
    'self_chit_code',
    'VARCHAR(30) NULL AFTER self_chit_id'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSelfChitMember (
      self_chit_member_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      self_chit_id BIGINT NOT NULL,
      member_id BIGINT NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_self_chit_member_header (self_chit_id),
      INDEX idx_self_chit_member_member (member_id),
      UNIQUE KEY uq_self_chit_member (self_chit_id, member_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgent (
      agent_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_code VARCHAR(30) NOT NULL,
      agent_type VARCHAR(20) NOT NULL DEFAULT 'Individual',
      agent_name VARCHAR(150) NOT NULL,
      father_husband_name VARCHAR(150) NULL,
      gender VARCHAR(20) NULL,
      date_of_birth DATE NULL,
      marital_status VARCHAR(30) NULL,
      mobile_number VARCHAR(15) NOT NULL,
      alternate_mobile VARCHAR(15) NULL,
      email VARCHAR(150) NULL,
      profile_photo_file_name VARCHAR(255) NULL,
      joining_date DATE NOT NULL,
      agent_status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_agent_code (agent_code),
      INDEX idx_agent_status (agent_status),
      INDEX idx_agent_mobile (mobile_number),
      INDEX idx_agent_joining (joining_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblAgent', 'remarks', 'LONGTEXT NULL AFTER agent_status');
  try {
    // Holds the registration meta JSON, including base64 photo/signature images.
    await pool.query(`ALTER TABLE tblAgent MODIFY COLUMN remarks LONGTEXT NULL`);
  } catch {
    // Ignore if already LONGTEXT / unavailable during first boot race
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentAddress (
      address_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      address_line1 VARCHAR(255) NOT NULL,
      address_line2 VARCHAR(255) NULL,
      state VARCHAR(100) NOT NULL,
      district VARCHAR(100) NOT NULL,
      taluk VARCHAR(100) NULL,
      city VARCHAR(100) NOT NULL,
      pincode VARCHAR(10) NOT NULL,
      address_proof_file_name VARCHAR(255) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_agent_address (agent_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentKyc (
      kyc_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      pan_encrypted TEXT NULL,
      pan_last4 VARCHAR(4) NULL,
      aadhaar_encrypted TEXT NULL,
      aadhaar_last4 VARCHAR(4) NULL,
      voter_id VARCHAR(50) NULL,
      driving_licence VARCHAR(50) NULL,
      kyc_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      police_verification VARCHAR(30) NULL,
      verification_remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_agent_kyc (agent_id),
      INDEX idx_agent_kyc_status (kyc_status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentDocument (
      document_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      document_type VARCHAR(50) NOT NULL,
      file_name VARCHAR(255) NULL,
      file_path VARCHAR(500) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Uploaded',
      uploaded_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_agent_document_agent (agent_id),
      INDEX idx_agent_document_type (document_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentBankAccount (
      bank_account_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      account_holder_name VARCHAR(150) NOT NULL,
      bank_name VARCHAR(150) NOT NULL,
      branch_name VARCHAR(150) NULL,
      account_number_encrypted TEXT NOT NULL,
      account_number_last4 VARCHAR(4) NULL,
      ifsc_code VARCHAR(20) NOT NULL,
      account_type VARCHAR(30) NOT NULL DEFAULT 'Savings',
      cancelled_cheque_file_name VARCHAR(255) NULL,
      bank_verification_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_agent_bank (agent_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentBranchAssignment (
      assignment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      department_id BIGINT NULL,
      reporting_manager_id BIGINT NULL,
      reporting_manager_type VARCHAR(20) NULL,
      assignment_start_date DATE NOT NULL,
      assignment_end_date DATE NULL,
      collection_responsibility TINYINT(1) NOT NULL DEFAULT 1,
      is_current TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_agent_branch_agent (agent_id),
      INDEX idx_agent_branch_branch (branch_id),
      INDEX idx_agent_branch_current (is_current)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentAreaMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      area_id BIGINT NOT NULL,
      assignment_id BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_agent_area (agent_id, area_id),
      INDEX idx_agent_area_agent (agent_id),
      INDEX idx_agent_area_area (area_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentRouteMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      route_id BIGINT NOT NULL,
      assignment_id BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_agent_route (agent_id, route_id),
      INDEX idx_agent_route_agent (agent_id),
      INDEX idx_agent_route_route (route_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentCommissionSetting (
      commission_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      commission_type VARCHAR(20) NOT NULL DEFAULT 'Percentage',
      collection_commission_percent DECIMAL(8,2) NOT NULL DEFAULT 0,
      enrollment_commission DECIMAL(14,2) NULL,
      auction_commission DECIMAL(14,2) NULL,
      commission_effective_date DATE NOT NULL,
      commission_calculation_basis VARCHAR(30) NOT NULL DEFAULT 'Collected Amount',
      minimum_commission DECIMAL(14,2) NULL,
      maximum_commission DECIMAL(14,2) NULL,
      is_current TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_agent_commission_agent (agent_id),
      INDEX idx_agent_commission_current (is_current)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentCommissionHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      period_from DATE NULL,
      period_to DATE NULL,
      collection_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      commission_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      commission_type VARCHAR(20) NULL,
      remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_agent_comm_hist_agent (agent_id),
      INDEX idx_agent_comm_hist_period (period_from, period_to)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_agent_status_history (agent_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentOpeningBalance (
      balance_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      agent_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      balance_type VARCHAR(10) NOT NULL DEFAULT 'Cr',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_agent_branch_opening (agent_id, branch_id),
      INDEX idx_agent_opening_agent (agent_id),
      INDEX idx_agent_opening_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountGroup (
      group_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      group_code VARCHAR(30) NOT NULL,
      group_name VARCHAR(150) NOT NULL,
      short_name VARCHAR(50) NULL,
      parent_group_id BIGINT NULL,
      primary_group VARCHAR(30) NOT NULL,
      group_nature VARCHAR(20) NOT NULL,
      description TEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      account_type VARCHAR(50) NOT NULL,
      normal_balance VARCHAR(10) NOT NULL,
      balance_sheet_group_id BIGINT NULL,
      profit_loss_group_id BIGINT NULL,
      allow_ledger_creation TINYINT(1) NOT NULL DEFAULT 1,
      allow_sub_group_creation TINYINT(1) NOT NULL DEFAULT 1,
      branch_applicable TINYINT(1) NOT NULL DEFAULT 1,
      is_system_group TINYINT(1) NOT NULL DEFAULT 0,
      branch_id BIGINT NULL,
      display_order INT NULL,
      opening_balance_allowed TINYINT(1) NOT NULL DEFAULT 1,
      budget_applicable TINYINT(1) NOT NULL DEFAULT 0,
      cost_center_required TINYINT(1) NOT NULL DEFAULT 0,
      narration_required TINYINT(1) NOT NULL DEFAULT 0,
      remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_account_group_code (group_code),
      INDEX idx_account_group_parent (parent_group_id),
      INDEX idx_account_group_primary (primary_group),
      INDEX idx_account_group_nature (group_nature),
      INDEX idx_account_group_status (status),
      INDEX idx_account_group_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblAccount', 'account_group_id', 'BIGINT NULL AFTER account_type');
  await ensureColumn('tblAccount', 'short_name', 'VARCHAR(50) NULL AFTER account_name');
  await ensureColumn('tblAccount', 'parent_account_id', 'BIGINT NULL AFTER account_group_id');
  await ensureColumn('tblAccount', 'account_nature', "VARCHAR(10) NULL DEFAULT 'Debit' AFTER account_type");
  await ensureColumn('tblAccount', 'description', 'TEXT NULL AFTER account_nature');
  await ensureColumn('tblAccount', 'allow_transactions', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER description');
  await ensureColumn('tblAccount', 'allow_direct_posting', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER allow_transactions');
  await ensureColumn('tblAccount', 'reconciliation_required', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER allow_direct_posting');
  await ensureColumn('tblAccount', 'cost_center_required', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER reconciliation_required');
  await ensureColumn('tblAccount', 'branch_applicable', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER cost_center_required');
  await ensureColumn('tblAccount', 'is_system_account', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER branch_applicable');
  await ensureColumn('tblAccount', 'created_by', 'BIGINT NULL AFTER status');
  await ensureColumn('tblAccount', 'access_mode', "VARCHAR(20) NOT NULL DEFAULT 'All' AFTER branch_applicable");
  await ensureColumn('tblAccount', 'tax_type', 'VARCHAR(50) NULL AFTER access_mode');
  await ensureColumn('tblAccount', 'bill_to_bill_adjustment', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER tax_type');
  await ensureColumn('tblAccount', 'cost_center_analysis', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER bill_to_bill_adjustment');
  await ensureColumn('tblAccount', 'person_name', 'VARCHAR(150) NULL AFTER cost_center_analysis');
  await ensureColumn('tblAccount', 'address1', 'VARCHAR(255) NULL AFTER person_name');
  await ensureColumn('tblAccount', 'address2', 'VARCHAR(255) NULL AFTER address1');
  await ensureColumn('tblAccount', 'address3', 'VARCHAR(255) NULL AFTER address2');
  await ensureColumn('tblAccount', 'pincode', 'VARCHAR(20) NULL AFTER address3');
  await ensureColumn('tblAccount', 'phone', 'VARCHAR(30) NULL AFTER pincode');
  await ensureColumn('tblAccount', 'email', 'VARCHAR(150) NULL AFTER phone');
  await ensureColumn('tblAccount', 'tin_no', 'VARCHAR(50) NULL AFTER email');
  await ensureColumn('tblAccount', 'cst_no', 'VARCHAR(50) NULL AFTER tin_no');
  await ensureColumn('tblAccount', 'mfl_no', 'VARCHAR(50) NULL AFTER cst_no');
  await ensureColumn('tblAccount', 'service_tax_no', 'VARCHAR(50) NULL AFTER mfl_no');
  await ensureColumn('tblAccount', 'pan_no', 'VARCHAR(20) NULL AFTER service_tax_no');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountOpeningBalance (
      opening_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NOT NULL,
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      opening_balance_type VARCHAR(10) NOT NULL DEFAULT 'Debit',
      opening_balance_date DATE NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_account_opening (account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountBankDetail (
      bank_detail_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NOT NULL,
      bank_name VARCHAR(150) NOT NULL,
      bank_branch VARCHAR(150) NULL,
      account_holder_name VARCHAR(150) NOT NULL,
      bank_account_number_encrypted TEXT NOT NULL,
      bank_account_number_last4 VARCHAR(4) NULL,
      ifsc_code VARCHAR(20) NOT NULL,
      bank_account_type VARCHAR(30) NOT NULL DEFAULT 'Savings',
      upi_id VARCHAR(100) NULL,
      opening_bank_balance DECIMAL(14,2) NULL,
      bank_reconciliation TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_account_bank (account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountTaxDetail (
      tax_detail_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NOT NULL,
      gst_applicable TINYINT(1) NOT NULL DEFAULT 0,
      gstin VARCHAR(20) NULL,
      pan_number VARCHAR(20) NULL,
      tds_applicable TINYINT(1) NOT NULL DEFAULT 0,
      tds_section VARCHAR(30) NULL,
      tax_registration_type VARCHAR(50) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_account_tax (account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountBranchMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      branch_account_code VARCHAR(30) NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      allow_branch_transactions TINYINT(1) NOT NULL DEFAULT 1,
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      opening_balance_type VARCHAR(10) NOT NULL DEFAULT 'Dr',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_account_branch (account_id, branch_id),
      INDEX idx_account_branch_map_account (account_id),
      INDEX idx_account_branch_map_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn(
    'tblAccountBranchMapping',
    'opening_balance',
    'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER allow_branch_transactions'
  );
  await ensureColumn(
    'tblAccountBranchMapping',
    'opening_balance_type',
    "VARCHAR(10) NOT NULL DEFAULT 'Dr' AFTER opening_balance"
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountBalanceSummary (
      summary_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NOT NULL,
      current_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      balance_type VARCHAR(10) NOT NULL DEFAULT 'Debit',
      as_of_date DATE NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_account_balance_summary (account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      account_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_account_status_history (account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCenter (
      cost_center_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      cost_center_code VARCHAR(30) NOT NULL,
      cost_center_name VARCHAR(150) NOT NULL,
      short_name VARCHAR(50) NULL,
      cost_center_type VARCHAR(30) NOT NULL DEFAULT 'Other',
      parent_cost_center_id BIGINT NULL,
      description TEXT NULL,
      effective_from DATE NULL,
      effective_to DATE NULL,
      company_name VARCHAR(150) NULL,
      branch_id BIGINT NULL,
      department_id BIGINT NULL,
      reporting_manager_id BIGINT NULL,
      responsible_person_id BIGINT NULL,
      cost_center_nature VARCHAR(20) NOT NULL DEFAULT 'Both',
      default_account_group_id BIGINT NULL,
      default_account_id BIGINT NULL,
      cost_category_applicable TINYINT(1) NOT NULL DEFAULT 1,
      budget_applicable TINYINT(1) NOT NULL DEFAULT 0,
      budget_period VARCHAR(20) NULL,
      budget_amount DECIMAL(14,2) NULL,
      allow_budget_exceed TINYINT(1) NOT NULL DEFAULT 0,
      budget_exceed_limit_percent DECIMAL(8,2) NULL,
      allow_transaction_posting TINYINT(1) NOT NULL DEFAULT 1,
      require_approval TINYINT(1) NOT NULL DEFAULT 0,
      require_remarks TINYINT(1) NOT NULL DEFAULT 0,
      require_supporting_documents TINYINT(1) NOT NULL DEFAULT 0,
      include_in_mis_reports TINYINT(1) NOT NULL DEFAULT 1,
      display_order INT NULL,
      is_system_cost_center TINYINT(1) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_cost_center_code (cost_center_code),
      INDEX idx_cost_center_status (status),
      INDEX idx_cost_center_type (cost_center_type),
      INDEX idx_cost_center_parent (parent_cost_center_id),
      INDEX idx_cost_center_branch (branch_id),
      INDEX idx_cost_center_department (department_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const costCenterColumns: Array<[string, string]> = [
    ['cost_center_type', "VARCHAR(30) NOT NULL DEFAULT 'Other' AFTER short_name"],
    ['parent_cost_center_id', 'BIGINT NULL AFTER cost_center_type'],
    ['description', 'TEXT NULL AFTER parent_cost_center_id'],
    ['effective_from', 'DATE NULL AFTER description'],
    ['effective_to', 'DATE NULL AFTER effective_from'],
    ['company_name', 'VARCHAR(150) NULL AFTER effective_to'],
    ['department_id', 'BIGINT NULL AFTER branch_id'],
    ['reporting_manager_id', 'BIGINT NULL AFTER department_id'],
    ['responsible_person_id', 'BIGINT NULL AFTER reporting_manager_id'],
    ['cost_center_nature', "VARCHAR(20) NOT NULL DEFAULT 'Both' AFTER responsible_person_id"],
    ['default_account_group_id', 'BIGINT NULL AFTER cost_center_nature'],
    ['default_account_id', 'BIGINT NULL AFTER default_account_group_id'],
    ['cost_category_applicable', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER default_account_id'],
    ['budget_applicable', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER cost_category_applicable'],
    ['budget_period', 'VARCHAR(20) NULL AFTER budget_applicable'],
    ['budget_amount', 'DECIMAL(14,2) NULL AFTER budget_period'],
    ['allow_budget_exceed', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER budget_amount'],
    ['budget_exceed_limit_percent', 'DECIMAL(8,2) NULL AFTER allow_budget_exceed'],
    ['allow_transaction_posting', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER budget_exceed_limit_percent'],
    ['require_approval', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER allow_transaction_posting'],
    ['require_remarks', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER require_approval'],
    ['require_supporting_documents', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER require_remarks'],
    ['include_in_mis_reports', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER require_supporting_documents'],
    ['display_order', 'INT NULL AFTER include_in_mis_reports'],
    ['is_system_cost_center', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER display_order'],
    ['created_by', 'BIGINT NULL AFTER updated_at'],
  ];
  for (const [column, definition] of costCenterColumns) {
    await ensureColumn('tblCostCenter', column, definition);
  }
  await ensureColumn('tblCostCenter', 'cost_category_id', 'BIGINT NULL AFTER default_account_id');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCenterStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      cost_center_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cost_center_status_history (cost_center_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCategory (
      category_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      category_code VARCHAR(30) NOT NULL,
      category_name VARCHAR(150) NOT NULL,
      short_name VARCHAR(50) NULL,
      parent_category_id BIGINT NULL,
      category_type VARCHAR(30) NOT NULL,
      cost_nature VARCHAR(30) NOT NULL,
      description TEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      expense_account_group_id BIGINT NOT NULL,
      expense_ledger_account_id BIGINT NOT NULL,
      default_cost_center_id BIGINT NULL,
      default_branch_id BIGINT NULL,
      gst_applicable TINYINT(1) NOT NULL DEFAULT 0,
      input_tax_credit_applicable TINYINT(1) NOT NULL DEFAULT 0,
      tds_applicable TINYINT(1) NOT NULL DEFAULT 0,
      require_voucher_approval TINYINT(1) NOT NULL DEFAULT 1,
      budget_applicable TINYINT(1) NOT NULL DEFAULT 0,
      budget_period VARCHAR(20) NULL,
      default_budget_amount DECIMAL(14,2) NULL,
      allow_budget_exceed TINYINT(1) NOT NULL DEFAULT 0,
      budget_exceed_limit_percent DECIMAL(8,2) NULL,
      approval_required TINYINT(1) NOT NULL DEFAULT 1,
      approval_limit DECIMAL(14,2) NULL,
      require_supporting_document TINYINT(1) NOT NULL DEFAULT 1,
      require_remarks TINYINT(1) NOT NULL DEFAULT 0,
      branch_wise_budget TINYINT(1) NOT NULL DEFAULT 0,
      allow_central_office_usage TINYINT(1) NOT NULL DEFAULT 0,
      is_system_category TINYINT(1) NOT NULL DEFAULT 0,
      display_order INT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_cost_category_code (category_code),
      INDEX idx_cost_category_parent (parent_category_id),
      INDEX idx_cost_category_type (category_type),
      INDEX idx_cost_category_nature (cost_nature),
      INDEX idx_cost_category_status (status),
      INDEX idx_cost_category_expense_group (expense_account_group_id),
      INDEX idx_cost_category_ledger (expense_ledger_account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCategoryBranchMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      category_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cost_category_branch (category_id, branch_id),
      INDEX idx_ccb_category (category_id),
      INDEX idx_ccb_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCategoryDepartmentMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      category_id BIGINT NOT NULL,
      department_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cost_category_department (category_id, department_id),
      INDEX idx_ccd_category (category_id),
      INDEX idx_ccd_department (department_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCategoryCostCenterMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      category_id BIGINT NOT NULL,
      cost_center_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_cost_category_cost_center (category_id, cost_center_id),
      INDEX idx_ccc_category (category_id),
      INDEX idx_ccc_cost_center (cost_center_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCostCategoryStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      category_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_cost_category_status_history (category_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStandardNarration (
      narration_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      narration_code VARCHAR(30) NOT NULL,
      narration_title VARCHAR(200) NOT NULL,
      narration_type VARCHAR(40) NOT NULL,
      narration_template TEXT NOT NULL,
      description TEXT NULL,
      branch_scope VARCHAR(30) NOT NULL DEFAULT 'All Branches',
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      allow_manual_editing TINYINT(1) NOT NULL DEFAULT 1,
      display_order INT NULL,
      effective_from DATE NULL,
      effective_to DATE NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_standard_narration_code (narration_code),
      INDEX idx_standard_narration_type (narration_type),
      INDEX idx_standard_narration_status (status),
      INDEX idx_standard_narration_default (is_default),
      INDEX idx_standard_narration_scope (branch_scope)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn(
    'tblStandardNarration',
    'ledger_account_id',
    'BIGINT NULL AFTER description'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStandardNarrationVoucherType (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      narration_id BIGINT NOT NULL,
      voucher_type VARCHAR(40) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_narration_voucher (narration_id, voucher_type),
      INDEX idx_snvt_narration (narration_id),
      INDEX idx_snvt_voucher (voucher_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStandardNarrationBranch (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      narration_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_narration_branch (narration_id, branch_id),
      INDEX idx_snb_narration (narration_id),
      INDEX idx_snb_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStandardNarrationStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      narration_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_standard_narration_status_history (narration_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTransactionType (
      transaction_type_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      transaction_type_code VARCHAR(30) NOT NULL,
      transaction_type_name VARCHAR(150) NOT NULL,
      short_name VARCHAR(50) NULL,
      transaction_category VARCHAR(40) NOT NULL,
      transaction_nature VARCHAR(30) NOT NULL,
      description TEXT NULL,
      voucher_type VARCHAR(40) NOT NULL,
      default_voucher_prefix VARCHAR(20) NULL,
      auto_voucher_number TINYINT(1) NOT NULL DEFAULT 1,
      allow_manual_voucher_number TINYINT(1) NOT NULL DEFAULT 0,
      require_narration TINYINT(1) NOT NULL DEFAULT 1,
      default_narration_id BIGINT NULL,
      require_reference_number TINYINT(1) NOT NULL DEFAULT 0,
      require_attachment TINYINT(1) NOT NULL DEFAULT 0,
      default_debit_account_id BIGINT NULL,
      default_credit_account_id BIGINT NULL,
      allow_account_override TINYINT(1) NOT NULL DEFAULT 1,
      require_cost_category TINYINT(1) NOT NULL DEFAULT 0,
      require_cost_center TINYINT(1) NOT NULL DEFAULT 0,
      require_branch TINYINT(1) NOT NULL DEFAULT 1,
      require_agent TINYINT(1) NOT NULL DEFAULT 0,
      require_member TINYINT(1) NOT NULL DEFAULT 0,
      require_chit_group TINYINT(1) NOT NULL DEFAULT 0,
      allow_backdated_transaction TINYINT(1) NOT NULL DEFAULT 0,
      maximum_backdate_days INT NULL,
      require_approval TINYINT(1) NOT NULL DEFAULT 0,
      approval_level VARCHAR(30) NULL,
      minimum_transaction_amount DECIMAL(14,2) NULL,
      maximum_transaction_amount DECIMAL(14,2) NULL,
      allow_partial_payment TINYINT(1) NOT NULL DEFAULT 0,
      allow_multiple_accounts TINYINT(1) NOT NULL DEFAULT 0,
      allow_multiple_branches TINYINT(1) NOT NULL DEFAULT 0,
      allow_reversal TINYINT(1) NOT NULL DEFAULT 1,
      require_supporting_document TINYINT(1) NOT NULL DEFAULT 0,
      branch_scope VARCHAR(30) NOT NULL DEFAULT 'All Branches',
      display_order INT NULL,
      effective_from DATE NULL,
      effective_to DATE NULL,
      is_system_type TINYINT(1) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_transaction_type_code (transaction_type_code),
      INDEX idx_transaction_type_category (transaction_category),
      INDEX idx_transaction_type_nature (transaction_nature),
      INDEX idx_transaction_type_voucher (voucher_type),
      INDEX idx_transaction_type_status (status),
      INDEX idx_transaction_type_approval (require_approval)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblTransactionType', 'series_type', 'VARCHAR(20) NULL AFTER short_name');
  await ensureColumn('tblTransactionType', 'vat_type', 'VARCHAR(20) NULL AFTER series_type');
  await ensureColumn(
    'tblTransactionType',
    'voucher_series',
    'VARCHAR(100) NULL AFTER vat_type'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTransactionTypeBranch (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      transaction_type_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tt_branch (transaction_type_id, branch_id),
      INDEX idx_ttb_type (transaction_type_id),
      INDEX idx_ttb_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTransactionTypeRole (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      transaction_type_id BIGINT NOT NULL,
      role_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tt_role (transaction_type_id, role_id),
      INDEX idx_ttr_type (transaction_type_id),
      INDEX idx_ttr_role (role_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTransactionTypeUser (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      transaction_type_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tt_user (transaction_type_id, user_id),
      INDEX idx_ttu_type (transaction_type_id),
      INDEX idx_ttu_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTransactionTypeStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      transaction_type_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_transaction_type_status_history (transaction_type_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountBudget (
      budget_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      budget_code VARCHAR(30) NOT NULL,
      budget_name VARCHAR(150) NOT NULL,
      financial_year_id BIGINT NOT NULL,
      budget_period VARCHAR(30) NOT NULL,
      budget_type VARCHAR(40) NOT NULL,
      branch_id BIGINT NOT NULL,
      description TEXT NULL,
      account_group_id BIGINT NOT NULL,
      ledger_account_id BIGINT NOT NULL,
      cost_category_id BIGINT NULL,
      cost_center_id BIGINT NULL,
      department_id BIGINT NULL,
      annual_budget_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      allocation_method VARCHAR(40) NOT NULL DEFAULT 'Equal Distribution',
      carry_forward_unused TINYINT(1) NOT NULL DEFAULT 0,
      allow_budget_exceed TINYINT(1) NOT NULL DEFAULT 0,
      maximum_exceed_percentage DECIMAL(8,2) NULL,
      require_approval_for_exceed TINYINT(1) NOT NULL DEFAULT 0,
      approval_required TINYINT(1) NOT NULL DEFAULT 0,
      approval_level VARCHAR(30) NULL,
      budget_owner_id BIGINT NULL,
      approved_by BIGINT NULL,
      approval_date DATETIME NULL,
      allow_budget_revision TINYINT(1) NOT NULL DEFAULT 1,
      revision_approval_required TINYINT(1) NOT NULL DEFAULT 0,
      remarks TEXT NULL,
      actual_utilized DECIMAL(14,2) NOT NULL DEFAULT 0,
      status VARCHAR(20) NOT NULL DEFAULT 'Draft',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_account_budget_code (budget_code),
      INDEX idx_account_budget_fy (financial_year_id),
      INDEX idx_account_budget_branch (branch_id),
      INDEX idx_account_budget_account (ledger_account_id),
      INDEX idx_account_budget_group (account_group_id),
      INDEX idx_account_budget_status (status),
      INDEX idx_account_budget_period (budget_period)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountBudgetAllocation (
      allocation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      budget_id BIGINT NOT NULL,
      period_key VARCHAR(40) NOT NULL,
      period_label VARCHAR(60) NOT NULL,
      period_order INT NOT NULL DEFAULT 0,
      allocation_percentage DECIMAL(8,2) NULL,
      budget_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      actual_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_budget_period (budget_id, period_key),
      INDEX idx_aba_budget (budget_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountBudgetStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      budget_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_account_budget_status_history (budget_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBank (
      bank_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      bank_code VARCHAR(30) NOT NULL,
      bank_name VARCHAR(150) NOT NULL,
      bank_short_name VARCHAR(50) NULL,
      bank_type VARCHAR(40) NOT NULL,
      description TEXT NULL,
      account_holder_name VARCHAR(150) NOT NULL,
      account_number_encrypted TEXT NOT NULL,
      account_number_last4 VARCHAR(4) NULL,
      account_type VARCHAR(40) NOT NULL,
      ifsc_code VARCHAR(20) NOT NULL,
      micr_code VARCHAR(20) NULL,
      bank_branch_name VARCHAR(150) NOT NULL,
      branch_address TEXT NULL,
      city VARCHAR(100) NULL,
      district VARCHAR(100) NULL,
      state VARCHAR(100) NULL,
      pincode VARCHAR(12) NULL,
      company_name VARCHAR(150) NULL,
      branch_scope VARCHAR(30) NOT NULL DEFAULT 'All Branches',
      default_branch_id BIGINT NULL,
      responsible_person_id BIGINT NULL,
      linked_ledger_account_id BIGINT NULL,
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      opening_balance_type VARCHAR(10) NOT NULL DEFAULT 'Debit',
      opening_balance_date DATE NULL,
      current_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      reconciliation_required TINYINT(1) NOT NULL DEFAULT 1,
      reconciliation_pending TINYINT(1) NOT NULL DEFAULT 0,
      allow_direct_posting TINYINT(1) NOT NULL DEFAULT 1,
      allow_bank_transfers TINYINT(1) NOT NULL DEFAULT 1,
      allow_cheque_transactions TINYINT(1) NOT NULL DEFAULT 1,
      allow_online_transactions TINYINT(1) NOT NULL DEFAULT 1,
      upi_id VARCHAR(100) NULL,
      upi_enabled TINYINT(1) NOT NULL DEFAULT 0,
      net_banking_enabled TINYINT(1) NOT NULL DEFAULT 0,
      neft_enabled TINYINT(1) NOT NULL DEFAULT 1,
      rtgs_enabled TINYINT(1) NOT NULL DEFAULT 1,
      imps_enabled TINYINT(1) NOT NULL DEFAULT 1,
      cheque_enabled TINYINT(1) NOT NULL DEFAULT 1,
      minimum_transfer_amount DECIMAL(14,2) NULL,
      maximum_transfer_amount DECIMAL(14,2) NULL,
      approval_required TINYINT(1) NOT NULL DEFAULT 0,
      approval_level VARCHAR(30) NULL,
      customer_id VARCHAR(50) NULL,
      bank_contact_number VARCHAR(20) NULL,
      bank_email VARCHAR(150) NULL,
      relationship_manager VARCHAR(150) NULL,
      account_opening_date DATE NULL,
      account_closing_date DATE NULL,
      supporting_documents TEXT NULL,
      remarks TEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_bank_code (bank_code),
      INDEX idx_bank_name (bank_name),
      INDEX idx_bank_type (bank_type),
      INDEX idx_bank_status (status),
      INDEX idx_bank_ifsc (ifsc_code),
      INDEX idx_bank_ledger (linked_ledger_account_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBankBranchMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      bank_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_bank_branch (bank_id, branch_id),
      INDEX idx_bbm_bank (bank_id),
      INDEX idx_bbm_branch (branch_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBankUsageMapping (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      bank_id BIGINT NOT NULL,
      usage_type VARCHAR(40) NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_bank_usage (bank_id, usage_type),
      INDEX idx_bum_bank (bank_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBankStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      bank_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_bank_status_history (bank_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTRBook (
      tr_book_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      tr_book_code VARCHAR(30) NOT NULL,
      tr_book_name VARCHAR(150) NOT NULL,
      tr_book_type VARCHAR(50) NOT NULL,
      book_number VARCHAR(50) NULL,
      description TEXT NULL,
      company_name VARCHAR(150) NOT NULL DEFAULT 'Chit Care',
      branch_id BIGINT NOT NULL,
      department_id BIGINT NULL,
      responsible_person_id BIGINT NULL,
      financial_year_id BIGINT NOT NULL,
      linked_account_group_id BIGINT NULL,
      linked_ledger_account_id BIGINT NOT NULL,
      linked_bank_id BIGINT NULL,
      account_nature VARCHAR(20) NULL,
      opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      opening_balance_type VARCHAR(10) NOT NULL DEFAULT 'Debit',
      opening_balance_date DATE NOT NULL,
      current_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      voucher_number_prefix VARCHAR(20) NULL,
      auto_number_generation TINYINT(1) NOT NULL DEFAULT 1,
      starting_number INT NOT NULL DEFAULT 1,
      number_reset_frequency VARCHAR(30) NOT NULL DEFAULT 'Never',
      allow_backdated_entries TINYINT(1) NOT NULL DEFAULT 0,
      backdate_limit_days INT NULL,
      require_narration TINYINT(1) NOT NULL DEFAULT 1,
      require_reference_number TINYINT(1) NOT NULL DEFAULT 0,
      allow_manual_entry TINYINT(1) NOT NULL DEFAULT 1,
      require_approval TINYINT(1) NOT NULL DEFAULT 0,
      display_order INT NULL,
      allow_view TINYINT(1) NOT NULL DEFAULT 1,
      allow_entry TINYINT(1) NOT NULL DEFAULT 1,
      allow_edit TINYINT(1) NOT NULL DEFAULT 1,
      allow_approval TINYINT(1) NOT NULL DEFAULT 0,
      allow_export TINYINT(1) NOT NULL DEFAULT 1,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_tr_book_code (tr_book_code),
      INDEX idx_tr_book_type (tr_book_type),
      INDEX idx_tr_book_branch (branch_id),
      INDEX idx_tr_book_fy (financial_year_id),
      INDEX idx_tr_book_ledger (linked_ledger_account_id),
      INDEX idx_tr_book_bank (linked_bank_id),
      INDEX idx_tr_book_status (status),
      INDEX idx_tr_book_active_ledger (branch_id, financial_year_id, linked_ledger_account_id, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTRBookAllowedRole (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      tr_book_id BIGINT NOT NULL,
      role_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tr_book_role (tr_book_id, role_id),
      INDEX idx_trbar_book (tr_book_id),
      INDEX idx_trbar_role (role_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTRBookAllowedUser (
      mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      tr_book_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_tr_book_user (tr_book_id, user_id),
      INDEX idx_trbau_book (tr_book_id),
      INDEX idx_trbau_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblTRBookStatusHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      tr_book_id BIGINT NOT NULL,
      from_status VARCHAR(30) NULL,
      to_status VARCHAR(30) NOT NULL,
      remarks TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_tr_book_status_history (tr_book_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffTRBookEntry (
      entry_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      book_series VARCHAR(50) NOT NULL,
      book_no INT NOT NULL,
      from_no INT NOT NULL,
      to_no INT NOT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_staff_tr_book_series_no (book_series, book_no),
      INDEX idx_staff_tr_book_series (book_series),
      INDEX idx_staff_tr_book_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblStaffTRBookIssue (
      issue_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      entry_id BIGINT NOT NULL,
      book_series VARCHAR(50) NOT NULL,
      book_no INT NOT NULL,
      allotted_date DATE NOT NULL,
      allotted_to_user_id BIGINT NULL,
      allotted_to_staff_id BIGINT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_staff_tr_book_issue_entry (entry_id),
      INDEX idx_staff_tr_book_issue_series (book_series),
      INDEX idx_staff_tr_book_issue_allotted_to (allotted_to_user_id),
      INDEX idx_staff_tr_book_issue_allotted_staff (allotted_to_staff_id),
      INDEX idx_staff_tr_book_issue_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblStaffTRBookIssue', 'allotted_to_staff_id', 'BIGINT NULL AFTER allotted_to_user_id');
  await pool.query(
    `ALTER TABLE tblStaffTRBookIssue MODIFY COLUMN allotted_to_user_id BIGINT NULL`
  );
  await pool.query(
    `UPDATE tblStaffTRBookIssue i
     INNER JOIN tblStaffDetails s ON s.user_id = i.allotted_to_user_id AND s.isPublish = 1
     SET i.allotted_to_staff_id = s.staff_id
     WHERE i.allotted_to_staff_id IS NULL AND i.allotted_to_user_id IS NOT NULL`
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCourt (
      court_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      court_code VARCHAR(30) NOT NULL,
      court_name VARCHAR(150) NOT NULL,
      court_short VARCHAR(50) NOT NULL,
      branch_id BIGINT NOT NULL,
      city_id BIGINT NULL,
      city_name VARCHAR(100) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_court_code (court_code),
      UNIQUE KEY uq_court_branch_short (branch_id, court_short),
      INDEX idx_court_branch (branch_id),
      INDEX idx_court_status (status),
      INDEX idx_court_city (city_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAdvocate (
      advocate_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      advocate_code VARCHAR(30) NOT NULL,
      advocate_name VARCHAR(150) NOT NULL,
      advocate_short VARCHAR(50) NOT NULL,
      branch_id BIGINT NOT NULL,
      appointment_date DATE NOT NULL,
      city_id BIGINT NULL,
      city_name VARCHAR(100) NULL,
      address TEXT NULL,
      address1 VARCHAR(255) NULL,
      address2 VARCHAR(255) NULL,
      address3 VARCHAR(255) NULL,
      phone_off1 VARCHAR(30) NULL,
      phone_off2 VARCHAR(30) NULL,
      phone_res1 VARCHAR(30) NULL,
      phone_res2 VARCHAR(30) NULL,
      mobile VARCHAR(30) NULL,
      email VARCHAR(150) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_advocate_code (advocate_code),
      INDEX idx_advocate_branch (branch_id),
      INDEX idx_advocate_status (status),
      INDEX idx_advocate_appointment (appointment_date),
      INDEX idx_advocate_city (city_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const advocateColumns: Array<[string, string]> = [
    ['address1', 'VARCHAR(255) NULL AFTER address'],
    ['address2', 'VARCHAR(255) NULL AFTER address1'],
    ['address3', 'VARCHAR(255) NULL AFTER address2'],
    ['phone_off1', 'VARCHAR(30) NULL AFTER address3'],
    ['phone_off2', 'VARCHAR(30) NULL AFTER phone_off1'],
    ['phone_res1', 'VARCHAR(30) NULL AFTER phone_off2'],
    ['phone_res2', 'VARCHAR(30) NULL AFTER phone_res1'],
    ['mobile', 'VARCHAR(30) NULL AFTER phone_res2'],
    ['email', 'VARCHAR(150) NULL AFTER mobile'],
  ];
  for (const [column, definition] of advocateColumns) {
    await ensureColumn('tblAdvocate', column, definition);
  }
  // One-time copy: legacy address → address1 when address1 is empty
  try {
    await pool.query(
      `UPDATE tblAdvocate
       SET address1 = address
       WHERE (address1 IS NULL OR TRIM(address1) = '')
         AND address IS NOT NULL
         AND TRIM(address) <> ''`
    );
  } catch {
    // ignore if address column missing on unexpected schema
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitCause (
      suit_cause_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      suit_cause_code VARCHAR(30) NOT NULL,
      suit_cause_name VARCHAR(150) NOT NULL,
      description TEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_suit_cause_code (suit_cause_code),
      UNIQUE KEY uq_suit_cause_name (suit_cause_name),
      INDEX idx_suit_cause_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceCountry (
      country_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      country_code VARCHAR(30) NOT NULL,
      country_name VARCHAR(150) NOT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_country_code (country_code),
      INDEX idx_place_country_name (country_name),
      INDEX idx_place_country_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceState (
      state_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      state_code VARCHAR(30) NOT NULL,
      state_name VARCHAR(150) NOT NULL,
      country_id BIGINT NOT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_state_code (state_code),
      INDEX idx_place_state_country (country_id),
      INDEX idx_place_state_name (state_name),
      INDEX idx_place_state_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceDistrict (
      district_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      district_code VARCHAR(30) NOT NULL,
      district_name VARCHAR(150) NOT NULL,
      country_id BIGINT NOT NULL,
      state_id BIGINT NOT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_district_code (district_code),
      INDEX idx_place_district_country (country_id),
      INDEX idx_place_district_state (state_id),
      INDEX idx_place_district_name (district_name),
      INDEX idx_place_district_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceCity (
      city_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      city_code VARCHAR(30) NOT NULL,
      city_name VARCHAR(150) NOT NULL,
      country_id BIGINT NOT NULL,
      state_id BIGINT NOT NULL,
      district_id BIGINT NOT NULL,
      city_short_code VARCHAR(30) NULL,
      pincode VARCHAR(10) NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_city_code (city_code),
      INDEX idx_place_city_country (country_id),
      INDEX idx_place_city_state (state_id),
      INDEX idx_place_city_district (district_id),
      INDEX idx_place_city_name (city_name),
      INDEX idx_place_city_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceRoute (
      route_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      route_code VARCHAR(30) NOT NULL,
      route_name VARCHAR(150) NOT NULL,
      country_id BIGINT NOT NULL,
      state_id BIGINT NOT NULL,
      district_id BIGINT NOT NULL,
      city_id BIGINT NOT NULL,
      branch_id BIGINT NULL,
      description TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_route_code (route_code),
      INDEX idx_place_route_country (country_id),
      INDEX idx_place_route_state (state_id),
      INDEX idx_place_route_district (district_id),
      INDEX idx_place_route_city (city_id),
      INDEX idx_place_route_branch (branch_id),
      INDEX idx_place_route_name (route_name),
      INDEX idx_place_route_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceArea (
      area_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      area_code VARCHAR(30) NOT NULL,
      area_name VARCHAR(150) NOT NULL,
      country_id BIGINT NOT NULL,
      state_id BIGINT NOT NULL,
      district_id BIGINT NOT NULL,
      city_id BIGINT NOT NULL,
      route_id BIGINT NULL,
      branch_id BIGINT NULL,
      pincode VARCHAR(10) NULL,
      description TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_area_code (area_code),
      INDEX idx_place_area_country (country_id),
      INDEX idx_place_area_state (state_id),
      INDEX idx_place_area_district (district_id),
      INDEX idx_place_area_city (city_id),
      INDEX idx_place_area_route (route_id),
      INDEX idx_place_area_branch (branch_id),
      INDEX idx_place_area_name (area_name),
      INDEX idx_place_area_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblPlaceRoute', 'branch_id', 'BIGINT NULL AFTER city_id');
  await ensureColumn('tblPlaceArea', 'branch_id', 'BIGINT NULL AFTER route_id');
  await ensureIndex('tblPlaceRoute', 'idx_place_route_branch', '(branch_id)');
  await ensureIndex('tblPlaceArea', 'idx_place_area_branch', '(branch_id)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPlaceBank (
      bank_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      bank_name VARCHAR(150) NOT NULL,
      bank_code VARCHAR(50) NOT NULL,
      account_number VARCHAR(50) NULL,
      place_name VARCHAR(150) NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_place_bank_code (bank_code),
      INDEX idx_place_bank_name (bank_name),
      INDEX idx_place_bank_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblLegalHandover (
      handover_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      handover_reference VARCHAR(30) NOT NULL,
      branch_id BIGINT NOT NULL,
      chit_group_id BIGINT NOT NULL,
      group_member_id BIGINT NOT NULL,
      member_id BIGINT NOT NULL,
      chit_number VARCHAR(30) NULL,
      subscriber_name VARCHAR(150) NOT NULL,
      chit_agreement_date DATE NULL,
      declaration_date DATE NULL,
      rate_of_interest DECIMAL(8,4) NOT NULL DEFAULT 0,
      principal_outstanding DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_dues DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      penalty_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      other_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_claim_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      handover_date DATE NULL,
      legal_department_id BIGINT NULL,
      assigned_advocate_id BIGINT NULL,
      handover_remarks TEXT NULL,
      supporting_documents TEXT NULL,
      handover_status VARCHAR(30) NOT NULL DEFAULT 'Draft',
      financial_snapshot_json LONGTEXT NULL,
      installment_snapshot_json LONGTEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_legal_handover_ref (handover_reference),
      INDEX idx_lh_branch (branch_id),
      INDEX idx_lh_group (chit_group_id),
      INDEX idx_lh_member (member_id),
      INDEX idx_lh_status (handover_status),
      INDEX idx_lh_active_case (chit_group_id, group_member_id, handover_status, status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCompanySettings (
      company_setting_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      company_name VARCHAR(150) NOT NULL,
      company_short_name VARCHAR(50) NULL,
      company_code VARCHAR(30) NULL,
      company_logo TEXT NULL,
      company_address TEXT NULL,
      country_id BIGINT NULL,
      state_id BIGINT NULL,
      district_id BIGINT NULL,
      city_id BIGINT NULL,
      pincode VARCHAR(12) NULL,
      phone_number VARCHAR(20) NULL,
      email_address VARCHAR(150) NULL,
      website VARCHAR(200) NULL,
      gst_number VARCHAR(30) NULL,
      pan_number VARCHAR(20) NULL,
      cin_number VARCHAR(30) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      UNIQUE KEY uq_company_settings_code (company_code),
      INDEX idx_company_settings_country (country_id),
      INDEX idx_company_settings_state (state_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblGeneralPreferences (
      general_preference_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      country VARCHAR(100) NULL,
      default_language VARCHAR(50) NULL,
      time_zone VARCHAR(80) NULL,
      date_format VARCHAR(20) NULL,
      time_format VARCHAR(20) NULL,
      currency VARCHAR(20) NULL,
      currency_symbol VARCHAR(10) NULL,
      decimal_places TINYINT NULL DEFAULT 2,
      number_format VARCHAR(30) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblApplicationPreferences (
      application_preference_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      default_dashboard VARCHAR(100) NULL,
      default_landing_page VARCHAR(150) NULL,
      default_page_size INT NULL DEFAULT 25,
      enable_dark_mode TINYINT(1) NOT NULL DEFAULT 0,
      default_theme VARCHAR(50) NULL,
      first_day_of_week VARCHAR(20) NULL,
      enable_confirm_before_delete TINYINT(1) NOT NULL DEFAULT 1,
      enable_confirm_before_logout TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblDefaultSettings (
      default_setting_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      default_branch_id BIGINT NULL,
      default_financial_year_id BIGINT NULL,
      default_receipt_date VARCHAR(30) NULL,
      default_voucher_date VARCHAR(30) NULL,
      default_transaction_mode VARCHAR(30) NULL,
      default_print_format VARCHAR(30) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      updated_by BIGINT NULL,
      INDEX idx_default_settings_branch (default_branch_id),
      INDEX idx_default_settings_fy (default_financial_year_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSettingsHistory (
      history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      section VARCHAR(50) NOT NULL,
      field_key VARCHAR(80) NOT NULL,
      old_value TEXT NULL,
      new_value TEXT NULL,
      changed_by BIGINT NULL,
      changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_settings_history_section (section),
      INDEX idx_settings_history_changed_at (changed_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountsPosting (
      posting_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      posting_name VARCHAR(150) NOT NULL,
      transaction_type VARCHAR(80) NOT NULL,
      debit_account_id BIGINT NOT NULL,
      credit_account_id BIGINT NOT NULL,
      branch_id BIGINT NOT NULL,
      chit_group_id BIGINT NULL,
      effective_from DATE NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      remarks TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_accounts_posting_branch (branch_id),
      INDEX idx_accounts_posting_type (transaction_type),
      INDEX idx_accounts_posting_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMonthlyAccountsPosting (
      posting_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id INT NOT NULL,
      month TINYINT NOT NULL,
      year SMALLINT NOT NULL,
      posting_type ENUM('Auction', 'PettyCash') NOT NULL,
      status ENUM('Posted', 'Failed') NOT NULL DEFAULT 'Posted',
      posted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_monthly_posting_branch (branch_id),
      INDEX idx_monthly_posting_period (year, month),
      INDEX idx_monthly_posting_type (posting_type)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblReportFooter (
      footer_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      column1 VARCHAR(150) NULL,
      column2 VARCHAR(150) NULL,
      column3 VARCHAR(150) NULL,
      column4 VARCHAR(150) NULL,
      column5 VARCHAR(150) NULL,
      column6 VARCHAR(150) NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_report_footer_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblFooterConfiguration (
      footer_config_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      configuration_name VARCHAR(150) NOT NULL,
      document_types JSON NOT NULL,
      company_name VARCHAR(150) NULL,
      company_address TEXT NULL,
      phone_number VARCHAR(20) NULL,
      email_address VARCHAR(150) NULL,
      website VARCHAR(200) NULL,
      footer_text TEXT NULL,
      terms_and_conditions TEXT NULL,
      authorized_person_name VARCHAR(150) NULL,
      designation VARCHAR(100) NULL,
      signature_image TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_footer_config_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblScreenFooterConfig (
      screen_footer_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      module_key VARCHAR(80) NOT NULL,
      module_name VARCHAR(150) NOT NULL,
      sub_module VARCHAR(150) NOT NULL,
      screen_key VARCHAR(120) NOT NULL,
      screen_name VARCHAR(180) NOT NULL,
      footer_text VARCHAR(500) NOT NULL DEFAULT '',
      selected TINYINT(1) NOT NULL DEFAULT 1,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_screen_footer (module_key, sub_module, screen_key),
      INDEX idx_screen_footer_module (module_key),
      INDEX idx_screen_footer_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblWrongPosting (
      wrong_posting_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      posted_date DATE NOT NULL,
      credit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      debit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      voucher_ref VARCHAR(80) NULL,
      remarks TEXT NULL,
      status ENUM('Open', 'Corrected', 'Cancelled') NOT NULL DEFAULT 'Open',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_wrong_post_branch (branch_id),
      INDEX idx_wrong_post_date (posted_date),
      INDEX idx_wrong_post_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblDatabaseBackup (
      backup_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      backup_name VARCHAR(180) NOT NULL,
      file_name VARCHAR(255) NULL,
      file_path VARCHAR(500) NULL,
      file_size BIGINT NOT NULL DEFAULT 0,
      note TEXT NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'Completed',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_db_backup_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblReceipt (
      receipt_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      receipt_number VARCHAR(40) NOT NULL,
      receipt_date DATE NOT NULL,
      receipt_type VARCHAR(20) NULL DEFAULT 'Member',
      subscriber_name VARCHAR(150) NOT NULL,
      subscriber_code VARCHAR(40) NULL,
      chit_group_name VARCHAR(150) NULL,
      ticket_number VARCHAR(40) NULL,
      payment_mode VARCHAR(40) NULL,
      mode VARCHAR(60) NULL,
      transaction_reference VARCHAR(80) NULL,
      receipt_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      branch_id BIGINT NULL,
      collection_at_branch_id BIGINT NULL,
      collection_agent_id BIGINT NULL,
      debit_account_id BIGINT NULL,
      debit_to_label VARCHAR(150) NULL,
      receipt_series VARCHAR(40) NULL,
      receipt_no VARCHAR(40) NULL,
      tr_no VARCHAR(80) NULL,
      tr_date DATE NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      charges DECIMAL(14,2) NULL DEFAULT 0,
      discount DECIMAL(14,2) NULL DEFAULT 0,
      future_amount DECIMAL(14,2) NULL DEFAULT 0,
      incentive DECIMAL(14,2) NULL DEFAULT 0,
      total_charges DECIMAL(14,2) NULL DEFAULT 0,
      subscription_amount DECIMAL(14,2) NULL DEFAULT 0,
      reason VARCHAR(255) NULL,
      adjusted_from VARCHAR(120) NULL,
      adjusted_to VARCHAR(120) NULL,
      installment_from INT NULL,
      installment_to INT NULL,
      bank_charges DECIMAL(14,2) NULL DEFAULT 0,
      penalty DECIMAL(14,2) NULL DEFAULT 0,
      inc_charge DECIMAL(14,2) NULL DEFAULT 0,
      verif_charge DECIMAL(14,2) NULL DEFAULT 0,
      enrollment_fee DECIMAL(14,2) NULL DEFAULT 0,
      other_charges DECIMAL(14,2) NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      cheque_bank VARCHAR(120) NULL,
      cheque_place VARCHAR(120) NULL,
      cheque_amount DECIMAL(14,2) NULL,
      cheque_non_local TINYINT(1) NULL DEFAULT 0,
      same_cheque TINYINT(1) NULL DEFAULT 0,
      less_at_cr DECIMAL(14,2) NULL DEFAULT 0,
      net_due DECIMAL(14,2) NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_receipt_number (receipt_number),
      INDEX idx_receipt_date (receipt_date),
      INDEX idx_receipt_status (status),
      INDEX idx_receipt_type (receipt_type),
      INDEX idx_receipt_branch (branch_id),
      INDEX idx_receipt_group (group_id),
      INDEX idx_receipt_group_member (group_member_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblReceipt', 'receipt_type', "VARCHAR(20) NULL DEFAULT 'Member' AFTER receipt_date");
  await ensureColumn('tblReceipt', 'mode', 'VARCHAR(60) NULL AFTER payment_mode');
  await ensureColumn('tblReceipt', 'collection_at_branch_id', 'BIGINT NULL AFTER branch_id');
  await ensureColumn('tblReceipt', 'collection_agent_id', 'BIGINT NULL AFTER collection_at_branch_id');
  await ensureColumn('tblReceipt', 'debit_account_id', 'BIGINT NULL AFTER collection_agent_id');
  await ensureColumn('tblReceipt', 'debit_to_label', 'VARCHAR(150) NULL AFTER debit_account_id');
  await ensureColumn('tblReceipt', 'receipt_series', 'VARCHAR(40) NULL AFTER debit_to_label');
  await ensureColumn('tblReceipt', 'receipt_no', 'VARCHAR(40) NULL AFTER receipt_series');
  await ensureColumn('tblReceipt', 'tr_no', 'VARCHAR(80) NULL AFTER receipt_no');
  await ensureColumn('tblReceipt', 'tr_date', 'DATE NULL AFTER tr_no');
  await ensureColumn('tblReceipt', 'group_id', 'BIGINT NULL AFTER tr_date');
  await ensureColumn('tblReceipt', 'group_member_id', 'BIGINT NULL AFTER group_id');
  await ensureColumn('tblReceipt', 'charges', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER receipt_amount');
  await ensureColumn('tblReceipt', 'discount', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER charges');
  await ensureColumn('tblReceipt', 'future_amount', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER discount');
  await ensureColumn('tblReceipt', 'incentive', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER future_amount');
  await ensureColumn('tblReceipt', 'total_charges', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER incentive');
  await ensureColumn('tblReceipt', 'subscription_amount', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER total_charges');
  await ensureColumn('tblReceipt', 'reason', 'VARCHAR(255) NULL AFTER subscription_amount');
  await ensureColumn('tblReceipt', 'adjusted_from', 'VARCHAR(120) NULL AFTER reason');
  await ensureColumn('tblReceipt', 'adjusted_to', 'VARCHAR(120) NULL AFTER adjusted_from');
  await ensureColumn('tblReceipt', 'installment_from', 'INT NULL AFTER adjusted_to');
  await ensureColumn('tblReceipt', 'installment_to', 'INT NULL AFTER installment_from');
  await ensureColumn('tblReceipt', 'bank_charges', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER installment_to');
  await ensureColumn('tblReceipt', 'penalty', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER bank_charges');
  await ensureColumn('tblReceipt', 'inc_charge', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER penalty');
  await ensureColumn('tblReceipt', 'verif_charge', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER inc_charge');
  await ensureColumn('tblReceipt', 'enrollment_fee', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER verif_charge');
  await ensureColumn('tblReceipt', 'other_charges', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER enrollment_fee');
  await ensureColumn('tblReceipt', 'cheque_number', 'VARCHAR(60) NULL AFTER other_charges');
  await ensureColumn('tblReceipt', 'cheque_date', 'DATE NULL AFTER cheque_number');
  await ensureColumn('tblReceipt', 'cheque_bank', 'VARCHAR(120) NULL AFTER cheque_date');
  await ensureColumn('tblReceipt', 'cheque_place', 'VARCHAR(120) NULL AFTER cheque_bank');
  await ensureColumn('tblReceipt', 'cheque_amount', 'DECIMAL(14,2) NULL AFTER cheque_place');
  await ensureColumn('tblReceipt', 'cheque_non_local', 'TINYINT(1) NULL DEFAULT 0 AFTER cheque_amount');
  await ensureColumn('tblReceipt', 'same_cheque', 'TINYINT(1) NULL DEFAULT 0 AFTER cheque_non_local');
  await ensureColumn('tblReceipt', 'less_at_cr', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER same_cheque');
  await ensureColumn('tblReceipt', 'net_due', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER less_at_cr');
  await ensureIndex('tblReceipt', 'idx_receipt_type', '(receipt_type)');
  await ensureIndex('tblReceipt', 'idx_receipt_branch', '(branch_id)');
  await ensureIndex('tblReceipt', 'idx_receipt_group', '(group_id)');
  await ensureIndex('tblReceipt', 'idx_receipt_group_member', '(group_member_id)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblReceiptSelfChitLine (
      line_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      receipt_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      group_name VARCHAR(150) NULL,
      chit_no VARCHAR(40) NULL,
      outstanding DECIMAL(14,2) NOT NULL DEFAULT 0,
      adj_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      bank_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      penalty DECIMAL(14,2) NOT NULL DEFAULT 0,
      adj_months VARCHAR(80) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_receipt_self_chit_line_receipt (receipt_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblReceiptCancellation (
      cancellation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      receipt_id BIGINT NULL,
      receipt_number VARCHAR(40) NOT NULL,
      cancellation_date DATE NOT NULL,
      cancellation_reason VARCHAR(80) NOT NULL,
      additional_remarks TEXT NULL,
      requested_by BIGINT NULL,
      approved_by BIGINT NULL,
      approval_status ENUM('Pending', 'Approved', 'Rejected') NOT NULL DEFAULT 'Pending',
      cancellation_status ENUM('Pending', 'Cancelled') NOT NULL DEFAULT 'Pending',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_receipt_cancel_receipt (receipt_id),
      INDEX idx_receipt_cancel_approval (approval_status),
      INDEX idx_receipt_cancel_status (cancellation_status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn('tblReceiptCancellation', 'branch_id', 'BIGINT NULL AFTER receipt_id');
  await ensureColumn(
    'tblReceiptCancellation',
    'subscriber_name',
    'VARCHAR(150) NULL AFTER receipt_number'
  );
  await ensureColumn(
    'tblReceiptCancellation',
    'group_code',
    'VARCHAR(80) NULL AFTER subscriber_name'
  );
  await ensureColumn('tblReceiptCancellation', 'ticket_number', 'VARCHAR(40) NULL AFTER group_code');
  await ensureColumn('tblReceiptCancellation', 'mode', 'VARCHAR(40) NULL AFTER ticket_number');
  await ensureColumn('tblReceiptCancellation', 'receipt_series', 'VARCHAR(40) NULL AFTER mode');
  await ensureColumn(
    'tblReceiptCancellation',
    'receipt_amount',
    'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER receipt_series'
  );
  await ensureColumn(
    'tblReceiptCancellation',
    'receipt_date',
    'DATE NULL AFTER cancellation_date'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSubscriptionRefund (
      refund_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      refund_date DATE NOT NULL,
      make_payment TINYINT(1) NOT NULL DEFAULT 1,
      authorized_by VARCHAR(120) NULL,
      reasons TEXT NULL,
      enrollment_date DATE NULL,
      paid_up_to VARCHAR(80) NULL,
      subscription_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sub_refund_branch (branch_id),
      INDEX idx_sub_refund_group (group_id),
      INDEX idx_sub_refund_group_member (group_member_id),
      INDEX idx_sub_refund_status (status),
      INDEX idx_sub_refund_date (refund_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSubRefPayment (
      payment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      refund_id BIGINT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'SREF',
      payment_no INT NOT NULL DEFAULT 1,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_subref_pay_branch (branch_id),
      INDEX idx_subref_pay_refund (refund_id),
      INDEX idx_subref_pay_group (group_id),
      INDEX idx_subref_pay_date (payment_date),
      INDEX idx_subref_pay_status (status),
      UNIQUE KEY uq_subref_pay_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBidOfferLetter (
      bid_offer_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      received_date DATE NOT NULL,
      bid_offer_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      auctions_from INT NOT NULL DEFAULT 1,
      auctions_to INT NOT NULL DEFAULT 1,
      participant_presence ENUM('Prized Bidder', 'Proxy') NOT NULL DEFAULT 'Prized Bidder',
      participant_name VARCHAR(180) NULL,
      remarks TEXT NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_bid_offer_branch (branch_id),
      INDEX idx_bid_offer_group (group_id),
      INDEX idx_bid_offer_member (group_member_id),
      INDEX idx_bid_offer_status (status),
      INDEX idx_bid_offer_date (received_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAuctionEntry (
      auction_entry_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      bidder_name VARCHAR(180) NULL,
      auction_no INT NOT NULL DEFAULT 1,
      installment_no INT NULL,
      auction_date DATE NOT NULL,
      chit_value DECIMAL(14,2) NOT NULL DEFAULT 0,
      due_date DATE NOT NULL,
      bid_loss DECIMAL(14,2) NOT NULL DEFAULT 0,
      next_auction_date DATE NULL,
      bid_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      bid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      company_commission DECIMAL(14,2) NOT NULL DEFAULT 0,
      list_order INT NULL,
      dividend_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      participant_type VARCHAR(20) NULL,
      subscription_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      minutes_filing_date DATE NULL,
      dividend DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      prized_subscriber_name VARCHAR(180) NULL,
      prized_subscriber_address TEXT NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_auction_entry_branch (branch_id),
      INDEX idx_auction_entry_group (group_id),
      INDEX idx_auction_entry_member (group_member_id),
      INDEX idx_auction_entry_status (status),
      INDEX idx_auction_entry_auction_date (auction_date),
      INDEX idx_auction_entry_group_no (group_id, auction_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn('tblReceipt', 'cheque_status', "VARCHAR(40) NULL AFTER same_cheque");
  await ensureColumn('tblReceipt', 'cheque_status_date', 'DATE NULL AFTER cheque_status');
  await ensureColumn('tblReceipt', 'cheque_bank_charges', 'DECIMAL(14,2) NULL DEFAULT 0 AFTER cheque_status_date');
  await ensureColumn('tblReceipt', 'cheque_prev_status', 'VARCHAR(40) NULL AFTER cheque_bank_charges');
  await ensureColumn('tblReceipt', 'cheque_deposited_date', 'DATE NULL AFTER cheque_prev_status');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBidPayment (
      payment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      paid_to VARCHAR(180) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'BPY',
      payment_no INT NOT NULL DEFAULT 1,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      auction_entry_id BIGINT NULL,
      adj_to VARCHAR(120) NULL,
      chit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      company_commission DECIMAL(14,2) NOT NULL DEFAULT 0,
      bid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      bid_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      bp_adj DECIMAL(14,2) NOT NULL DEFAULT 0,
      bid_adv_adj DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_amt DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      current_installment VARCHAR(80) NULL,
      defaults_count INT NULL DEFAULT 0,
      paid_up_to VARCHAR(80) NULL,
      auction_on DATE NULL,
      inst_month_year VARCHAR(40) NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_bid_pay_branch (branch_id),
      INDEX idx_bid_pay_group (group_id),
      INDEX idx_bid_pay_date (payment_date),
      INDEX idx_bid_pay_status (status),
      UNIQUE KEY uq_bid_pay_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberRemoval (
      removal_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      removal_date DATE NOT NULL,
      make_payment TINYINT(1) NOT NULL DEFAULT 0,
      authorized_by VARCHAR(120) NULL,
      reasons TEXT NULL,
      enrollment_date DATE NULL,
      paid_up_to VARCHAR(80) NULL,
      subscription_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      boc DECIMAL(14,2) NOT NULL DEFAULT 0,
      fortified DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      ucpl VARCHAR(80) NULL,
      mrcl VARCHAR(80) NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_member_removal_branch (branch_id),
      INDEX idx_member_removal_group (group_id),
      INDEX idx_member_removal_date (removal_date),
      INDEX idx_member_removal_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblMemberTransfer (
      transfer_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      transfer_date DATE NOT NULL,
      transferor_name VARCHAR(180) NULL,
      transferee_name VARCHAR(180) NULL,
      transferee_member_id BIGINT NULL,
      business_agent VARCHAR(180) NULL,
      collection_agent VARCHAR(180) NULL,
      authorized_by VARCHAR(120) NULL,
      reasons TEXT NULL,
      address_corr ENUM('Home', 'Office') NULL DEFAULT 'Home',
      enrollment_date DATE NULL,
      transferor_address TEXT NULL,
      transferee_address TEXT NULL,
      nominee_name VARCHAR(180) NULL,
      nominee_relation VARCHAR(80) NULL,
      nominee_age INT NULL,
      fill_subscriber_address TINYINT(1) NOT NULL DEFAULT 0,
      nominee_door_no VARCHAR(60) NULL,
      nominee_street VARCHAR(120) NULL,
      nominee_address VARCHAR(255) NULL,
      nominee_phone VARCHAR(40) NULL,
      nominee_city VARCHAR(80) NULL,
      nominee_district VARCHAR(80) NULL,
      nominee_state VARCHAR(80) NULL,
      nominee_country VARCHAR(80) NULL,
      nominee_pincode VARCHAR(20) NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_member_transfer_branch (branch_id),
      INDEX idx_member_transfer_group (group_id),
      INDEX idx_member_transfer_date (transfer_date),
      INDEX idx_member_transfer_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblRemovalPayment (
      payment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      removal_id BIGINT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      cancel_member VARCHAR(180) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'CMP',
      payment_no INT NOT NULL DEFAULT 1,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      boc DECIMAL(14,2) NOT NULL DEFAULT 0,
      incl_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      forfeited DECIMAL(14,2) NOT NULL DEFAULT 0,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      narration TEXT NULL,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      subscription_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
      stamps_other DECIMAL(14,2) NOT NULL DEFAULT 0,
      receipt_adjustment DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_amt DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      enrollment_date DATE NULL,
      cancelled_on DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_removal_pay_branch (branch_id),
      INDEX idx_removal_pay_group (group_id),
      INDEX idx_removal_pay_date (payment_date),
      INDEX idx_removal_pay_status (status),
      UNIQUE KEY uq_removal_pay_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBadDebitDeclaration (
      declaration_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      declare_date DATE NOT NULL,
      make_payment TINYINT(1) NOT NULL DEFAULT 0,
      authorized_by VARCHAR(120) NULL,
      reasons TEXT NULL,
      enrollment_date DATE NULL,
      paid_up_to VARCHAR(80) NULL,
      subscription_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      boc DECIMAL(14,2) NOT NULL DEFAULT 0,
      fortified DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      ucpl VARCHAR(80) NULL,
      mrcl VARCHAR(80) NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_bad_debit_branch (branch_id),
      INDEX idx_bad_debit_group (group_id),
      INDEX idx_bad_debit_date (declare_date),
      INDEX idx_bad_debit_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblBidAdvance (
      advance_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      paid_to VARCHAR(180) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'BPA',
      payment_no INT NOT NULL DEFAULT 1,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      advance_type ENUM('Loan', 'BidAdvance') NOT NULL DEFAULT 'BidAdvance',
      interest DECIMAL(8,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      adj_to VARCHAR(120) NULL,
      chit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      company_commission DECIMAL(14,2) NOT NULL DEFAULT 0,
      advance_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      less_adj_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
      current_installment VARCHAR(80) NULL,
      defaults_count DECIMAL(14,2) NULL DEFAULT 0,
      paid_up_to VARCHAR(80) NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_bid_adv_branch (branch_id),
      INDEX idx_bid_adv_group (group_id),
      INDEX idx_bid_adv_date (payment_date),
      INDEX idx_bid_adv_status (status),
      UNIQUE KEY uq_bid_adv_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCreditBalanceReturn (
      return_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      paid_to VARCHAR(180) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'CBR',
      payment_no INT NOT NULL DEFAULT 1,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      adj_to VARCHAR(120) NULL,
      payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_cbr_branch (branch_id),
      INDEX idx_cbr_group (group_id),
      INDEX idx_cbr_date (payment_date),
      INDEX idx_cbr_status (status),
      UNIQUE KEY uq_cbr_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblReallotment (
      reallotment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NOT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      reallotment_date DATE NOT NULL,
      authorized_by VARCHAR(120) NULL,
      remarks TEXT NULL,
      enrollment_date DATE NULL,
      removed_date DATE NULL,
      running_installment VARCHAR(80) NULL,
      sub_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      balance_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      prev_other_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      removal_id BIGINT NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_reallot_branch (branch_id),
      INDEX idx_reallot_group (group_id),
      INDEX idx_reallot_date (reallotment_date),
      INDEX idx_reallot_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPenalty (
      penalty_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      group_member_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      member_name VARCHAR(180) NULL,
      transaction_date DATE NOT NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'PNLT',
      payment_no INT NOT NULL DEFAULT 1,
      notice_type VARCHAR(80) NULL,
      notice_date DATE NULL,
      bank_charge DECIMAL(14,2) NOT NULL DEFAULT 0,
      prl_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      others_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      ucpl_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      mrcl_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      previous_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      member_address TEXT NULL,
      enrollment_date DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_penalty_branch (branch_id),
      INDEX idx_penalty_group (group_id),
      INDEX idx_penalty_date (transaction_date),
      INDEX idx_penalty_status (status),
      UNIQUE KEY uq_penalty_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuretyFormIssue (
      issue_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      prized_subscriber VARCHAR(180) NULL,
      issue_date DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_surety_issue_branch (branch_id),
      INDEX idx_surety_issue_group (group_id),
      INDEX idx_surety_issue_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuretyFormIssueGuarantor (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      issue_id BIGINT NOT NULL,
      guarantor_id BIGINT NULL,
      guarantor_name VARCHAR(180) NOT NULL,
      verified_date DATE NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_surety_issue_g_issue (issue_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuretyFormSubmission (
      submission_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      prized_subscriber VARCHAR(180) NULL,
      issue_date DATE NULL,
      submission_date DATE NULL,
      approval_date DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_surety_sub_branch (branch_id),
      INDEX idx_surety_sub_group (group_id),
      INDEX idx_surety_sub_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuretyFormSubmissionGuarantor (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      submission_id BIGINT NOT NULL,
      guarantor_id BIGINT NULL,
      guarantor_name VARCHAR(180) NOT NULL,
      verified_date DATE NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_surety_sub_g_sub (submission_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuretyFormApproval (
      approval_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      prized_subscriber VARCHAR(180) NULL,
      issue_date DATE NULL,
      submission_date DATE NULL,
      approval_date DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_surety_appr_branch (branch_id),
      INDEX idx_surety_appr_group (group_id),
      INDEX idx_surety_appr_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuretyFormApprovalGuarantor (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      approval_id BIGINT NOT NULL,
      guarantor_id BIGINT NULL,
      guarantor_name VARCHAR(180) NOT NULL,
      verified_date DATE NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_surety_appr_g_appr (approval_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitPledge (
      pledge_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      group_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      subscriber_name VARCHAR(180) NULL,
      pledge_date DATE NOT NULL,
      pledge_type VARCHAR(40) NOT NULL DEFAULT 'Chit',
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_chit_pledge_branch (branch_id),
      INDEX idx_chit_pledge_group (group_id),
      INDEX idx_chit_pledge_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblChitPledgeLine (
      id BIGINT AUTO_INCREMENT PRIMARY KEY,
      pledge_id BIGINT NOT NULL,
      pledge_date DATE NULL,
      holder_name VARCHAR(180) NOT NULL,
      holder_group_id BIGINT NULL,
      holder_ticket VARCHAR(40) NULL,
      detail VARCHAR(180) NULL,
      pledge_value DECIMAL(14,2) NOT NULL DEFAULT 0,
      pledge_type VARCHAR(40) NOT NULL DEFAULT 'Chit',
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_chit_pledge_line_pledge (pledge_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentCommissionBill (
      bill_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      agent_id BIGINT NULL,
      agent_name VARCHAR(180) NULL,
      agent_pan VARCHAR(40) NULL,
      include_staff TINYINT(1) NOT NULL DEFAULT 0,
      billing_date DATE NOT NULL,
      voucher_series VARCHAR(40) NOT NULL DEFAULT 'AGCOM',
      voucher_no INT NOT NULL DEFAULT 1,
      business_from DATE NULL,
      business_to DATE NULL,
      tds_percent DECIMAL(8,2) NOT NULL DEFAULT 0,
      total_bill_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      final_bill_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled', 'Pending') NOT NULL DEFAULT 'Pending',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_agcom_bill_branch (branch_id),
      INDEX idx_agcom_bill_agent (agent_id),
      INDEX idx_agcom_bill_date (billing_date),
      INDEX idx_agcom_bill_status (status),
      UNIQUE KEY uq_agcom_bill_series_no (branch_id, voucher_series, voucher_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentCommissionBillLine (
      line_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      bill_id BIGINT NOT NULL,
      selected TINYINT(1) NOT NULL DEFAULT 1,
      group_id BIGINT NULL,
      group_code VARCHAR(80) NULL,
      ticket_number VARCHAR(40) NULL,
      member_name VARCHAR(180) NULL,
      receipt_date DATE NULL,
      receipt_series VARCHAR(40) NULL,
      receipt_no VARCHAR(40) NULL,
      mode VARCHAR(40) NULL,
      chit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      part_no VARCHAR(40) NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      INDEX idx_agcom_bill_line_bill (bill_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentCommissionPayment (
      payment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'ACP',
      payment_no INT NOT NULL DEFAULT 1,
      bill_id BIGINT NULL,
      bill_series VARCHAR(40) NULL,
      bill_no INT NULL,
      agent_id BIGINT NULL,
      agent_name VARCHAR(180) NULL,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      tds_deduction DECIMAL(14,2) NOT NULL DEFAULT 0,
      receipt_adj DECIMAL(14,2) NOT NULL DEFAULT 0,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      bill_date DATE NULL,
      bill_gross_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_agcom_pay_branch (branch_id),
      INDEX idx_agcom_pay_agent (agent_id),
      INDEX idx_agcom_pay_date (payment_date),
      INDEX idx_agcom_pay_status (status),
      UNIQUE KEY uq_agcom_pay_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAgentAdvancePayment (
      payment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'ACA',
      payment_no INT NOT NULL DEFAULT 1,
      agent_id BIGINT NULL,
      agent_name VARCHAR(180) NULL,
      payment_date DATE NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      tds_deduction DECIMAL(14,2) NOT NULL DEFAULT 0,
      receipt_adj DECIMAL(14,2) NOT NULL DEFAULT 0,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_agadv_pay_branch (branch_id),
      INDEX idx_agadv_pay_agent (agent_id),
      INDEX idx_agadv_pay_date (payment_date),
      INDEX idx_agadv_pay_status (status),
      UNIQUE KEY uq_agadv_pay_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountVoucher (
      voucher_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      voucher_type ENUM(
        'CashReceipt',
        'CashPayment',
        'PettyCashReceipt',
        'PettyCashPayment',
        'BankDeposit',
        'BankPayment',
        'Journal'
      ) NOT NULL,
      branch_id BIGINT NOT NULL,
      header_account_id BIGINT NULL,
      header_account_name VARCHAR(180) NULL,
      voucher_date DATE NOT NULL,
      voucher_series VARCHAR(40) NOT NULL,
      voucher_no INT NOT NULL DEFAULT 1,
      current_balance_label VARCHAR(40) NULL,
      grand_total DECIMAL(14,2) NOT NULL DEFAULT 0,
      header_narration TEXT NULL,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_by BIGINT NULL,
      modified_by BIGINT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_acct_vch_branch (branch_id),
      INDEX idx_acct_vch_type (voucher_type),
      INDEX idx_acct_vch_date (voucher_date),
      INDEX idx_acct_vch_status (status),
      UNIQUE KEY uq_acct_vch_series_no (branch_id, voucher_type, voucher_series, voucher_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAccountVoucherLine (
      line_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      voucher_id BIGINT NOT NULL,
      account_id BIGINT NULL,
      account_name VARCHAR(180) NULL,
      narration TEXT NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      cheque_bank VARCHAR(120) NULL,
      cheque_place VARCHAR(120) NULL,
      sort_order INT NOT NULL DEFAULT 0,
      INDEX idx_acct_vch_line_voucher (voucher_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn(
    'tblAccountVoucherLine',
    'debit_amount',
    'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER amount'
  );
  await ensureColumn(
    'tblAccountVoucherLine',
    'credit_amount',
    'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER debit_amount'
  );

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileExpense (
      expense_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'SFE',
      payment_no INT NOT NULL DEFAULT 1,
      expense_date DATE NOT NULL,
      vakalat_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      court_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      petition_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      process_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      typing_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      advocate_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      misc_expenses DECIMAL(14,2) NOT NULL DEFAULT 0,
      advertisement_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      beta DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      subscriber_name VARCHAR(150) NULL,
      chit_reference VARCHAR(120) NULL,
      member_address TEXT NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfe_branch (branch_id),
      INDEX idx_sfe_suit_file (suit_file_id),
      INDEX idx_sfe_date (expense_date),
      INDEX idx_sfe_status (status),
      UNIQUE KEY uq_sfe_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileEpDeclaration (
      ep_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      ep_no VARCHAR(40) NOT NULL,
      ep_date DATE NOT NULL,
      decree_amt DECIMAL(14,2) NOT NULL DEFAULT 0,
      decree_cost DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_amt DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_amt DECIMAL(14,2) NOT NULL DEFAULT 0,
      less_payment DECIMAL(14,2) NOT NULL DEFAULT 0,
      less_interest DECIMAL(14,2) NOT NULL DEFAULT 0,
      balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      court_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      advocate_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      typing_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      stamps_misc DECIMAL(14,2) NOT NULL DEFAULT 0,
      ep_cost DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_ep_claim DECIMAL(14,2) NOT NULL DEFAULT 0,
      subscriber_name VARCHAR(150) NULL,
      member_address TEXT NULL,
      chit_reference VARCHAR(120) NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      ep_filed_count INT NOT NULL DEFAULT 0,
      decree_date DATE NULL,
      decree_amount_info VARCHAR(255) NULL,
      total_interest DECIMAL(14,2) NOT NULL DEFAULT 0,
      no_of_days INT NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfed_branch (branch_id),
      INDEX idx_sfed_suit_file (suit_file_id),
      INDEX idx_sfed_ep_date (ep_date),
      INDEX idx_sfed_ep_no (ep_no),
      INDEX idx_sfed_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileEpAttachment (
      attachment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      ep_no VARCHAR(40) NOT NULL,
      ep_attach_date DATE NOT NULL,
      attach_type VARCHAR(80) NOT NULL,
      jdrs_json TEXT NULL,
      subscriber_name VARCHAR(150) NULL,
      member_address TEXT NULL,
      chit_reference VARCHAR(120) NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      ep_date DATE NULL,
      ep_claim_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfea_branch (branch_id),
      INDEX idx_sfea_suit_file (suit_file_id),
      INDEX idx_sfea_ep_no (ep_no),
      INDEX idx_sfea_attach_date (ep_attach_date),
      INDEX idx_sfea_attach_type (attach_type),
      INDEX idx_sfea_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileSettlement (
      settlement_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      settle_date DATE NOT NULL,
      settle_type VARCHAR(40) NOT NULL DEFAULT 'Normal',
      settle_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      authorized_by VARCHAR(120) NULL,
      remarks TEXT NULL,
      subscriber_name VARCHAR(150) NULL,
      member_address TEXT NULL,
      chit_reference VARCHAR(120) NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      decree_date DATE NULL,
      decree_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      int_as_on_decree DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_as_on_ep DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_interest DECIMAL(14,2) NOT NULL DEFAULT 0,
      no_of_days INT NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfs_branch (branch_id),
      INDEX idx_sfs_suit_file (suit_file_id),
      INDEX idx_sfs_settle_date (settle_date),
      INDEX idx_sfs_settle_type (settle_type),
      INDEX idx_sfs_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileEpClosing (
      closing_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      ep_no VARCHAR(40) NOT NULL,
      closing_date DATE NOT NULL,
      sub_seq_filing_date DATE NULL,
      remarks TEXT NULL,
      subscriber_name VARCHAR(150) NULL,
      member_address TEXT NULL,
      chit_reference VARCHAR(120) NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      ep_date DATE NULL,
      ep_claim_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      balance DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfec_branch (branch_id),
      INDEX idx_sfec_suit_file (suit_file_id),
      INDEX idx_sfec_ep_no (ep_no),
      INDEX idx_sfec_closing_date (closing_date),
      INDEX idx_sfec_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileReceipt (
      receipt_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      collection_branch_id BIGINT NULL,
      group_id BIGINT NULL,
      ticket_number VARCHAR(30) NULL,
      group_member_id BIGINT NULL,
      mode VARCHAR(40) NOT NULL DEFAULT 'Cash',
      tr_no VARCHAR(60) NULL,
      tr_date DATE NULL,
      subscriber_name VARCHAR(150) NULL,
      receipt_date DATE NOT NULL,
      receipt_series VARCHAR(40) NULL,
      receipt_no VARCHAR(40) NULL,
      debit_to VARCHAR(200) NULL,
      adjusted_from VARCHAR(120) NULL,
      receipt_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      on_account DECIMAL(14,2) NOT NULL DEFAULT 0,
      total_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      reasons TEXT NULL,
      cheque_number VARCHAR(60) NULL,
      cheque_date DATE NULL,
      cheque_bank VARCHAR(120) NULL,
      cheque_place VARCHAR(120) NULL,
      non_local TINYINT NOT NULL DEFAULT 0,
      same_cheque TINYINT NOT NULL DEFAULT 0,
      payable DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_upto VARCHAR(40) NULL,
      lp_date DATE NULL,
      late_at_cr DECIMAL(14,2) NOT NULL DEFAULT 0,
      net_due DECIMAL(14,2) NOT NULL DEFAULT 0,
      penalty DECIMAL(14,2) NOT NULL DEFAULT 0,
      dfd DECIMAL(14,2) NOT NULL DEFAULT 0,
      charge1_type VARCHAR(80) NULL,
      charge1_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      charge2_type VARCHAR(80) NULL,
      charge2_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfr_branch (branch_id),
      INDEX idx_sfr_group (group_id),
      INDEX idx_sfr_receipt_date (receipt_date),
      INDEX idx_sfr_mode (mode),
      INDEX idx_sfr_status (status),
      UNIQUE KEY uq_sfr_series_no (branch_id, receipt_series, receipt_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPosUploadLog (
      upload_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NULL,
      agent_id BIGINT NULL,
      file_name VARCHAR(255) NOT NULL,
      file_path VARCHAR(500) NULL,
      status VARCHAR(40) NOT NULL DEFAULT 'Uploaded',
      message TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_pos_branch (branch_id),
      INDEX idx_pos_agent (agent_id),
      INDEX idx_pos_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblCourtDairy (
      dairy_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      payment_series VARCHAR(40) NOT NULL DEFAULT 'SFT',
      payment_no INT NOT NULL DEFAULT 1,
      entry_date DATE NOT NULL,
      case_status VARCHAR(80) NULL,
      remarks TEXT NULL,
      case_stage TEXT NULL,
      next_hearing_date DATE NULL,
      subscriber_name VARCHAR(150) NULL,
      chit_reference VARCHAR(120) NULL,
      member_address TEXT NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_cd_branch (branch_id),
      INDEX idx_cd_suit_file (suit_file_id),
      INDEX idx_cd_entry_date (entry_date),
      INDEX idx_cd_status (status),
      UNIQUE KEY uq_cd_series_no (branch_id, payment_series, payment_no)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFileDecree (
      decree_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      suit_file_id BIGINT NULL,
      suit_file_no VARCHAR(40) NULL,
      principal_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      decree_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_before DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_after DECIMAL(14,2) NOT NULL DEFAULT 0,
      decree_date DATE NULL,
      court_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      advocate_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      process_fee DECIMAL(14,2) NOT NULL DEFAULT 0,
      typing_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      stamps_misc DECIMAL(14,2) NOT NULL DEFAULT 0,
      advertisement DECIMAL(14,2) NOT NULL DEFAULT 0,
      decree_cost DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      claim_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      no_of_days INT NOT NULL DEFAULT 0,
      subscriber_name VARCHAR(150) NULL,
      member_address TEXT NULL,
      chit_reference VARCHAR(120) NULL,
      sf_date DATE NULL,
      sf_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_sfd_branch (branch_id),
      INDEX idx_sfd_suit_file (suit_file_id),
      INDEX idx_sfd_decree_date (decree_date),
      INDEX idx_sfd_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblIssuedCheque (
      issued_cheque_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      branch_id BIGINT NOT NULL,
      bank_account_id BIGINT NULL,
      bank_account_name VARCHAR(180) NULL,
      bank_name VARCHAR(150) NULL,
      place_name VARCHAR(120) NULL,
      subscriber_name VARCHAR(180) NULL,
      group_id BIGINT NULL,
      ticket_number VARCHAR(40) NULL,
      cheque_number VARCHAR(60) NOT NULL,
      cheque_date DATE NULL,
      amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      cheque_status VARCHAR(40) NOT NULL DEFAULT 'To be deposited',
      status_date DATE NULL,
      prev_status VARCHAR(40) NULL,
      remarks TEXT NULL,
      record_status ENUM('Active', 'Cancelled') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_issued_chq_branch (branch_id),
      INDEX idx_issued_chq_number (cheque_number),
      INDEX idx_issued_chq_status (cheque_status),
      INDEX idx_issued_chq_bank (bank_account_id),
      INDEX idx_issued_chq_date (cheque_date),
      UNIQUE KEY uq_issued_chq_branch_number (branch_id, cheque_number)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblPermission (
      permission_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      module_key VARCHAR(80) NOT NULL,
      module_name VARCHAR(150) NOT NULL,
      sub_module_key VARCHAR(80) NOT NULL DEFAULT 'general',
      sub_module_name VARCHAR(150) NOT NULL DEFAULT 'General',
      page_key VARCHAR(120) NOT NULL,
      page_name VARCHAR(150) NOT NULL,
      action_key VARCHAR(40) NOT NULL,
      action_name VARCHAR(80) NOT NULL,
      sort_order INT NOT NULL DEFAULT 0,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      UNIQUE KEY uq_permission_keys (module_key, page_key, action_key),
      INDEX idx_permission_module (module_key),
      INDEX idx_permission_sub_module (sub_module_key),
      INDEX idx_permission_page (page_key)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
  await ensureColumn(
    'tblPermission',
    'sub_module_key',
    `VARCHAR(80) NOT NULL DEFAULT 'general' AFTER module_name`
  );
  await ensureColumn(
    'tblPermission',
    'sub_module_name',
    `VARCHAR(150) NOT NULL DEFAULT 'General' AFTER sub_module_key`
  );
  try {
    await pool.query(`ALTER TABLE tblPermission MODIFY COLUMN page_key VARCHAR(120) NOT NULL`);
  } catch {
    // Column may already be wide enough or table missing during first boot.
  }
  await ensureIndex('tblPermission', 'idx_permission_sub_module', '(sub_module_key)');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblRolePermission (
      role_permission_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      role_id INT NOT NULL,
      permission_id BIGINT NOT NULL,
      is_allowed TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_role_permission (role_id, permission_id),
      INDEX idx_role_permission_role (role_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserRoleAssignment (
      assignment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      role_id INT NOT NULL,
      branch_id BIGINT NULL,
      effective_from DATE NULL,
      effective_to DATE NULL,
      remarks TEXT NULL,
      status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      INDEX idx_user_role_user (user_id),
      INDEX idx_user_role_role (role_id),
      INDEX idx_user_role_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserPermissionOverride (
      override_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      assignment_id BIGINT NOT NULL,
      user_id BIGINT NOT NULL,
      permission_id BIGINT NOT NULL,
      override_type ENUM('Allow', 'Deny') NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_permission_override (user_id, permission_id, assignment_id),
      INDEX idx_user_override_user (user_id),
      INDEX idx_user_override_assignment (assignment_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblUserBiometric (
      biometric_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT NOT NULL,
      credential_id VARCHAR(512) NOT NULL,
      public_key TEXT NOT NULL,
      sign_count BIGINT NOT NULL DEFAULT 0,
      transports VARCHAR(120) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_user_biometric_cred (credential_id),
      INDEX idx_user_biometric_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblLoginHistory (
      login_history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT NULL,
      user_name VARCHAR(100) NULL,
      employee_code VARCHAR(40) NULL,
      branch_id BIGINT NULL,
      login_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      logout_at DATETIME NULL,
      ip_address VARCHAR(60) NULL,
      browser VARCHAR(120) NULL,
      device VARCHAR(120) NULL,
      login_status ENUM('Success', 'Failed') NOT NULL,
      failure_reason VARCHAR(255) NULL,
      INDEX idx_login_history_user (user_id),
      INDEX idx_login_history_status (login_status),
      INDEX idx_login_history_login_at (login_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblAuditLog (
      audit_log_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT NULL,
      user_name VARCHAR(100) NULL,
      module_name VARCHAR(120) NOT NULL,
      page_name VARCHAR(120) NULL,
      action_name VARCHAR(40) NOT NULL,
      record_id VARCHAR(80) NULL,
      old_value TEXT NULL,
      new_value TEXT NULL,
      branch_id BIGINT NULL,
      ip_address VARCHAR(60) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_audit_user (user_id),
      INDEX idx_audit_module (module_name),
      INDEX idx_audit_action (action_name),
      INDEX idx_audit_created (created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Menu-based permission catalog: Dashboard / Masters / Transactions / Utilities / Reports / Consolidation / Security / HR.
  const permissionSeed = flattenPermissionSeedRows();
  await pool.query(`UPDATE tblPermission SET status = 'Inactive' WHERE status = 'Active'`);
  for (const row of permissionSeed) {
    await pool.query(
      `INSERT INTO tblPermission
         (module_key, module_name, sub_module_key, sub_module_name, page_key, page_name, action_key, action_name, sort_order, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')
       ON DUPLICATE KEY UPDATE
         module_name = VALUES(module_name),
         sub_module_key = VALUES(sub_module_key),
         sub_module_name = VALUES(sub_module_name),
         page_name = VALUES(page_name),
         action_name = VALUES(action_name),
         sort_order = VALUES(sort_order),
         status = 'Active'`,
      row
    );
  }
  await pool.query(
    `UPDATE tblPermission
     SET status = 'Inactive'
     WHERE module_key NOT IN ('dashboard', 'masters', 'transactions', 'utilities', 'reports', 'consolidation', 'security', 'hr')`
  );

  const [receiptCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblReceipt`
  );
  if (Number(receiptCountRows[0]?.count ?? 0) === 0) {
    await pool.query(
      `INSERT INTO tblReceipt (
         receipt_number, receipt_date, subscriber_name, subscriber_code, chit_group_name,
         ticket_number, payment_mode, transaction_reference, receipt_amount, status
       ) VALUES
       ('RCP-1001', CURDATE(), 'Ravi Kumar', 'SUB001', 'A1 Chit Group', 'T-01', 'Cash', 'TXN1001', 5000.00, 'Active'),
       ('RCP-1002', CURDATE(), 'Meena Devi', 'SUB002', 'B2 Chit Group', 'T-05', 'UPI', 'TXN1002', 7500.00, 'Active'),
       ('RCP-1003', DATE_SUB(CURDATE(), INTERVAL 1 DAY), 'Suresh Babu', 'SUB003', 'A1 Chit Group', 'T-12', 'Bank', 'TXN1003', 10000.00, 'Active')`
    );
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSuitFile (
      suit_file_id BIGINT AUTO_INCREMENT PRIMARY KEY,
      suit_file_code VARCHAR(30) NOT NULL,
      branch_id BIGINT NOT NULL,
      chit_group_id BIGINT NOT NULL,
      group_member_id BIGINT NOT NULL,
      member_id BIGINT NOT NULL,
      chit_number VARCHAR(30) NULL,
      subscriber_name VARCHAR(150) NOT NULL,
      suit_cause_id BIGINT NULL,
      court_id BIGINT NULL,
      advocate_id BIGINT NULL,
      suit_number VARCHAR(50) NULL,
      suit_file_date DATE NULL,
      principal_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      legal_cost_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      inc_charges DECIMAL(14,2) NOT NULL DEFAULT 0,
      miscellaneous DECIMAL(14,2) NOT NULL DEFAULT 0,
      claim_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      due_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      paid_up_to DATE NULL,
      chit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      less_paid DECIMAL(14,2) NOT NULL DEFAULT 0,
      less_at_credit DECIMAL(14,2) NOT NULL DEFAULT 0,
      previous_due DECIMAL(14,2) NOT NULL DEFAULT 0,
      interest_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
      legal_notice_date DATE NULL,
      case_status VARCHAR(30) NOT NULL DEFAULT 'Draft',
      document_suit_agreement VARCHAR(255) NULL,
      document_payment_statement VARCHAR(255) NULL,
      document_legal_notice VARCHAR(255) NULL,
      document_court_filing VARCHAR(255) NULL,
      document_other VARCHAR(255) NULL,
      legal_handover_id BIGINT NULL,
      remarks TEXT NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Active',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      created_by BIGINT NULL,
      UNIQUE KEY uq_suit_file_code (suit_file_code),
      INDEX idx_sf_branch (branch_id),
      INDEX idx_sf_group (chit_group_id),
      INDEX idx_sf_member (member_id),
      INDEX idx_sf_case_status (case_status),
      INDEX idx_sf_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await ensureColumn(
    'tblSuitFile',
    'inc_charges',
    'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER legal_cost_amount'
  );
  await ensureColumn(
    'tblSuitFile',
    'miscellaneous',
    'DECIMAL(14,2) NOT NULL DEFAULT 0 AFTER inc_charges'
  );
  await ensureColumn(
    'tblSuitFile',
    'legal_notice_date',
    'DATE NULL AFTER interest_amount'
  );

  const [placeCountryCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblPlaceCountry`
  );
  if (Number(placeCountryCountRows[0]?.count ?? 0) === 0) {
    const [countryResult] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblPlaceCountry (country_code, country_name, status)
       VALUES ('CTRY001', 'India', 'Active')`
    );
    const countryId = Number(countryResult.insertId);

    const [stateResult] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblPlaceState (state_code, state_name, country_id, status)
       VALUES ('ST001', 'Tamil Nadu', ?, 'Active')`,
      [countryId]
    );
    const stateId = Number(stateResult.insertId);

    const [districtResult] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblPlaceDistrict (district_code, district_name, country_id, state_id, status)
       VALUES ('DIST001', 'Chennai', ?, ?, 'Active')`,
      [countryId, stateId]
    );
    const districtId = Number(districtResult.insertId);

    await pool.query(
      `INSERT INTO tblPlaceCity
         (city_code, city_name, country_id, state_id, district_id, city_short_code, pincode, status)
       VALUES ('CITY001', 'Chennai', ?, ?, ?, 'CHN', '600001', 'Active')`,
      [countryId, stateId, districtId]
    );
  }

  const [fyCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblFinancialYear`
  );
  if (Number(fyCountRows[0]?.count ?? 0) === 0) {
    await pool.query(
      `INSERT INTO tblFinancialYear (year_code, year_name, start_date, end_date, status)
       VALUES ('FY2025-26', 'Financial Year 2025-26', '2025-04-01', '2026-03-31', 'Active')`
    );
  }

  const [accountGroupCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblAccountGroup`
  );
  if (Number(accountGroupCountRows[0]?.count ?? 0) === 0) {
    const normalBalance = (nature: string) =>
      nature === 'Asset' || nature === 'Expense' ? 'Debit' : 'Credit';

    const insertGroup = async (input: {
      code: string;
      name: string;
      primary: string;
      nature: string;
      parentId?: number | null;
      order: number;
      accountType: string;
    }) => {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblAccountGroup (
           group_code, group_name, short_name, parent_group_id, primary_group, group_nature,
           account_type, normal_balance, allow_ledger_creation, allow_sub_group_creation,
           branch_applicable, is_system_group, display_order, opening_balance_allowed, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 1, 1, ?, 1, 'Active')`,
        [
          input.code,
          input.name,
          input.name,
          input.parentId ?? null,
          input.primary,
          input.nature,
          input.accountType,
          normalBalance(input.nature),
          input.order,
        ]
      );
      return Number(result.insertId);
    };

    const assetsId = await insertGroup({
      code: 'AG-AST',
      name: 'Assets',
      primary: 'Assets',
      nature: 'Asset',
      order: 1,
      accountType: 'Assets',
    });
    const liabilitiesId = await insertGroup({
      code: 'AG-LIA',
      name: 'Liabilities',
      primary: 'Liabilities',
      nature: 'Liability',
      order: 2,
      accountType: 'Liabilities',
    });
    const capitalId = await insertGroup({
      code: 'AG-CAP',
      name: 'Capital',
      primary: 'Capital',
      nature: 'Liability',
      order: 3,
      accountType: 'Capital',
    });
    const incomeId = await insertGroup({
      code: 'AG-INC',
      name: 'Income',
      primary: 'Income',
      nature: 'Income',
      order: 4,
      accountType: 'Income',
    });
    const expensesId = await insertGroup({
      code: 'AG-EXP',
      name: 'Expenses',
      primary: 'Expenses',
      nature: 'Expense',
      order: 5,
      accountType: 'Expenses',
    });

    const children: Array<{
      code: string;
      name: string;
      primary: string;
      nature: string;
      parentId: number;
      order: number;
      accountType: string;
    }> = [
        { code: 'AG-AST-CA', name: 'Current Assets', primary: 'Assets', nature: 'Asset', parentId: assetsId, order: 11, accountType: 'Current Assets' },
        { code: 'AG-AST-FA', name: 'Fixed Assets', primary: 'Assets', nature: 'Asset', parentId: assetsId, order: 12, accountType: 'Fixed Assets' },
        { code: 'AG-AST-BA', name: 'Bank Accounts', primary: 'Assets', nature: 'Asset', parentId: assetsId, order: 13, accountType: 'Bank Accounts' },
        { code: 'AG-AST-CH', name: 'Cash-in-Hand', primary: 'Assets', nature: 'Asset', parentId: assetsId, order: 14, accountType: 'Cash-in-Hand' },
        { code: 'AG-AST-LA', name: 'Loans & Advances', primary: 'Assets', nature: 'Asset', parentId: assetsId, order: 15, accountType: 'Loans & Advances' },
        { code: 'AG-AST-DP', name: 'Deposits', primary: 'Assets', nature: 'Asset', parentId: assetsId, order: 16, accountType: 'Deposits' },
        { code: 'AG-LIA-CL', name: 'Current Liabilities', primary: 'Liabilities', nature: 'Liability', parentId: liabilitiesId, order: 21, accountType: 'Current Liabilities' },
        { code: 'AG-LIA-SC', name: 'Sundry Creditors', primary: 'Liabilities', nature: 'Liability', parentId: liabilitiesId, order: 22, accountType: 'Sundry Creditors' },
        { code: 'AG-LIA-OE', name: 'Outstanding Expenses', primary: 'Liabilities', nature: 'Liability', parentId: liabilitiesId, order: 23, accountType: 'Outstanding Expenses' },
        { code: 'AG-LIA-CS', name: 'Chit Subscribers Liability', primary: 'Liabilities', nature: 'Liability', parentId: liabilitiesId, order: 24, accountType: 'Chit Subscribers Liability' },
        { code: 'AG-LIA-LP', name: 'Loans Payable', primary: 'Liabilities', nature: 'Liability', parentId: liabilitiesId, order: 25, accountType: 'Loans Payable' },
        { code: 'AG-LIA-SL', name: 'Statutory Liabilities', primary: 'Liabilities', nature: 'Liability', parentId: liabilitiesId, order: 26, accountType: 'Statutory Liabilities' },
        { code: 'AG-CAP-OC', name: "Owner's Capital", primary: 'Capital', nature: 'Liability', parentId: capitalId, order: 31, accountType: "Owner's Capital" },
        { code: 'AG-CAP-RS', name: 'Reserves & Surplus', primary: 'Capital', nature: 'Liability', parentId: capitalId, order: 32, accountType: 'Reserves & Surplus' },
        { code: 'AG-INC-DI', name: 'Direct Income', primary: 'Income', nature: 'Income', parentId: incomeId, order: 41, accountType: 'Direct Income' },
        { code: 'AG-INC-II', name: 'Indirect Income', primary: 'Income', nature: 'Income', parentId: incomeId, order: 42, accountType: 'Indirect Income' },
        { code: 'AG-INC-CI', name: 'Commission Income', primary: 'Income', nature: 'Income', parentId: incomeId, order: 43, accountType: 'Commission Income' },
        { code: 'AG-INC-PI', name: 'Penalty Income', primary: 'Income', nature: 'Income', parentId: incomeId, order: 44, accountType: 'Penalty Income' },
        { code: 'AG-INC-OI', name: 'Other Income', primary: 'Income', nature: 'Income', parentId: incomeId, order: 45, accountType: 'Other Income' },
        { code: 'AG-EXP-DE', name: 'Direct Expenses', primary: 'Expenses', nature: 'Expense', parentId: expensesId, order: 51, accountType: 'Direct Expenses' },
        { code: 'AG-EXP-IE', name: 'Indirect Expenses', primary: 'Expenses', nature: 'Expense', parentId: expensesId, order: 52, accountType: 'Indirect Expenses' },
        { code: 'AG-EXP-SE', name: 'Salary Expenses', primary: 'Expenses', nature: 'Expense', parentId: expensesId, order: 53, accountType: 'Salary Expenses' },
        { code: 'AG-EXP-RE', name: 'Rent Expenses', primary: 'Expenses', nature: 'Expense', parentId: expensesId, order: 54, accountType: 'Rent Expenses' },
        { code: 'AG-EXP-AE', name: 'Administrative Expenses', primary: 'Expenses', nature: 'Expense', parentId: expensesId, order: 55, accountType: 'Administrative Expenses' },
        { code: 'AG-EXP-CE', name: 'Commission Expenses', primary: 'Expenses', nature: 'Expense', parentId: expensesId, order: 56, accountType: 'Commission Expenses' },
      ];

    for (const child of children) {
      await insertGroup(child);
    }
    console.log('[db] Seeded default account group hierarchy');
  }

  const [sampleAccountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblAccount WHERE account_code = 'ACC001'`
  );
  if (Number(sampleAccountRows[0]?.count ?? 0) === 0) {
    const findGroupId = async (groupName: string) => {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT group_id, account_type, normal_balance, group_nature
         FROM tblAccountGroup WHERE group_name = ? LIMIT 1`,
        [groupName]
      );
      return rows[0] ?? null;
    };

    const samples: Array<{ code: string; name: string; groupName: string }> = [
      { code: 'ACC001', name: 'Main Cash Account', groupName: 'Cash-in-Hand' },
      { code: 'ACC002', name: 'Petty Cash Account', groupName: 'Cash-in-Hand' },
      { code: 'ACC003', name: 'HDFC Bank Account', groupName: 'Bank Accounts' },
      { code: 'ACC004', name: 'ICICI Bank Account', groupName: 'Bank Accounts' },
      { code: 'ACC005', name: 'Chit Collection Account', groupName: 'Current Assets' },
      { code: 'ACC006', name: 'Chit Subscribers Liability', groupName: 'Current Liabilities' },
      { code: 'ACC007', name: 'Commission Income', groupName: 'Indirect Income' },
      { code: 'ACC008', name: 'Penalty Income', groupName: 'Indirect Income' },
      { code: 'ACC009', name: 'Salary Expenses', groupName: 'Indirect Expenses' },
      { code: 'ACC010', name: 'Office Rent Expenses', groupName: 'Indirect Expenses' },
    ];

    for (const sample of samples) {
      const group = await findGroupId(sample.groupName);
      if (!group) continue;
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblAccount (
           account_code, account_name, short_name, account_group_id, account_type, account_nature,
           allow_transactions, allow_direct_posting, reconciliation_required, branch_applicable,
           is_system_account, status
         ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, 1, 1, 'Active')`,
        [
          sample.code,
          sample.name,
          sample.name,
          Number(group.group_id),
          group.account_type,
          group.normal_balance,
          String(sample.groupName).toLowerCase().includes('bank') ? 1 : 0,
        ]
      );
      const accountId = Number(result.insertId);
      await pool.query(
        `INSERT INTO tblAccountOpeningBalance (account_id, opening_balance, opening_balance_type, opening_balance_date)
         VALUES (?, 0, ?, CURDATE())`,
        [accountId, group.normal_balance]
      );
      await pool.query(
        `INSERT INTO tblAccountBalanceSummary (account_id, current_balance, balance_type, as_of_date)
         VALUES (?, 0, ?, CURDATE())`,
        [accountId, group.normal_balance]
      );
      await pool.query(
        `INSERT INTO tblAccountTaxDetail (account_id, gst_applicable, tds_applicable)
         VALUES (?, 0, 0)`,
        [accountId]
      );

      const [branchRows] = await pool.query<RowDataPacket[]>(
        `SELECT branchID FROM tblBranch WHERE isActive = 1 ORDER BY branchID ASC LIMIT 1`
      );
      if (branchRows[0]) {
        const branchId = Number(branchRows[0].branchID);
        await pool.query(
          `INSERT INTO tblAccountBranchMapping
             (account_id, branch_id, branch_account_code, is_default, allow_branch_transactions)
           VALUES (?, ?, ?, 1, 1)`,
          [accountId, branchId, sample.code]
        );
        await pool.query(`UPDATE tblAccount SET branch_id = ? WHERE account_id = ?`, [
          branchId,
          accountId,
        ]);
      }
    }
    console.log('[db] Seeded sample ledger accounts ACC001-ACC010');
  }

  const [costCenterHeadRows] = await pool.query<RowDataPacket[]>(
    `SELECT cost_center_id FROM tblCostCenter WHERE cost_center_code = 'CC-HEAD' LIMIT 1`
  );
  if (!costCenterHeadRows[0]) {
    const today = new Date().toISOString().slice(0, 10);
    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchName FROM tblBranch WHERE isActive = 1 ORDER BY branchID ASC`
    );
    const findBranch = (needle: string) =>
      branchRows.find((row) =>
        String(row.branchName ?? '')
          .toLowerCase()
          .includes(needle.toLowerCase())
      )?.branchID as number | undefined;

    const chennaiBranchId = findBranch('chennai') ?? null;
    const trichyBranchId = findBranch('trichy') ?? findBranch('tiruchirappalli') ?? null;

    const [departmentRows] = await pool.query<RowDataPacket[]>(
      `SELECT department_id, department_name, branch_id FROM tblDepartment WHERE status = 'Active'`
    );
    const findDepartment = (needle: string, branchId?: number | null) => {
      const match = departmentRows.find((row) => {
        const nameMatch = String(row.department_name ?? '')
          .toLowerCase()
          .includes(needle.toLowerCase());
        if (!nameMatch) return false;
        if (branchId == null) return true;
        return Number(row.branch_id) === Number(branchId);
      });
      return match ? Number(match.department_id) : null;
    };

    const insertCostCenter = async (input: {
      code: string;
      name: string;
      shortName: string;
      type: string;
      parentId?: number | null;
      branchId?: number | null;
      departmentId?: number | null;
      nature?: string;
      order: number;
      system?: boolean;
    }) => {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblCostCenter (
           cost_center_code, cost_center_name, short_name, cost_center_type, parent_cost_center_id,
           description, effective_from, company_name, branch_id, department_id,
           cost_center_nature, cost_category_applicable, budget_applicable,
           allow_budget_exceed, allow_transaction_posting, require_approval,
           require_remarks, require_supporting_documents, include_in_mis_reports,
           display_order, is_system_cost_center, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, 1, 0, 0, 0, 1, ?, ?, 'Active')`,
        [
          input.code,
          input.name,
          input.shortName,
          input.type,
          input.parentId ?? null,
          `${input.name} cost center`,
          today,
          'Chit Care',
          input.branchId ?? null,
          input.departmentId ?? null,
          input.nature ?? 'Both',
          input.order,
          input.system === false ? 0 : 1,
        ]
      );
      return Number(result.insertId);
    };

    const headId = await insertCostCenter({
      code: 'CC-HEAD',
      name: 'Head Office',
      shortName: 'HO',
      type: 'Head Office',
      order: 10,
    });
    await insertCostCenter({
      code: 'CC-HEAD-ADM',
      name: 'Administration',
      shortName: 'ADM',
      type: 'Department',
      parentId: headId,
      departmentId: findDepartment('admin'),
      order: 11,
    });
    await insertCostCenter({
      code: 'CC-HEAD-HR',
      name: 'HR Department',
      shortName: 'HR',
      type: 'Department',
      parentId: headId,
      departmentId: findDepartment('hr') ?? findDepartment('human'),
      order: 12,
    });
    await insertCostCenter({
      code: 'CC-HEAD-FIN',
      name: 'Finance Department',
      shortName: 'FIN',
      type: 'Department',
      parentId: headId,
      departmentId: findDepartment('finance') ?? findDepartment('accounts'),
      order: 13,
    });
    await insertCostCenter({
      code: 'CC-HEAD-IT',
      name: 'IT Department',
      shortName: 'IT',
      type: 'Department',
      parentId: headId,
      departmentId: findDepartment('it') ?? findDepartment('tech'),
      order: 14,
    });
    await insertCostCenter({
      code: 'CC-HEAD-MKT',
      name: 'Marketing Department',
      shortName: 'MKT',
      type: 'Department',
      parentId: headId,
      departmentId: findDepartment('market'),
      order: 15,
    });

    const chennaiId = await insertCostCenter({
      code: 'CC-CHN',
      name: 'Chennai Branch',
      shortName: 'CHN',
      type: 'Branch',
      branchId: chennaiBranchId,
      order: 20,
    });
    await insertCostCenter({
      code: 'CC-CHN-COL',
      name: 'Chennai Collections',
      shortName: 'CHN-COL',
      type: 'Collection Unit',
      parentId: chennaiId,
      branchId: chennaiBranchId,
      order: 21,
    });
    await insertCostCenter({
      code: 'CC-CHN-OPS',
      name: 'Chennai Operations',
      shortName: 'CHN-OPS',
      type: 'Division',
      parentId: chennaiId,
      branchId: chennaiBranchId,
      order: 22,
    });
    await insertCostCenter({
      code: 'CC-CHN-ADM',
      name: 'Chennai Administration',
      shortName: 'CHN-ADM',
      type: 'Department',
      parentId: chennaiId,
      branchId: chennaiBranchId,
      departmentId: findDepartment('admin', chennaiBranchId),
      order: 23,
    });

    const trichyId = await insertCostCenter({
      code: 'CC-TRY',
      name: 'Trichy Branch',
      shortName: 'TRY',
      type: 'Branch',
      branchId: trichyBranchId,
      order: 30,
    });
    await insertCostCenter({
      code: 'CC-TRY-COL',
      name: 'Trichy Collections',
      shortName: 'TRY-COL',
      type: 'Collection Unit',
      parentId: trichyId,
      branchId: trichyBranchId,
      order: 31,
    });
    await insertCostCenter({
      code: 'CC-TRY-OPS',
      name: 'Trichy Operations',
      shortName: 'TRY-OPS',
      type: 'Division',
      parentId: trichyId,
      branchId: trichyBranchId,
      order: 32,
    });
    await insertCostCenter({
      code: 'CC-TRY-ADM',
      name: 'Trichy Administration',
      shortName: 'TRY-ADM',
      type: 'Department',
      parentId: trichyId,
      branchId: trichyBranchId,
      departmentId: findDepartment('admin', trichyBranchId),
      order: 33,
    });

    await insertCostCenter({
      code: 'CC-FIELD',
      name: 'Field Collection',
      shortName: 'FIELD',
      type: 'Collection Unit',
      nature: 'Revenue',
      order: 40,
    });
    await insertCostCenter({
      code: 'CC-AGENT',
      name: 'Agent Operations',
      shortName: 'AGENT',
      type: 'Division',
      nature: 'Both',
      order: 41,
    });
    await insertCostCenter({
      code: 'CC-SPECIAL',
      name: 'Special Projects',
      shortName: 'PROJ',
      type: 'Project',
      nature: 'Expense',
      order: 42,
    });

    console.log('[db] Seeded default cost center hierarchy');
  }

  const [legacyCostCenterRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblCostCenter
     WHERE cost_center_code IN ('CC-HO', 'CC-OPS', 'CC-MKT', 'CC-COL')
       AND (cost_center_type IS NULL OR cost_center_type = 'Other')
       AND short_name IN ('HO', 'OPS', 'MKT', 'COL')`
  );
  if (Number(legacyCostCenterRows[0]?.count ?? 0) > 0) {
    await pool.query(
      `UPDATE tblCostCenter SET cost_center_type = 'Head Office', company_name = COALESCE(company_name, 'Chit Care')
       WHERE cost_center_code = 'CC-HO'`
    );
    await pool.query(
      `UPDATE tblCostCenter SET cost_center_type = 'Division', company_name = COALESCE(company_name, 'Chit Care')
       WHERE cost_center_code = 'CC-OPS'`
    );
    await pool.query(
      `UPDATE tblCostCenter SET cost_center_type = 'Department', company_name = COALESCE(company_name, 'Chit Care')
       WHERE cost_center_code = 'CC-MKT'`
    );
    await pool.query(
      `UPDATE tblCostCenter SET cost_center_type = 'Collection Unit', company_name = COALESCE(company_name, 'Chit Care')
       WHERE cost_center_code = 'CC-COL'`
    );
  }

  const [costCategoryCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblCostCategory`
  );
  if (Number(costCategoryCountRows[0]?.count ?? 0) === 0) {
    const [expenseGroupRows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id FROM tblAccountGroup
       WHERE primary_group = 'Expenses' AND parent_group_id IS NOT NULL
       ORDER BY display_order ASC LIMIT 1`
    );
    const [expenseLedgerRows] = await pool.query<RowDataPacket[]>(
      `SELECT account_id FROM tblAccount
       WHERE account_code IN ('ACC009', 'ACC010')
       ORDER BY account_code ASC LIMIT 1`
    );
    const [fallbackLedgerRows] = await pool.query<RowDataPacket[]>(
      `SELECT a.account_id, a.account_group_id
       FROM tblAccount a
       INNER JOIN tblAccountGroup g ON g.group_id = a.account_group_id
       WHERE g.primary_group = 'Expenses'
       ORDER BY a.account_id ASC LIMIT 1`
    );

    const expenseGroupId = Number(
      expenseGroupRows[0]?.group_id ??
      fallbackLedgerRows[0]?.account_group_id ??
      0
    );
    const expenseLedgerId = Number(
      expenseLedgerRows[0]?.account_id ?? fallbackLedgerRows[0]?.account_id ?? 0
    );

    if (expenseGroupId > 0 && expenseLedgerId > 0) {
      const [branchRows] = await pool.query<RowDataPacket[]>(
        `SELECT branchID FROM tblBranch WHERE isActive = 1 ORDER BY branchID ASC LIMIT 1`
      );
      const defaultBranchId = branchRows[0] ? Number(branchRows[0].branchID) : null;
      const [ccRows] = await pool.query<RowDataPacket[]>(
        `SELECT cost_center_id FROM tblCostCenter WHERE status = 'Active' ORDER BY cost_center_id ASC LIMIT 1`
      );
      const defaultCostCenterId = ccRows[0] ? Number(ccRows[0].cost_center_id) : null;

      const insertCategory = async (input: {
        code: string;
        name: string;
        parentId?: number | null;
        type: string;
        nature: string;
        order: number;
      }) => {
        const [result] = await pool.query<ResultSetHeader>(
          `INSERT INTO tblCostCategory (
             category_code, category_name, short_name, parent_category_id, category_type, cost_nature,
             expense_account_group_id, expense_ledger_account_id, default_cost_center_id, default_branch_id,
             gst_applicable, require_voucher_approval, budget_applicable, allow_budget_exceed,
             approval_required, require_supporting_document, is_system_category, display_order, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, 0, 1, 1, 1, ?, 'Active')`,
          [
            input.code,
            input.name,
            input.name,
            input.parentId ?? null,
            input.type,
            input.nature,
            expenseGroupId,
            expenseLedgerId,
            defaultCostCenterId,
            defaultBranchId,
            input.order,
          ]
        );
        const categoryId = Number(result.insertId);
        if (defaultBranchId) {
          await pool.query(
            `INSERT INTO tblCostCategoryBranchMapping (category_id, branch_id) VALUES (?, ?)`,
            [categoryId, defaultBranchId]
          );
        }
        if (defaultCostCenterId) {
          await pool.query(
            `INSERT INTO tblCostCategoryCostCenterMapping (category_id, cost_center_id) VALUES (?, ?)`,
            [categoryId, defaultCostCenterId]
          );
        }
        return categoryId;
      };

      const parents: Array<{
        code: string;
        name: string;
        type: string;
        nature: string;
        order: number;
        children: Array<{ code: string; name: string; type: string; nature: string; order: number }>;
      }> = [
          {
            code: 'CCAT-EMP',
            name: 'Employee Expenses',
            type: 'Direct Cost',
            nature: 'Variable',
            order: 1,
            children: [
              { code: 'CCAT-EMP-SAL', name: 'Salary', type: 'Direct Cost', nature: 'Fixed', order: 11 },
              { code: 'CCAT-EMP-INC', name: 'Employee Incentives', type: 'Direct Cost', nature: 'Variable', order: 12 },
              { code: 'CCAT-EMP-WEL', name: 'Staff Welfare', type: 'Indirect Cost', nature: 'Variable', order: 13 },
              { code: 'CCAT-EMP-TRN', name: 'Training Expenses', type: 'Indirect Cost', nature: 'Variable', order: 14 },
              { code: 'CCAT-EMP-TVL', name: 'Employee Travel', type: 'Indirect Cost', nature: 'Variable', order: 15 },
            ],
          },
          {
            code: 'CCAT-OFF',
            name: 'Office Expenses',
            type: 'Indirect Cost',
            nature: 'Fixed',
            order: 2,
            children: [
              { code: 'CCAT-OFF-RNT', name: 'Office Rent', type: 'Indirect Cost', nature: 'Fixed', order: 21 },
              { code: 'CCAT-OFF-ELE', name: 'Electricity', type: 'Indirect Cost', nature: 'Variable', order: 22 },
              { code: 'CCAT-OFF-NET', name: 'Internet & Telephone', type: 'Indirect Cost', nature: 'Fixed', order: 23 },
              { code: 'CCAT-OFF-MNT', name: 'Office Maintenance', type: 'Indirect Cost', nature: 'Variable', order: 24 },
              { code: 'CCAT-OFF-STA', name: 'Stationery', type: 'Indirect Cost', nature: 'Variable', order: 25 },
              { code: 'CCAT-OFF-HSK', name: 'Housekeeping', type: 'Indirect Cost', nature: 'Fixed', order: 26 },
            ],
          },
          {
            code: 'CCAT-ADM',
            name: 'Administrative Expenses',
            type: 'Indirect Cost',
            nature: 'Fixed',
            order: 3,
            children: [
              { code: 'CCAT-ADM-LEG', name: 'Legal Expenses', type: 'Indirect Cost', nature: 'Variable', order: 31 },
              { code: 'CCAT-ADM-AUD', name: 'Audit Fees', type: 'Indirect Cost', nature: 'Fixed', order: 32 },
              { code: 'CCAT-ADM-PRO', name: 'Professional Fees', type: 'Indirect Cost', nature: 'Variable', order: 33 },
              { code: 'CCAT-ADM-BNK', name: 'Bank Charges', type: 'Indirect Cost', nature: 'Variable', order: 34 },
              { code: 'CCAT-ADM-SFT', name: 'Software Subscription', type: 'Indirect Cost', nature: 'Fixed', order: 35 },
            ],
          },
          {
            code: 'CCAT-MKT',
            name: 'Marketing Expenses',
            type: 'Indirect Cost',
            nature: 'Variable',
            order: 4,
            children: [
              { code: 'CCAT-MKT-ADV', name: 'Advertisement', type: 'Indirect Cost', nature: 'Variable', order: 41 },
              { code: 'CCAT-MKT-PRT', name: 'Printing & Publicity', type: 'Indirect Cost', nature: 'Variable', order: 42 },
              { code: 'CCAT-MKT-PRM', name: 'Promotional Expenses', type: 'Indirect Cost', nature: 'Variable', order: 43 },
              { code: 'CCAT-MKT-EVT', name: 'Customer Events', type: 'Indirect Cost', nature: 'Variable', order: 44 },
            ],
          },
          {
            code: 'CCAT-TVL',
            name: 'Travel & Collection Expenses',
            type: 'Direct Cost',
            nature: 'Variable',
            order: 5,
            children: [
              { code: 'CCAT-TVL-FUL', name: 'Fuel Expenses', type: 'Direct Cost', nature: 'Variable', order: 51 },
              { code: 'CCAT-TVL-VEH', name: 'Vehicle Maintenance', type: 'Direct Cost', nature: 'Variable', order: 52 },
              { code: 'CCAT-TVL-LOC', name: 'Local Conveyance', type: 'Direct Cost', nature: 'Variable', order: 53 },
              { code: 'CCAT-TVL-AGT', name: 'Collection Agent Expenses', type: 'Direct Cost', nature: 'Variable', order: 54 },
            ],
          },
          {
            code: 'CCAT-OTH',
            name: 'Other Expenses',
            type: 'Indirect Cost',
            nature: 'Semi-Variable',
            order: 6,
            children: [
              { code: 'CCAT-OTH-MSC', name: 'Miscellaneous Expenses', type: 'Indirect Cost', nature: 'Variable', order: 61 },
              { code: 'CCAT-OTH-REP', name: 'Repairs', type: 'Indirect Cost', nature: 'Variable', order: 62 },
              { code: 'CCAT-OTH-INS', name: 'Insurance', type: 'Indirect Cost', nature: 'Fixed', order: 63 },
              { code: 'CCAT-OTH-OPE', name: 'Other Operating Expenses', type: 'Indirect Cost', nature: 'Semi-Variable', order: 64 },
            ],
          },
        ];

      for (const parent of parents) {
        const parentId = await insertCategory({
          code: parent.code,
          name: parent.name,
          type: parent.type,
          nature: parent.nature,
          order: parent.order,
        });
        for (const child of parent.children) {
          await insertCategory({
            code: child.code,
            name: child.name,
            parentId,
            type: child.type,
            nature: child.nature,
            order: child.order,
          });
        }
      }
      console.log('[db] Seeded default cost category hierarchy');
    }
  }

  const [narrationCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblStandardNarration`
  );
  if (Number(narrationCountRows[0]?.count ?? 0) === 0) {
    const today = new Date().toISOString().slice(0, 10);
    const seedNarrations: Array<{
      code: string;
      title: string;
      type: string;
      template: string;
      vouchers: string[];
      isDefault: boolean;
      order: number;
    }> = [
        {
          code: 'NAR-COL-001',
          title: 'Chit Collection Receipt',
          type: 'Chit Collection',
          template:
            'Received ₹{amount} from {member_name} for chit group {group_code}, ticket no. {ticket_number} through {payment_mode}.',
          vouchers: ['Collection Voucher', 'Receipt Voucher'],
          isDefault: true,
          order: 10,
        },
        {
          code: 'NAR-PAY-001',
          title: 'General Payment',
          type: 'Payment',
          template: 'Paid ₹{amount} to {account_name} on {date} via {payment_mode}. Ref: {reference_no}.',
          vouchers: ['Payment Voucher'],
          isDefault: true,
          order: 20,
        },
        {
          code: 'NAR-AUC-001',
          title: 'Chit Auction Settlement',
          type: 'Chit Auction',
          template:
            'Auction amount ₹{amount} for group {group_code}, ticket {ticket_number}, member {member_name} on {date}.',
          vouchers: ['Auction Voucher'],
          isDefault: true,
          order: 30,
        },
        {
          code: 'NAR-JNL-001',
          title: 'General Journal Entry',
          type: 'Journal',
          template: 'Journal entry of ₹{amount} in {account_name} at {branch_name} on {date}.',
          vouchers: ['Journal Voucher'],
          isDefault: true,
          order: 40,
        },
      ];

    for (const item of seedNarrations) {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblStandardNarration (
           narration_code, narration_title, narration_type, narration_template, description,
           branch_scope, is_default, allow_manual_editing, display_order, effective_from, status
         ) VALUES (?, ?, ?, ?, ?, 'All Branches', ?, 1, ?, ?, 'Active')`,
        [
          item.code,
          item.title,
          item.type,
          item.template,
          item.title,
          item.isDefault ? 1 : 0,
          item.order,
          today,
        ]
      );
      const narrationId = Number(result.insertId);
      for (const voucher of item.vouchers) {
        await pool.query(
          `INSERT INTO tblStandardNarrationVoucherType (narration_id, voucher_type) VALUES (?, ?)`,
          [narrationId, voucher]
        );
      }
    }
    console.log('[db] Seeded default standard narrations');
  }

  const [transactionTypeCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblTransactionType`
  );
  if (Number(transactionTypeCountRows[0]?.count ?? 0) === 0) {
    const today = new Date().toISOString().slice(0, 10);
    const accountIdByCode = async (code: string) => {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT account_id FROM tblAccount WHERE account_code = ? LIMIT 1`,
        [code]
      );
      return rows[0] ? Number(rows[0].account_id) : null;
    };
    const narrationIdByCode = async (code: string) => {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT narration_id FROM tblStandardNarration WHERE narration_code = ? LIMIT 1`,
        [code]
      );
      return rows[0] ? Number(rows[0].narration_id) : null;
    };

    const cashId = await accountIdByCode('ACC001');
    const bankId = await accountIdByCode('ACC003');
    const collectionNarrationId = await narrationIdByCode('NAR-COL-001');
    const paymentNarrationId = await narrationIdByCode('NAR-PAY-001');
    const auctionNarrationId = await narrationIdByCode('NAR-AUC-001');
    const journalNarrationId = await narrationIdByCode('NAR-JNL-001');

    const seedTypes: Array<{
      code: string;
      name: string;
      shortName: string;
      category: string;
      nature: string;
      voucherType: string;
      prefix: string;
      debitId?: number | null;
      creditId?: number | null;
      narrationId?: number | null;
      requireMember?: boolean;
      requireChitGroup?: boolean;
      requireAgent?: boolean;
      requireApproval?: boolean;
      order: number;
    }> = [
        {
          code: 'TT001',
          name: 'Cash Receipt',
          shortName: 'CASH-RCPT',
          category: 'Receipt',
          nature: 'Both',
          voucherType: 'Receipt Voucher',
          prefix: 'CR',
          debitId: cashId,
          narrationId: collectionNarrationId,
          order: 10,
        },
        {
          code: 'TT002',
          name: 'Bank Receipt',
          shortName: 'BANK-RCPT',
          category: 'Receipt',
          nature: 'Both',
          voucherType: 'Receipt Voucher',
          prefix: 'BR',
          debitId: bankId,
          narrationId: collectionNarrationId,
          order: 20,
        },
        {
          code: 'TT003',
          name: 'Cash Payment',
          shortName: 'CASH-PAY',
          category: 'Payment',
          nature: 'Both',
          voucherType: 'Payment Voucher',
          prefix: 'CP',
          creditId: cashId,
          narrationId: paymentNarrationId,
          order: 30,
        },
        {
          code: 'TT004',
          name: 'Bank Payment',
          shortName: 'BANK-PAY',
          category: 'Payment',
          nature: 'Both',
          voucherType: 'Payment Voucher',
          prefix: 'BP',
          creditId: bankId,
          narrationId: paymentNarrationId,
          order: 40,
        },
        {
          code: 'TT005',
          name: 'Cash to Bank',
          shortName: 'C2B',
          category: 'Contra',
          nature: 'Transfer',
          voucherType: 'Contra Voucher',
          prefix: 'CT',
          debitId: bankId,
          creditId: cashId,
          order: 50,
        },
        {
          code: 'TT006',
          name: 'Bank to Cash',
          shortName: 'B2C',
          category: 'Contra',
          nature: 'Transfer',
          voucherType: 'Contra Voucher',
          prefix: 'CT',
          debitId: cashId,
          creditId: bankId,
          order: 60,
        },
        {
          code: 'TT007',
          name: 'Bank to Bank',
          shortName: 'B2B',
          category: 'Contra',
          nature: 'Transfer',
          voucherType: 'Contra Voucher',
          prefix: 'CT',
          debitId: bankId,
          creditId: bankId,
          order: 70,
        },
        {
          code: 'TT008',
          name: 'General Journal',
          shortName: 'JNL',
          category: 'Journal',
          nature: 'Both',
          voucherType: 'Journal Voucher',
          prefix: 'JV',
          narrationId: journalNarrationId,
          order: 80,
        },
        {
          code: 'TT009',
          name: 'Chit Collection',
          shortName: 'CHIT-COL',
          category: 'Collection',
          nature: 'Both',
          voucherType: 'Collection Voucher',
          prefix: 'CC',
          debitId: cashId,
          narrationId: collectionNarrationId,
          requireMember: true,
          requireChitGroup: true,
          requireAgent: true,
          order: 90,
        },
        {
          code: 'TT010',
          name: 'Advance Collection',
          shortName: 'ADV-COL',
          category: 'Collection',
          nature: 'Both',
          voucherType: 'Collection Voucher',
          prefix: 'AC',
          debitId: cashId,
          narrationId: collectionNarrationId,
          requireMember: true,
          requireChitGroup: true,
          order: 100,
        },
        {
          code: 'TT011',
          name: 'Auction Payout',
          shortName: 'AUC-PAY',
          category: 'Auction',
          nature: 'Both',
          voucherType: 'Auction Voucher',
          prefix: 'AP',
          creditId: bankId,
          narrationId: auctionNarrationId,
          requireMember: true,
          requireChitGroup: true,
          requireApproval: true,
          order: 110,
        },
        {
          code: 'TT012',
          name: 'Dividend Payment',
          shortName: 'DIV-PAY',
          category: 'Payment',
          nature: 'Both',
          voucherType: 'Payment Voucher',
          prefix: 'DP',
          creditId: bankId,
          narrationId: paymentNarrationId,
          requireMember: true,
          requireApproval: true,
          order: 120,
        },
        {
          code: 'TT013',
          name: 'Penalty Receipt',
          shortName: 'PEN-RCPT',
          category: 'Receipt',
          nature: 'Both',
          voucherType: 'Receipt Voucher',
          prefix: 'PR',
          debitId: cashId,
          requireMember: true,
          order: 130,
        },
        {
          code: 'TT014',
          name: 'Expense Adjustment',
          shortName: 'EXP-ADJ',
          category: 'Adjustment',
          nature: 'Both',
          voucherType: 'Journal Voucher',
          prefix: 'EA',
          narrationId: journalNarrationId,
          requireApproval: true,
          order: 140,
        },
        {
          code: 'TT015',
          name: 'Opening Balance',
          shortName: 'OB',
          category: 'Adjustment',
          nature: 'Both',
          voucherType: 'Journal Voucher',
          prefix: 'OB',
          narrationId: journalNarrationId,
          order: 150,
        },
      ];

    for (const item of seedTypes) {
      await pool.query(
        `INSERT INTO tblTransactionType (
           transaction_type_code, transaction_type_name, short_name, transaction_category,
           transaction_nature, description, voucher_type, default_voucher_prefix,
           auto_voucher_number, allow_manual_voucher_number, require_narration,
           default_narration_id, require_reference_number, require_attachment,
           default_debit_account_id, default_credit_account_id, allow_account_override,
           require_cost_category, require_cost_center, require_branch, require_agent,
           require_member, require_chit_group, allow_backdated_transaction,
           maximum_backdate_days, require_approval, approval_level,
           allow_partial_payment, allow_multiple_accounts, allow_multiple_branches,
           allow_reversal, require_supporting_document, branch_scope, display_order,
           effective_from, is_system_type, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 1, ?, 0, 0, ?, ?, 1, 0, 0, 1, ?, ?, ?, 0, NULL, ?, ?, 0, 0, 0, 1, 0, 'All Branches', ?, ?, 1, 'Active')`,
        [
          item.code,
          item.name,
          item.shortName,
          item.category,
          item.nature,
          `${item.name} transaction type`,
          item.voucherType,
          item.prefix,
          item.narrationId ?? null,
          item.debitId ?? null,
          item.creditId ?? null,
          item.requireAgent ? 1 : 0,
          item.requireMember ? 1 : 0,
          item.requireChitGroup ? 1 : 0,
          item.requireApproval ? 1 : 0,
          item.requireApproval ? 'Level 1' : null,
          item.order,
          today,
        ]
      );
    }
    console.log('[db] Seeded default transaction types TT001-TT015');
  }

  const [accountBudgetCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblAccountBudget`
  );
  if (Number(accountBudgetCountRows[0]?.count ?? 0) === 0) {
    const [fyRows] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id FROM tblFinancialYear WHERE status = 'Active' ORDER BY financial_year_id DESC LIMIT 1`
    );
    const [accountRows] = await pool.query<RowDataPacket[]>(
      `SELECT a.account_id, a.account_group_id, a.branch_id
       FROM tblAccount a
       WHERE a.account_code = 'ACC010' AND a.status = 'Active'
       LIMIT 1`
    );
    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE isActive = 1 ORDER BY branchID ASC LIMIT 1`
    );
    const [costCategoryRows] = await pool.query<RowDataPacket[]>(
      `SELECT category_id FROM tblCostCategory WHERE category_code = 'CCAT-OFF-RNT' LIMIT 1`
    );
    const [costCenterRows] = await pool.query<RowDataPacket[]>(
      `SELECT cost_center_id FROM tblCostCenter WHERE status = 'Active' ORDER BY cost_center_id ASC LIMIT 1`
    );

    const fyId = fyRows[0] ? Number(fyRows[0].financial_year_id) : 0;
    const accountId = accountRows[0] ? Number(accountRows[0].account_id) : 0;
    const groupId = accountRows[0] ? Number(accountRows[0].account_group_id) : 0;
    const branchId = Number(
      accountRows[0]?.branch_id ?? branchRows[0]?.branchID ?? 0
    );

    if (fyId > 0 && accountId > 0 && groupId > 0 && branchId > 0) {
      const annual = 240000;
      const monthly = 20000;
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblAccountBudget (
           budget_code, budget_name, financial_year_id, budget_period, budget_type, branch_id,
           description, account_group_id, ledger_account_id, cost_category_id, cost_center_id,
           annual_budget_amount, allocation_method, carry_forward_unused, allow_budget_exceed,
           maximum_exceed_percentage, require_approval_for_exceed, approval_required,
           allow_budget_revision, revision_approval_required, actual_utilized, status
         ) VALUES (?, ?, ?, 'Monthly', 'Expense Budget', ?, ?, ?, ?, ?, ?, ?, 'Equal Distribution', 0, 1, 10, 1, 0, 1, 0, 150000, 'Active')`,
        [
          'AB-RENT-001',
          'Office Rent Budget',
          fyId,
          branchId,
          'Annual office rent ledger budget',
          groupId,
          accountId,
          costCategoryRows[0] ? Number(costCategoryRows[0].category_id) : null,
          costCenterRows[0] ? Number(costCenterRows[0].cost_center_id) : null,
          annual,
        ]
      );
      const budgetId = Number(result.insertId);
      const months = [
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
      for (let index = 0; index < months.length; index += 1) {
        await pool.query(
          `INSERT INTO tblAccountBudgetAllocation
             (budget_id, period_key, period_label, period_order, allocation_percentage, budget_amount, actual_amount)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
          [
            budgetId,
            `M${index + 1}`,
            months[index],
            index + 1,
            Number((100 / 12).toFixed(2)),
            monthly,
            index < 7 ? Math.round(150000 / 7) : 0,
          ]
        );
      }
      console.log('[db] Seeded sample account budget AB-RENT-001');
    }
  }

  const [bankCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblBank`
  );
  if (Number(bankCountRows[0]?.count ?? 0) === 0) {
    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch WHERE isActive = 1 ORDER BY branchID ASC LIMIT 1`
    );
    const [ledgerRows] = await pool.query<RowDataPacket[]>(
      `SELECT account_id FROM tblAccount WHERE account_code IN ('ACC003', 'ACC004') AND status = 'Active' ORDER BY account_code ASC LIMIT 1`
    );
    const branchId = branchRows[0] ? Number(branchRows[0].branchID) : null;
    const ledgerId = ledgerRows[0] ? Number(ledgerRows[0].account_id) : null;
    const today = new Date().toISOString().slice(0, 10);

    const seedBanks = [
      {
        code: 'BNK001',
        name: 'HDFC Bank',
        shortName: 'HDFC',
        type: 'Private Sector',
        holder: 'Chit Care Pvt Ltd',
        accountNumber: '50100123456789',
        accountType: 'Current',
        ifsc: 'HDFC0001234',
        branchName: 'Anna Nagar',
        city: 'Chennai',
        state: 'Tamil Nadu',
        opening: 250000,
        usages: ['Collection', 'Payment', 'Chit Operations'],
      },
      {
        code: 'BNK002',
        name: 'State Bank of India',
        shortName: 'SBI',
        type: 'Public Sector',
        holder: 'Chit Care Pvt Ltd',
        accountNumber: '30123456789012',
        accountType: 'Current',
        ifsc: 'SBIN0000456',
        branchName: 'Trichy Main',
        city: 'Trichy',
        state: 'Tamil Nadu',
        opening: 175000,
        usages: ['Office Expenses', 'Salary', 'General Banking'],
      },
    ];

    for (const item of seedBanks) {
      const encrypted = encryptField(item.accountNumber);
      const last4 = lastDigits(item.accountNumber, 4);
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblBank (
           bank_code, bank_name, bank_short_name, bank_type, description, account_holder_name,
           account_number_encrypted, account_number_last4, account_type, ifsc_code, bank_branch_name,
           city, state, company_name, branch_scope, default_branch_id, linked_ledger_account_id,
           opening_balance, opening_balance_type, opening_balance_date, current_balance,
           reconciliation_required, reconciliation_pending, allow_direct_posting, allow_bank_transfers,
           allow_cheque_transactions, allow_online_transactions, neft_enabled, rtgs_enabled,
           imps_enabled, cheque_enabled, account_opening_date, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Chit Care', 'All Branches', ?, ?, ?, 'Debit', ?, ?, 1, 0, 1, 1, 1, 1, 1, 1, 1, 1, ?, 'Active')`,
        [
          item.code,
          item.name,
          item.shortName,
          item.type,
          `${item.name} company account`,
          item.holder,
          encrypted,
          last4,
          item.accountType,
          item.ifsc,
          item.branchName,
          item.city,
          item.state,
          branchId,
          ledgerId,
          item.opening,
          today,
          item.opening,
          today,
        ]
      );
      const bankId = Number(result.insertId);
      for (const usage of item.usages) {
        await pool.query(
          `INSERT INTO tblBankUsageMapping (bank_id, usage_type) VALUES (?, ?)`,
          [bankId, usage]
        );
      }
    }
    console.log('[db] Seeded sample bank accounts BNK001-BNK002');
  }

  const [trBookCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblTRBook`
  );
  if (Number(trBookCountRows[0]?.count ?? 0) === 0) {
    const [fyRows] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id FROM tblFinancialYear ORDER BY financial_year_id ASC LIMIT 1`
    );
    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch ORDER BY branchID ASC LIMIT 1`
    );
    const [cashAcc] = await pool.query<RowDataPacket[]>(
      `SELECT a.account_id, a.account_group_id, a.account_nature
       FROM tblAccount a
       WHERE a.account_type = 'Cash-in-Hand' AND a.status = 'Active'
       ORDER BY a.account_id ASC LIMIT 1`
    );
    const [bankAcc] = await pool.query<RowDataPacket[]>(
      `SELECT a.account_id, a.account_group_id, a.account_nature
       FROM tblAccount a
       WHERE a.account_type = 'Bank Accounts' AND a.status = 'Active'
       ORDER BY a.account_id ASC LIMIT 1`
    );
    const [bankRows] = await pool.query<RowDataPacket[]>(
      `SELECT bank_id FROM tblBank WHERE status = 'Active' ORDER BY bank_id ASC LIMIT 1`
    );

    const fyId = Number(fyRows[0]?.financial_year_id ?? 0);
    const branchId = Number(branchRows[0]?.branchID ?? 0);
    const today = new Date().toISOString().slice(0, 10);

    if (fyId && branchId && cashAcc[0]) {
      await pool.query(
        `INSERT INTO tblTRBook (
           tr_book_code, tr_book_name, tr_book_type, book_number, description, company_name,
           branch_id, financial_year_id, linked_account_group_id, linked_ledger_account_id,
           account_nature, opening_balance, opening_balance_type, opening_balance_date,
           current_balance, voucher_number_prefix, auto_number_generation, starting_number,
           number_reset_frequency, allow_backdated_entries, require_narration,
           require_reference_number, allow_manual_entry, require_approval, display_order,
           allow_view, allow_entry, allow_edit, allow_approval, allow_export, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 0, 1, 0, 1, 0, ?, 1, 1, 1, 0, 1, 'Active')`,
        [
          'TRB001',
          'Main Cash Book',
          'Cash Book',
          'CB-01',
          'Primary cash transaction register',
          'Chit Care',
          branchId,
          fyId,
          cashAcc[0].account_group_id ?? null,
          cashAcc[0].account_id,
          cashAcc[0].account_nature ?? 'Debit',
          25000,
          'Debit',
          today,
          25000,
          'CB',
          'Financial Year',
          1,
        ]
      );
    }

    if (fyId && branchId && bankAcc[0] && bankRows[0]) {
      await pool.query(
        `INSERT INTO tblTRBook (
           tr_book_code, tr_book_name, tr_book_type, book_number, description, company_name,
           branch_id, financial_year_id, linked_account_group_id, linked_ledger_account_id,
           linked_bank_id, account_nature, opening_balance, opening_balance_type,
           opening_balance_date, current_balance, voucher_number_prefix, auto_number_generation,
           starting_number, number_reset_frequency, allow_backdated_entries, require_narration,
           require_reference_number, allow_manual_entry, require_approval, display_order,
           allow_view, allow_entry, allow_edit, allow_approval, allow_export, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 0, 1, 1, 1, 0, ?, 1, 1, 1, 0, 1, 'Active')`,
        [
          'TRB002',
          'HDFC Bank Book',
          'Bank Book',
          'BB-01',
          'HDFC current account transaction register',
          'Chit Care',
          branchId,
          fyId,
          bankAcc[0].account_group_id ?? null,
          bankAcc[0].account_id,
          bankRows[0].bank_id,
          bankAcc[0].account_nature ?? 'Debit',
          150000,
          'Debit',
          today,
          150000,
          'BB',
          'Financial Year',
          2,
        ]
      );
    }

    console.log('[db] Seeded sample TR books TRB001-TRB002');
  }

  const [staffTrBookEntryCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblStaffTRBookEntry`
  );
  if (Number(staffTrBookEntryCountRows[0]?.count ?? 0) === 0) {
    await pool.query(
      `INSERT INTO tblStaffTRBookEntry (book_series, book_no, from_no, to_no, status)
       VALUES (?, ?, ?, ?, 'Active')`,
      ['tr1', 1, 1, 101]
    );
    console.log('[db] Seeded sample staff TR book entry tr1 / 1');
  }

  const [courtCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblCourt`
  );
  if (Number(courtCountRows[0]?.count ?? 0) === 0) {
    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch ORDER BY branchID ASC LIMIT 1`
    );
    const branchId = Number(branchRows[0]?.branchID ?? 0);
    if (branchId) {
      await pool.query(
        `INSERT INTO tblCourt (
           court_code, court_name, court_short, branch_id, city_name, status
         ) VALUES (?, ?, ?, ?, ?, 'Active')`,
        ['CRT001', 'City Civil Court', 'CCIV', branchId, 'Chennai']
      );
      console.log('[db] Seeded sample court CRT001');
    }
  }

  const [advocateCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblAdvocate`
  );
  if (Number(advocateCountRows[0]?.count ?? 0) === 0) {
    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID FROM tblBranch ORDER BY branchID ASC LIMIT 1`
    );
    const branchId = Number(branchRows[0]?.branchID ?? 0);
    const today = new Date().toISOString().slice(0, 10);
    if (branchId) {
      await pool.query(
        `INSERT INTO tblAdvocate (
           advocate_code, advocate_name, advocate_short, branch_id, appointment_date,
           city_name, address, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Active')`,
        [
          'ADV001',
          'Panel Advocate',
          'PANEL',
          branchId,
          today,
          'Chennai',
          'High Court Campus',
        ]
      );
      console.log('[db] Seeded sample advocate ADV001');
    }
  }

  const [suitCauseCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM tblSuitCause`
  );
  if (Number(suitCauseCountRows[0]?.count ?? 0) === 0) {
    const suitCauses = [
      { code: 'SC001', name: 'Cheque Bounce Cases', description: 'NI Act / cheque dishonour matters' },
      { code: 'SC002', name: 'Criminal Cases', description: 'Criminal prosecution matters' },
      { code: 'SC003', name: 'Criminal Cause', description: 'Criminal cause listings' },
      { code: 'SC004', name: 'Original Suit', description: 'Original civil suits' },
    ];
    for (const item of suitCauses) {
      await pool.query(
        `INSERT INTO tblSuitCause (suit_cause_code, suit_cause_name, description, status)
         VALUES (?, ?, ?, 'Active')`,
        [item.code, item.name, item.description]
      );
    }
    console.log('[db] Seeded sample suit causes SC001-SC004');
  }

  const [adminRows] = await pool.query<RowDataPacket[]>(
    `SELECT UserId, IsActive FROM tblUser WHERE UserName = 'admin' LIMIT 1`
  );
  let adminUserId = Number(adminRows[0]?.UserId ?? 0);

  if (!adminUserId) {
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblUser (UserName, Email, FullName, PhoneNumber, Role, IsActive, firstName, lastName, emailID)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ['admin', 'admin@chit.local', 'Chit Admin', '9876543210', 'Admin', 'Chit', 'Admin', 'admin@chit.local']
    );
    adminUserId = Number(result.insertId);
    console.log('[db] Seeded default admin user (admin / admin123)');
  } else if (!adminRows[0]?.IsActive) {
    await pool.query(`UPDATE tblUser SET IsActive = 1 WHERE UserId = ?`, [adminUserId]);
  }

  const [currentPasswordRows] = await pool.query<RowDataPacket[]>(
    `SELECT PasswordId
     FROM tblUserPassword
     WHERE UserId = ? AND IsCurrent = 1
     ORDER BY PasswordId DESC
     LIMIT 1`,
    [adminUserId]
  );

  if (!currentPasswordRows[0]) {
    const passwordHash = await bcrypt.hash('admin123', 10);
    await pool.query(
      `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent)
       VALUES (?, ?, 1)`,
      [adminUserId, passwordHash]
    );
    console.log('[db] Seeded default admin password (admin / admin123)');
  }

  await pool.query(
    `UPDATE tblSelfChit
     SET self_chit_code = CONCAT('SCH-', LPAD(self_chit_id, 3, '0'))
     WHERE self_chit_code IS NULL OR self_chit_code = ''`
  );
  await pool.query(
    `UPDATE tblChitGroupMember
     SET enrollment_code = CONCAT('ENR-', LPAD(group_member_id, 3, '0'))
     WHERE enrollment_code IS NULL OR enrollment_code = ''`
  );

  await ensureEntryUniqueCodes();

  await createHrTables(pool);
  await createStaffTables(pool);
  await ensureEntryUniqueCodes();
  await createSupportTables(pool);
  await ensureStandardColumns();
  await ensureAccessScopeSchema(rawPool, database);
}

export const dbInitPromise = initDatabase();
