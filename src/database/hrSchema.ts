/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the hr schema for the database.
 */
import type { Pool } from 'mysql2/promise';

const AUDIT = `
      isPublish TINYINT(1) NOT NULL DEFAULT 1,
      isActive TINYINT(1) NOT NULL DEFAULT 1,
      createdBy BIGINT NULL,
      updatedBy BIGINT NULL,
      createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP`;

const TAIL = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

/** HR tables: attendance, leave management and payroll. Safe to run on every start. */
export async function createHrTables(pool: Pool): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblEmployeeAttendance (
      attendanceID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      attendanceDate DATE NOT NULL,
      status VARCHAR(20) NOT NULL,
      inTime TIME NULL,
      outTime TIME NULL,
      workMinutes INT NULL,
      remarks VARCHAR(255) NULL,
      markedBy INT NULL,${AUDIT},
      UNIQUE KEY uq_att_user_date (userID, attendanceDate),
      INDEX idx_att_date (attendanceDate)
    ) ${TAIL}
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblLeaveType (
      leaveTypeID INT AUTO_INCREMENT PRIMARY KEY,
      leaveCode VARCHAR(20) NOT NULL,
      leaveName VARCHAR(100) NOT NULL,
      annualQuota DECIMAL(6,1) NOT NULL DEFAULT 0,
      isPaid TINYINT(1) NOT NULL DEFAULT 1,
      carryForward TINYINT(1) NOT NULL DEFAULT 0,
      description VARCHAR(255) NULL,${AUDIT},
      UNIQUE KEY uq_leave_code (leaveCode)
    ) ${TAIL}
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblLeaveApplication (
      leaveApplicationID INT AUTO_INCREMENT PRIMARY KEY,
      userID INT NOT NULL,
      leaveTypeID INT NOT NULL,
      fromDate DATE NOT NULL,
      toDate DATE NOT NULL,
      halfDay TINYINT(1) NOT NULL DEFAULT 0,
      days DECIMAL(6,1) NOT NULL,
      reason VARCHAR(500) NULL,
      status VARCHAR(20) NOT NULL DEFAULT 'Pending',
      decidedBy INT NULL,
      decidedAt DATETIME NULL,
      decisionRemarks VARCHAR(255) NULL,${AUDIT},
      INDEX idx_leave_user (userID),
      INDEX idx_leave_status (status),
      INDEX idx_leave_from (fromDate)
    ) ${TAIL}
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSalaryProcessing (
      processingID INT AUTO_INCREMENT PRIMARY KEY,
      payMonth CHAR(7) NOT NULL,
      branchKey INT NOT NULL DEFAULT 0,
      branchID INT NULL,
      employees INT NOT NULL DEFAULT 0,
      totalGross DECIMAL(14,2) NOT NULL DEFAULT 0,
      totalDeductions DECIMAL(14,2) NOT NULL DEFAULT 0,
      totalNet DECIMAL(14,2) NOT NULL DEFAULT 0,
      remarks VARCHAR(255) NULL,
      processedBy INT NULL,${AUDIT},
      UNIQUE KEY uq_salary_month_branch (payMonth, branchKey)
    ) ${TAIL}
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tblSalaryProcessingLine (
      lineID INT AUTO_INCREMENT PRIMARY KEY,
      processingID INT NOT NULL,
      userID INT NOT NULL,
      workingDays DECIMAL(5,1) NOT NULL DEFAULT 0,
      payableDays DECIMAL(5,1) NOT NULL DEFAULT 0,
      basicSalary DECIMAL(12,2) NOT NULL DEFAULT 0,
      hra DECIMAL(12,2) NOT NULL DEFAULT 0,
      allowances DECIMAL(12,2) NOT NULL DEFAULT 0,
      grossSalary DECIMAL(12,2) NOT NULL DEFAULT 0,
      pfDeduction DECIMAL(12,2) NOT NULL DEFAULT 0,
      esiDeduction DECIMAL(12,2) NOT NULL DEFAULT 0,
      otherDeductions DECIMAL(12,2) NOT NULL DEFAULT 0,
      totalDeductions DECIMAL(12,2) NOT NULL DEFAULT 0,
      netSalary DECIMAL(12,2) NOT NULL DEFAULT 0,
      paymentStatus VARCHAR(10) NOT NULL DEFAULT 'Unpaid',
      paidOn DATE NULL,
      paymentMode VARCHAR(30) NULL,
      paymentReference VARCHAR(100) NULL,
      paidBy INT NULL,${AUDIT},
      UNIQUE KEY uq_salary_line (processingID, userID),
      INDEX idx_salary_line_user (userID),
      INDEX idx_salary_line_status (paymentStatus)
    ) ${TAIL}
  `);
}
