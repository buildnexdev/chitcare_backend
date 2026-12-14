/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the hr reports routes.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';
import {
  employeeFilters,
  EMPLOYEE_FROM,
  intOrNull,
  localToday,
  monthOrCurrent,
  requireDate,
  round1,
  round2,
  str,
} from './hrCommon';

const router = Router();
router.use(requireAuthentication);

const ATTENDANCE_STATUSES = ['Present', 'Late', 'Half Day', 'Absent', 'Leave', 'On Duty', 'Week Off', 'Holiday'];
const MAX_ROWS = 3000;

/* ─────────────────────────────── Employee report ─────────────────────────────── */

router.get('/employees', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const params: Array<string | number> = [];
  const filters = employeeFilters(query, params);
  const status = str(query.status);
  if (status) {
    filters.push(`COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) = ?`);
    params.push(status);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT u.UserId AS userID, u.employeeCode, u.FullName AS fullName, u.gender, u.PhoneNumber AS phone,
       u.emailID AS email, b.branchName, o.department, o.designation, o.employmentType,
       DATE_FORMAT(o.joiningDate, '%Y-%m-%d') AS joiningDate,
       COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) AS employeeStatus
     ${EMPLOYEE_FROM}
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT ${MAX_ROWS}`,
    params
  );
  const byStatus: Record<string, number> = {};
  const byDepartment: Record<string, number> = {};
  for (const row of rows) {
    byStatus[String(row.employeeStatus)] = (byStatus[String(row.employeeStatus)] ?? 0) + 1;
    const dept = row.department ? String(row.department) : 'Unassigned';
    byDepartment[dept] = (byDepartment[dept] ?? 0) + 1;
  }
  sendSuccess(response, {
    summary: { total: rows.length, byStatus, byDepartment },
    data: rows.map((row) => ({
      userID: Number(row.userID),
      employeeCode: row.employeeCode ?? null,
      fullName: row.fullName ?? null,
      gender: row.gender ?? null,
      phone: row.phone ?? null,
      email: row.email ?? null,
      branchName: row.branchName ?? null,
      department: row.department ?? null,
      designation: row.designation ?? null,
      employmentType: row.employmentType ?? null,
      joiningDate: row.joiningDate ?? null,
      employeeStatus: String(row.employeeStatus),
    })),
  });
});

/* ────────────────────────────── Attendance report ────────────────────────────── */

router.get('/attendance', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const today = localToday();
  const from = query.from ? requireDate(query.from, 'From date') : `${today.slice(0, 7)}-01`;
  const to = query.to ? requireDate(query.to, 'To date') : today;
  if (from > to) throw AppError.validation('"From" date cannot be after "To" date.');

  const params: Array<string | number> = [];
  const filters = employeeFilters(query, params, { activeOnly: true });
  const [employees] = await pool.query<RowDataPacket[]>(
    `SELECT u.UserId AS userID, u.employeeCode, u.FullName AS fullName, b.branchName, o.department, o.designation
     ${EMPLOYEE_FROM}
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT ${MAX_ROWS}`,
    params
  );
  const ids = employees.map((row) => Number(row.userID));
  const records = ids.length
    ? (
        await pool.query<RowDataPacket[]>(
          `SELECT userID, status, COUNT(*) AS total, COALESCE(SUM(workMinutes), 0) AS minutes
           FROM tblEmployeeAttendance WHERE attendanceDate BETWEEN ? AND ? AND userID IN (?)
           GROUP BY userID, status`,
          [from, to, ids]
        )
      )[0]
    : [];
  const byUser = new Map<number, { counts: Record<string, number>; minutes: number }>();
  for (const record of records) {
    const entry = byUser.get(Number(record.userID)) ?? { counts: {}, minutes: 0 };
    entry.counts[String(record.status)] = Number(record.total);
    entry.minutes += Number(record.minutes);
    byUser.set(Number(record.userID), entry);
  }
  const totals: Record<string, number> = Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, 0]));
  const data = employees.map((employee) => {
    const entry = byUser.get(Number(employee.userID)) ?? { counts: {}, minutes: 0 };
    const counts = Object.fromEntries(ATTENDANCE_STATUSES.map((s) => [s, entry.counts[s] ?? 0])) as Record<string, number>;
    for (const s of ATTENDANCE_STATUSES) totals[s] += counts[s];
    const marked = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const worked = counts.Present + counts.Late + counts['On Duty'] + counts['Half Day'] * 0.5;
    const working = marked - counts['Week Off'] - counts.Holiday;
    return {
      userID: Number(employee.userID),
      employeeCode: employee.employeeCode ?? null,
      fullName: employee.fullName ?? null,
      branchName: employee.branchName ?? null,
      department: employee.department ?? null,
      designation: employee.designation ?? null,
      counts,
      marked,
      workHours: round1(entry.minutes / 60),
      attendancePercent: working > 0 ? round1((worked / working) * 100) : null,
    };
  });
  sendSuccess(response, { from, to, summary: { employees: data.length, totals }, data });
});

/* ─────────────────────────────── Leave report ─────────────────────────────── */

router.get('/leave', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const today = localToday();
  const from = query.from ? requireDate(query.from, 'From date') : `${today.slice(0, 4)}-01-01`;
  const to = query.to ? requireDate(query.to, 'To date') : `${today.slice(0, 4)}-12-31`;
  if (from > to) throw AppError.validation('"From" date cannot be after "To" date.');

  const params: Array<string | number> = [];
  const filters = employeeFilters(query, params);
  filters.push('a.isPublish = 1', 'a.toDate >= ?', 'a.fromDate <= ?');
  params.push(from, to);
  const status = str(query.status);
  if (status) {
    filters.push('a.status = ?');
    params.push(status);
  }
  const leaveTypeID = intOrNull(query.leaveTypeId);
  if (leaveTypeID) {
    filters.push('a.leaveTypeID = ?');
    params.push(leaveTypeID);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT a.leaveApplicationID, DATE_FORMAT(a.fromDate, '%Y-%m-%d') AS fromDate, DATE_FORMAT(a.toDate, '%Y-%m-%d') AS toDate,
       a.halfDay, a.days, a.status, a.reason, DATE_FORMAT(a.createdAt, '%Y-%m-%d') AS appliedOn,
       u.employeeCode, u.FullName AS fullName, b.branchName, o.department,
       t.leaveCode, t.leaveName, d.FullName AS decidedByName
     FROM tblLeaveApplication a
     JOIN tblUser u ON u.UserId = a.userID
     JOIN tblLeaveType t ON t.leaveTypeID = a.leaveTypeID
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     LEFT JOIN tblUser d ON d.UserId = a.decidedBy
     WHERE ${filters.join(' AND ')}
     ORDER BY a.fromDate DESC, a.leaveApplicationID DESC LIMIT ${MAX_ROWS}`,
    params
  );
  const byStatus: Record<string, number> = {};
  const byType: Record<string, number> = {};
  let approvedDays = 0;
  for (const row of rows) {
    byStatus[String(row.status)] = (byStatus[String(row.status)] ?? 0) + 1;
    if (row.status === 'Approved') {
      approvedDays += Number(row.days);
      byType[String(row.leaveName)] = round1((byType[String(row.leaveName)] ?? 0) + Number(row.days));
    }
  }
  sendSuccess(response, {
    from,
    to,
    summary: { total: rows.length, approvedDays: round1(approvedDays), byStatus, byType },
    data: rows.map((row) => ({
      leaveApplicationID: Number(row.leaveApplicationID),
      employeeCode: row.employeeCode ?? null,
      fullName: row.fullName ?? null,
      branchName: row.branchName ?? null,
      department: row.department ?? null,
      leaveCode: String(row.leaveCode),
      leaveName: String(row.leaveName),
      fromDate: String(row.fromDate),
      toDate: String(row.toDate),
      halfDay: Boolean(row.halfDay),
      days: Number(row.days),
      status: String(row.status),
      reason: row.reason ?? null,
      appliedOn: row.appliedOn ?? null,
      decidedByName: row.decidedByName ?? null,
    })),
  });
});

