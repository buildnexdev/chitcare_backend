import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mysql, { type Pool, type RowDataPacket } from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const host = process.env.DB_HOST ?? '127.0.0.1';
const port = Number(process.env.DB_PORT ?? 3306);
const user = process.env.DB_USER ?? 'root';
const password = process.env.DB_PASSWORD ?? 'root';
const database = process.env.DB_NAME ?? 'chitcare_db';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Database port must be an integer between 1 and 65535.');
}

export const pool: Pool = mysql.createPool({
  host,
  port,
  user,
  password,
  database,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  multipleStatements: true,
  dateStrings: true,
});

async function ensureColumn(table: string, column: string, definition: string): Promise<void> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count
     FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [database, table, column]
  );
  if (Number(rows[0]?.count ?? 0) === 0) {
    await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
  }
}

export async function initDatabase(): Promise<void> {
  const rootConn = await mysql.createConnection({ host, port, user, password });
  await rootConn.query(
    `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
  );
  await rootConn.end();

  const schemaFile = path.join(__dirname, 'schema.mysql.sql');
  if (fs.existsSync(schemaFile)) {
    await pool.query(fs.readFileSync(schemaFile, 'utf8'));
  }

  // Extend tblUser with personal employee fields (compatible with existing auth columns)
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
  ];

  for (const [column, definition] of userColumns) {
    await ensureColumn('tblUser', column, definition);
  }

  // Related employee detail tables (FK to existing UserId)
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
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_branch_code (branchCode),
      INDEX idx_branch_name (branchName),
      INDEX idx_branch_pincode (branchPincode),
      INDEX idx_branch_manager (branchManagerID)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblRole (
      roleID INT AUTO_INCREMENT PRIMARY KEY,
      roleCode VARCHAR(40) NOT NULL,
      roleName VARCHAR(150) NOT NULL,
      level TINYINT NOT NULL,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_role_code (roleCode),
      INDEX idx_role_name (roleName),
      INDEX idx_role_level (level)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const [existing] = await pool.query(
    `SELECT COUNT(*) AS count FROM tblUser WHERE UserName = 'admin'`
  );
  const count = Number((existing as Array<{ count: number }>)[0]?.count ?? 0);

  if (count === 0) {
    const [result] = await pool.query(
      `INSERT INTO tblUser (UserName, Email, FullName, PhoneNumber, Role, IsActive, firstName, lastName, emailID)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ['admin', 'admin@chit.local', 'Chit Admin', '9876543210', 'Admin', 'Chit', 'Admin', 'admin@chit.local']
    );

    const userId = Number((result as { insertId: number }).insertId);
    const passwordHash = await bcrypt.hash('admin123', 10);

    await pool.query(
      `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent)
       VALUES (?, ?, 1)`,
      [userId, passwordHash]
    );

    console.log('[db] Seeded default admin user (admin / admin123)');
  }
}

export const dbInitPromise = initDatabase();