/* ─────────────────────────────── Salary report ─────────────────────────────── */

router.get('/salary', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const month = monthOrCurrent(query.month);
  const params: Array<string | number> = [month];
  const filters = ['p.payMonth = ?', 'p.isPublish = 1', 'l.isPublish = 1'];
  const branchId = intOrNull(query.branchId);
  if (branchId) {
    filters.push('u.branchID = ?');
    params.push(branchId);
  }
  const department = str(query.department);
  if (department) {
    filters.push('o.department = ?');
    params.push(department);
  }
  const paymentStatus = str(query.paymentStatus);
  if (paymentStatus === 'Paid' || paymentStatus === 'Unpaid') {
    filters.push('l.paymentStatus = ?');
    params.push(paymentStatus);
  }
  const search = str(query.search);
  if (search) {
    filters.push('(u.FullName LIKE ? OR u.employeeCode LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT l.userID, u.employeeCode, u.FullName AS fullName, b.branchName, o.department, o.designation,
       l.workingDays, l.payableDays, l.grossSalary, l.totalDeductions, l.netSalary, l.paymentStatus,
       DATE_FORMAT(l.paidOn, '%Y-%m-%d') AS paidOn, l.paymentMode
     FROM tblSalaryProcessingLine l
     JOIN tblSalaryProcessing p ON p.processingID = l.processingID
     JOIN tblUser u ON u.UserId = l.userID
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT ${MAX_ROWS}`,
    params
  );
  const data = rows.map((row) => ({
    userID: Number(row.userID),
    employeeCode: row.employeeCode ?? null,
    fullName: row.fullName ?? null,
    branchName: row.branchName ?? null,
    department: row.department ?? null,
    designation: row.designation ?? null,
    workingDays: Number(row.workingDays),
    payableDays: Number(row.payableDays),
    grossSalary: Number(row.grossSalary),
    totalDeductions: Number(row.totalDeductions),
    netSalary: Number(row.netSalary),
    paymentStatus: String(row.paymentStatus),
    paidOn: row.paidOn ?? null,
    paymentMode: row.paymentMode ?? null,
  }));
  const sum = (pick: (row: (typeof data)[number]) => number) => round2(data.reduce((total, row) => total + pick(row), 0));
  sendSuccess(response, {
    month,
    summary: {
      employees: data.length,
      totalGross: sum((row) => row.grossSalary),
      totalDeductions: sum((row) => row.totalDeductions),
      totalNet: sum((row) => row.netSalary),
      paidNet: sum((row) => (row.paymentStatus === 'Paid' ? row.netSalary : 0)),
      unpaidNet: sum((row) => (row.paymentStatus === 'Paid' ? 0 : row.netSalary)),
    },
    data,
  });
});

export default router;
