/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file is used to create the payroll routes for the HR modules.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';
import {
  daysBetween,
  employeeFilters,
  EMPLOYEE_FROM,
  intOrNull,
  localToday,
  money,
  monthBounds,
  monthOrCurrent,
  optionalDate,
  pageParams,
  requireDate,
  round1,
  round2,
  str,
  addDays,
} from './hrCommon';

/* Create the payroll routes */
const router = Router();

/* Use the require authentication middleware */
router.use(requireAuthentication);

export const PAYMENT_MODES = ['Bank Transfer', 'Cash', 'Cheque', 'UPI'] as const;

router.get('/lookups', async (_request, response) => {
  const [departments] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT o.department FROM tblUserOfficialDetails o
     JOIN tblUser u ON u.UserId = o.userID AND u.isPublish = 1
     WHERE o.department IS NOT NULL AND o.department <> '' ORDER BY o.department`
  );
  sendSuccess(response, {
    paymentModes: PAYMENT_MODES,
    departments: departments.map((row) => String(row.department)),
  });
});

/* ───────────────────────────── Salary structure ───────────────────────────── */

const structureRow = (row: RowDataPacket) => {
  const basicSalary = Number(row.basicSalary ?? 0);
  const hra = Number(row.hra ?? 0);
  const allowances = Number(row.allowances ?? 0);
  const pfDeduction = Number(row.pfDeduction ?? 0);
  const esiDeduction = Number(row.esiDeduction ?? 0);
  const otherDeductions = Number(row.otherDeductions ?? 0);
  const grossSalary = round2(basicSalary + hra + allowances);
  return {
    userID: Number(row.userID),
    employeeCode: row.employeeCode ?? null,
    fullName: row.fullName ?? null,
    branchName: row.branchName ?? null,
    department: row.department ?? null,
    designation: row.designation ?? null,
    employeeStatus: row.employeeStatus ?? null,
    basicSalary,
    hra,
    allowances,
    grossSalary,
    pfDeduction,
    esiDeduction,
    otherDeductions,
    netSalary: round2(Math.max(0, grossSalary - pfDeduction - esiDeduction - otherDeductions)),
    salaryPaymentMode: row.salaryPaymentMode ?? null,
    salaryEffectiveDate: row.salaryEffectiveDate ?? null,
    configured: grossSalary > 0,
  };
};

const STRUCTURE_COLUMNS = `u.UserId AS userID, u.employeeCode, u.FullName AS fullName, b.branchName,
  o.department, o.designation, COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) AS employeeStatus,
  o.basicSalary, o.hra, o.allowances, o.pfDeduction, o.esiDeduction, o.otherDeductions, o.salaryPaymentMode,
  DATE_FORMAT(o.salaryEffectiveDate, '%Y-%m-%d') AS salaryEffectiveDate`;

router.get('/structures', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  const params: Array<string | number> = [];
  const filters = employeeFilters(query, params, { activeOnly: true });
  const baseWhere = filters.join(' AND ');
  const baseParams = [...params];

  const [countRows] = await pool.query<RowDataPacket[]>(
    `SELECT (COALESCE(o.basicSalary, 0) + COALESCE(o.hra, 0) + COALESCE(o.allowances, 0) > 0) AS configured, COUNT(*) AS total
     ${EMPLOYEE_FROM} WHERE ${baseWhere} GROUP BY configured`,
    baseParams
  );
  let configuredTotal = 0;
  let pendingTotal = 0;
  for (const row of countRows) {
    if (Number(row.configured)) configuredTotal = Number(row.total);
    else pendingTotal = Number(row.total);
  }

  const status = str(query.status);
  let where = baseWhere;
  if (status === 'Configured') where += ' AND (COALESCE(o.basicSalary, 0) + COALESCE(o.hra, 0) + COALESCE(o.allowances, 0)) > 0';
  if (status === 'Not configured') where += ' AND (COALESCE(o.basicSalary, 0) + COALESCE(o.hra, 0) + COALESCE(o.allowances, 0)) = 0';
  const total = status === 'Configured' ? configuredTotal : status === 'Not configured' ? pendingTotal : configuredTotal + pendingTotal;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${STRUCTURE_COLUMNS} ${EMPLOYEE_FROM}
     WHERE ${where}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT ? OFFSET ?`,
    [...baseParams, pageSize, offset]
  );
  sendSuccess(response, {
    page,
    pageSize,
    total,
    counts: { configured: configuredTotal, notConfigured: pendingTotal },
    data: rows.map(structureRow),
  });
});

router.get('/structures/:userID', async (request, response) => {
  const userID = intOrNull(request.params.userID);
  if (!userID) throw AppError.invalid('Invalid employee.');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${STRUCTURE_COLUMNS} ${EMPLOYEE_FROM} WHERE u.UserId = ? AND u.isPublish = 1`,
    [userID]
  );
  if (!rows.length) throw AppError.notFound('Employee not found.');
  sendSuccess(response, structureRow(rows[0]));
});

router.put('/structures/:userID', async (request, response) => {
  const userID = intOrNull(request.params.userID);
  if (!userID) throw AppError.invalid('Invalid employee.');
  const body = request.body ?? {};
  const basicSalary = money(body.basicSalary, 'Basic salary', { required: true });
  const hra = money(body.hra, 'HRA');
  const allowances = money(body.allowances, 'Allowances');
  const pfDeduction = money(body.pfDeduction, 'PF deduction');
  const esiDeduction = money(body.esiDeduction, 'ESI deduction');
  const otherDeductions = money(body.otherDeductions, 'Other deductions');
  if (basicSalary <= 0) throw AppError.validation('Basic salary must be greater than zero.');
  const grossSalary = round2(basicSalary + hra + allowances);
  const totalDeductions = round2(pfDeduction + esiDeduction + otherDeductions);
  if (totalDeductions > grossSalary) throw AppError.validation('Deductions cannot be more than the gross salary.');
  const mode = str(body.salaryPaymentMode);
  if (mode && !PAYMENT_MODES.includes(mode as (typeof PAYMENT_MODES)[number])) {
    throw AppError.validation('Choose a valid payment mode.');
  }
  const effective = optionalDate(body.salaryEffectiveDate, 'Effective date');
  const netSalary = round2(grossSalary - totalDeductions);

  const [[user]] = await pool.query<RowDataPacket[]>(
    `SELECT FullName FROM tblUser WHERE UserId = ? AND isPublish = 1`,
    [userID]
  );
  if (!user) throw AppError.notFound('Employee not found.');

  await pool.query(
    `INSERT INTO tblUserOfficialDetails
       (userID, employeeName, basicSalary, hra, allowances, grossSalary, pfDeduction, esiDeduction,
        otherDeductions, netSalary, salaryPaymentMode, salaryEffectiveDate)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE basicSalary = VALUES(basicSalary), hra = VALUES(hra), allowances = VALUES(allowances),
       grossSalary = VALUES(grossSalary), pfDeduction = VALUES(pfDeduction), esiDeduction = VALUES(esiDeduction),
       otherDeductions = VALUES(otherDeductions), netSalary = VALUES(netSalary),
       salaryPaymentMode = VALUES(salaryPaymentMode), salaryEffectiveDate = VALUES(salaryEffectiveDate)`,
    [userID, user.FullName ?? null, basicSalary, hra, allowances, grossSalary, pfDeduction, esiDeduction, otherDeductions, netSalary, mode || null, effective]
  );
  sendSuccess(response, { userID, grossSalary, netSalary }, 'Salary structure saved');
});

/* ───────────────────────────── Salary processing ───────────────────────────── */

type ComputedLine = {
  userID: number;
  employeeCode: string | null;
  fullName: string | null;
  department: string | null;
  designation: string | null;
  workingDays: number;
  payableDays: number;
  lossOfPayDays: number;
  basicSalary: number;
  hra: number;
  allowances: number;
  grossSalary: number;
  pfDeduction: number;
  esiDeduction: number;
  otherDeductions: number;
  totalDeductions: number;
  netSalary: number;
  unmarkedDays: number;
};

/*
 * This function is used to define the computeLines type.
*/
const computeLines = async (month: string, branchId: number | null) => {
  const { daysInMonth, start, end } = monthBounds(month);
  const params: Array<string | number> = [];
  const filters = employeeFilters(branchId ? { branchId } : {}, params, { activeOnly: false });
  filters.push('(o.joiningDate IS NULL OR o.joiningDate <= ?)');
  params.push(end);
  filters.push(`COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) IN ('Active', 'On Notice')`);
  const baseWhere = filters.join(' AND ');

  const [employees] = await pool.query<RowDataPacket[]>(
    `SELECT u.UserId AS userID, u.employeeCode, u.FullName AS fullName, o.department, o.designation,
       DATE_FORMAT(o.joiningDate, '%Y-%m-%d') AS joiningDate,
       COALESCE(o.basicSalary, 0) AS basicSalary, COALESCE(o.hra, 0) AS hra, COALESCE(o.allowances, 0) AS allowances,
       COALESCE(o.pfDeduction, 0) AS pfDeduction, COALESCE(o.esiDeduction, 0) AS esiDeduction,
       COALESCE(o.otherDeductions, 0) AS otherDeductions
     ${EMPLOYEE_FROM}
     WHERE ${baseWhere}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT 2000`,
    params
  );

  const ids = employees.map((row) => Number(row.userID));
  const attendance = ids.length
    ? (
        await pool.query<RowDataPacket[]>(
          `SELECT userID, status, COUNT(*) AS total FROM tblEmployeeAttendance
           WHERE attendanceDate BETWEEN ? AND ? AND userID IN (?) GROUP BY userID, status`,
          [start, end, ids]
        )
      )[0]
    : [];
  const unpaidLeaves = ids.length
    ? (
        await pool.query<RowDataPacket[]>(
          `SELECT a.userID, a.halfDay, DATE_FORMAT(a.fromDate, '%Y-%m-%d') AS fromDate, DATE_FORMAT(a.toDate, '%Y-%m-%d') AS toDate
           FROM tblLeaveApplication a JOIN tblLeaveType t ON t.leaveTypeID = a.leaveTypeID
           WHERE a.isPublish = 1 AND a.status = 'Approved' AND t.isPaid = 0 AND a.userID IN (?)
             AND a.fromDate <= ? AND a.toDate >= ?`,
          [ids, end, start]
        )
      )[0]
    : [];

  const byUser = new Map<number, Record<string, number>>();
  for (const row of attendance) {
    const entry = byUser.get(Number(row.userID)) ?? {};
    entry[String(row.status)] = Number(row.total);
    byUser.set(Number(row.userID), entry);
  }
  const unpaidByUser = new Map<number, number>();
  for (const leave of unpaidLeaves) {
    const from = leave.fromDate > start ? leave.fromDate : start;
    const to = leave.toDate < end ? leave.toDate : end;
    if (from > to) continue;
    const days = leave.halfDay ? 0.5 : daysBetween(from, to);
    unpaidByUser.set(Number(leave.userID), (unpaidByUser.get(Number(leave.userID)) ?? 0) + days);
  }

  const today = localToday();
  const lastCountedDay = today < start ? 0 : today > end ? daysInMonth : Number(today.slice(8, 10));
  const lines: ComputedLine[] = [];
  let withoutStructure = 0;
  for (const employee of employees) {
    const basicSalary = Number(employee.basicSalary);
    const hra = Number(employee.hra);
    const allowances = Number(employee.allowances);
    if (basicSalary + hra + allowances <= 0) {
      withoutStructure += 1;
      continue;
    }
    const counts = byUser.get(Number(employee.userID)) ?? {};
    const absent = counts.Absent ?? 0;
    const halfDay = (counts['Half Day'] ?? 0) * 0.5;
    const unpaidLeave = unpaidByUser.get(Number(employee.userID)) ?? 0;
    const beforeJoining =
      employee.joiningDate && employee.joiningDate > start ? daysBetween(start, addDays(employee.joiningDate, -1)) : 0;
    const marked = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const lossOfPay = Math.min(daysInMonth, absent + halfDay + unpaidLeave + beforeJoining);
    const payableDays = round1(daysInMonth - lossOfPay);
    const ratio = payableDays / daysInMonth;
    const earned = (value: number) => round2(value * ratio);
    const earnedBasic = earned(basicSalary);
    const earnedHra = earned(hra);
    const earnedAllowances = earned(allowances);
    const grossSalary = round2(earnedBasic + earnedHra + earnedAllowances);
    const pf = payableDays > 0 ? Number(employee.pfDeduction) : 0;
    const esi = payableDays > 0 ? Number(employee.esiDeduction) : 0;
    const other = payableDays > 0 ? Number(employee.otherDeductions) : 0;
    const totalDeductions = round2(pf + esi + other);
    lines.push({
      userID: Number(employee.userID),
      employeeCode: employee.employeeCode ?? null,
      fullName: employee.fullName ?? null,
      department: employee.department ?? null,
      designation: employee.designation ?? null,
      workingDays: daysInMonth,
      payableDays,
      lossOfPayDays: round1(lossOfPay),
      basicSalary: earnedBasic,
      hra: earnedHra,
      allowances: earnedAllowances,
      grossSalary,
      pfDeduction: pf,
      esiDeduction: esi,
      otherDeductions: other,
      totalDeductions,
      netSalary: round2(Math.max(0, grossSalary - totalDeductions)),
      unmarkedDays: Math.max(0, lastCountedDay - marked),
    });
  }
  return { daysInMonth, lines, withoutStructure };
};

/*
 * This function is used to define the totalsOf type.
*/
const totalsOf = (lines: ComputedLine[]) => ({
  employees: lines.length,
  totalGross: round2(lines.reduce((sum, line) => sum + line.grossSalary, 0)),
  totalDeductions: round2(lines.reduce((sum, line) => sum + line.totalDeductions, 0)),
  totalNet: round2(lines.reduce((sum, line) => sum + line.netSalary, 0)),
});

/*
 * This function is used to define the findRun type.
*/
const findRun = async (month: string, branchId: number | null) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT processingID FROM tblSalaryProcessing WHERE payMonth = ? AND branchKey = ? AND isPublish = 1`,
    [month, branchId ?? 0]
  );
  return rows.length ? Number(rows[0].processingID) : null;
};

router.get('/preview', async (request, response) => {
  const month = monthOrCurrent(request.query.month);
  const branchId = intOrNull(request.query.branchId);
  const { daysInMonth, lines, withoutStructure } = await computeLines(month, branchId);
  sendSuccess(response, {
    month,
    branchId,
    daysInMonth,
    processingID: await findRun(month, branchId),
    withoutStructure,
    totals: totalsOf(lines),
    data: lines,
  });
});

router.post('/process', async (request, response) => {
  const month = monthOrCurrent(request.body?.month);
  if (month > localToday().slice(0, 7)) throw AppError.validation('Salary cannot be processed for a future month.');
  const branchId = intOrNull(request.body?.branchId);
  if (await findRun(month, branchId)) {
    throw AppError.exists('Salary is already processed for this month and branch. Delete that run to process again.');
  }
  const { lines } = await computeLines(month, branchId);
  if (!lines.length) {
    throw AppError.validation('No employees with a salary structure were found. Set up salary structures first.');
  }
  const totals = totalsOf(lines);
  const actorId = request.user?.userId ?? null;

  const conn = await pool.getConnection();
  let processingID = 0;
  try {
    await conn.beginTransaction();
    const [result] = await conn.query<ResultSetHeader>(
      `INSERT INTO tblSalaryProcessing
         (payMonth, branchKey, branchID, employees, totalGross, totalDeductions, totalNet, remarks, processedBy, createdBy)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [month, branchId ?? 0, branchId, totals.employees, totals.totalGross, totals.totalDeductions, totals.totalNet,
        str(request.body?.remarks).slice(0, 255) || null, actorId, actorId]
    );
    processingID = result.insertId;
    for (const line of lines) {
      await conn.query(
        `INSERT INTO tblSalaryProcessingLine
           (processingID, userID, workingDays, payableDays, basicSalary, hra, allowances, grossSalary,
            pfDeduction, esiDeduction, otherDeductions, totalDeductions, netSalary, createdBy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [processingID, line.userID, line.workingDays, line.payableDays, line.basicSalary, line.hra, line.allowances,
          line.grossSalary, line.pfDeduction, line.esiDeduction, line.otherDeductions, line.totalDeductions, line.netSalary, actorId]
      );
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  sendSuccess(response, { processingID, month, ...totals }, `Salary processed for ${totals.employees} employee(s).`, 201);
});

router.get('/processing', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  const filters = ['p.isPublish = 1'];
  const params: Array<string | number> = [];
  const month = str(query.month);
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    filters.push('p.payMonth = ?');
    params.push(month);
  }
  const branchId = intOrNull(query.branchId);
  if (branchId) {
    filters.push('p.branchKey = ?');
    params.push(branchId);
  }
  const where = filters.join(' AND ');
  const [[count]] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblSalaryProcessing p WHERE ${where}`,
    params
  );
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT p.processingID, p.payMonth, p.branchID, COALESCE(b.branchName, 'All branches') AS branchName,
       p.employees, p.totalGross, p.totalDeductions, p.totalNet, p.remarks,
       DATE_FORMAT(p.createdAt, '%Y-%m-%d %H:%i') AS processedOn, u.FullName AS processedByName,
       (SELECT COUNT(*) FROM tblSalaryProcessingLine l WHERE l.processingID = p.processingID AND l.paymentStatus = 'Paid') AS paidCount,
       (SELECT COALESCE(SUM(l.netSalary), 0) FROM tblSalaryProcessingLine l WHERE l.processingID = p.processingID AND l.paymentStatus = 'Paid') AS paidAmount
     FROM tblSalaryProcessing p
     LEFT JOIN tblBranch b ON b.branchID = p.branchID
     LEFT JOIN tblUser u ON u.UserId = p.processedBy
     WHERE ${where}
     ORDER BY p.payMonth DESC, p.processingID DESC LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );
  sendSuccess(response, {
    page,
    pageSize,
    total: Number(count.total),
    data: rows.map((row) => ({
      processingID: Number(row.processingID),
      payMonth: String(row.payMonth),
      branchID: row.branchID === null ? null : Number(row.branchID),
      branchName: String(row.branchName),
      employees: Number(row.employees),
      totalGross: Number(row.totalGross),
      totalDeductions: Number(row.totalDeductions),
      totalNet: Number(row.totalNet),
      remarks: row.remarks ?? null,
      processedOn: row.processedOn ?? null,
      processedByName: row.processedByName ?? null,
      paidCount: Number(row.paidCount),
      paidAmount: Number(row.paidAmount),
    })),
  });
});

const LINE_COLUMNS = `l.lineID, l.processingID, l.userID, l.workingDays, l.payableDays, l.basicSalary, l.hra, l.allowances,
  l.grossSalary, l.pfDeduction, l.esiDeduction, l.otherDeductions, l.totalDeductions, l.netSalary, l.paymentStatus,
  DATE_FORMAT(l.paidOn, '%Y-%m-%d') AS paidOn, l.paymentMode, l.paymentReference,
  p.payMonth, COALESCE(pb.branchName, 'All branches') AS processingBranch,
  u.employeeCode, u.FullName AS fullName, b.branchName, o.department, o.designation`;

const LINE_FROM = `FROM tblSalaryProcessingLine l
  JOIN tblSalaryProcessing p ON p.processingID = l.processingID AND p.isPublish = 1
  LEFT JOIN tblBranch pb ON pb.branchID = p.branchID
  JOIN tblUser u ON u.UserId = l.userID
  LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
  LEFT JOIN tblBranch b ON b.branchID = u.branchID`;

/*
 * This function is used to define the lineRow type.
*/
const lineRow = (row: RowDataPacket) => ({
  lineID: Number(row.lineID),
  processingID: Number(row.processingID),
  userID: Number(row.userID),
  payMonth: String(row.payMonth),
  employeeCode: row.employeeCode ?? null,
  fullName: row.fullName ?? null,
  branchName: row.branchName ?? null,
  department: row.department ?? null,
  designation: row.designation ?? null,
  workingDays: Number(row.workingDays),
  payableDays: Number(row.payableDays),
  basicSalary: Number(row.basicSalary),
  hra: Number(row.hra),
  allowances: Number(row.allowances),
  grossSalary: Number(row.grossSalary),
  pfDeduction: Number(row.pfDeduction),
  esiDeduction: Number(row.esiDeduction),
  otherDeductions: Number(row.otherDeductions),
  totalDeductions: Number(row.totalDeductions),
  netSalary: Number(row.netSalary),
  paymentStatus: String(row.paymentStatus) as 'Paid' | 'Unpaid',
  paidOn: row.paidOn ?? null,
  paymentMode: row.paymentMode ?? null,
  paymentReference: row.paymentReference ?? null,
});

router.get('/processing/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid salary run.');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE l.processingID = ? AND l.isPublish = 1
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName`,
    [id]
  );
  sendSuccess(response, { data: rows.map(lineRow) });
});

router.delete('/processing/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid salary run.');
  const [[paid]] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblSalaryProcessingLine WHERE processingID = ? AND paymentStatus = 'Paid'`,
    [id]
  );
  if (Number(paid.total) > 0) {
    throw AppError.validation('Some salaries in this run are already paid. Reverse those payments before deleting.');
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(`DELETE FROM tblSalaryProcessingLine WHERE processingID = ?`, [id]);
    const [result] = await conn.query<ResultSetHeader>(`DELETE FROM tblSalaryProcessing WHERE processingID = ?`, [id]);
    if (!result.affectedRows) throw AppError.notFound('Salary run not found.');
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  sendSuccess(response, { processingID: id }, 'Salary run deleted');
});

/* ───────────────────────────── Salary payment ───────────────────────────── */

router.get('/payments', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  const params: Array<string | number> = [];
  const filters = ['l.isPublish = 1'];
  const month = str(query.month);
  if (/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    filters.push('p.payMonth = ?');
    params.push(month);
  }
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
  const mode = str(query.paymentMode);
  if (mode) {
    filters.push('l.paymentMode = ?');
    params.push(mode);
  }
  const search = str(query.search);
  if (search) {
    filters.push('(u.FullName LIKE ? OR u.employeeCode LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  const baseWhere = filters.join(' AND ');

  const [sumRows] = await pool.query<RowDataPacket[]>(
    `SELECT l.paymentStatus, COUNT(*) AS total, COALESCE(SUM(l.netSalary), 0) AS amount ${LINE_FROM} WHERE ${baseWhere} GROUP BY l.paymentStatus`,
    params
  );
  const summary = { paidCount: 0, paidAmount: 0, unpaidCount: 0, unpaidAmount: 0 };
  for (const row of sumRows) {
    if (row.paymentStatus === 'Paid') {
      summary.paidCount = Number(row.total);
      summary.paidAmount = Number(row.amount);
    } else {
      summary.unpaidCount = Number(row.total);
      summary.unpaidAmount = Number(row.amount);
    }
  }

  const paymentStatus = str(query.paymentStatus);
  const listParams = [...params];
  let where = baseWhere;
  if (paymentStatus === 'Paid' || paymentStatus === 'Unpaid') {
    where += ' AND l.paymentStatus = ?';
    listParams.push(paymentStatus);
  }
  const total =
    paymentStatus === 'Paid' ? summary.paidCount : paymentStatus === 'Unpaid' ? summary.unpaidCount : summary.paidCount + summary.unpaidCount;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${LINE_COLUMNS} ${LINE_FROM} WHERE ${where}
     ORDER BY p.payMonth DESC, u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT ? OFFSET ?`,
    [...listParams, pageSize, offset]
  );
  sendSuccess(response, { page, pageSize, total, summary, data: rows.map(lineRow) });
});

router.post('/payments/pay', async (request, response) => {
  const ids = Array.isArray(request.body?.lineIDs)
    ? [...new Set((request.body.lineIDs as unknown[]).map(intOrNull).filter((id): id is number => id !== null))]
    : [];
  if (!ids.length) throw AppError.validation('Select at least one salary to pay.');
  const paidOn = requireDate(request.body?.paidOn, 'Payment date');
  if (paidOn > localToday()) throw AppError.validation('Payment date cannot be in the future.');
  const mode = str(request.body?.paymentMode);
  if (!PAYMENT_MODES.includes(mode as (typeof PAYMENT_MODES)[number])) {
    throw AppError.validation('Choose a payment mode.');
  }
  const reference = str(request.body?.paymentReference).slice(0, 100);
  if (mode !== 'Cash' && !reference) throw AppError.validation('Enter the transaction / cheque reference.');
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblSalaryProcessingLine SET paymentStatus = 'Paid', paidOn = ?, paymentMode = ?, paymentReference = ?,
       paidBy = ?, updatedBy = ?
     WHERE lineID IN (?) AND paymentStatus = 'Unpaid' AND isPublish = 1`,
    [paidOn, mode, reference || null, request.user?.userId ?? null, request.user?.userId ?? null, ids]
  );
  if (!result.affectedRows) throw AppError.validation('The selected salaries are already paid.');
  sendSuccess(response, { paid: result.affectedRows }, `${result.affectedRows} salary payment(s) recorded.`);
});

router.post('/payments/revert', async (request, response) => {
  const ids = Array.isArray(request.body?.lineIDs)
    ? [...new Set((request.body.lineIDs as unknown[]).map(intOrNull).filter((id): id is number => id !== null))]
    : [];
  if (!ids.length) throw AppError.validation('Select at least one payment to reverse.');
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblSalaryProcessingLine SET paymentStatus = 'Unpaid', paidOn = NULL, paymentMode = NULL,
       paymentReference = NULL, paidBy = NULL, updatedBy = ?
     WHERE lineID IN (?) AND paymentStatus = 'Paid' AND isPublish = 1`,
    [request.user?.userId ?? null, ids]
  );
  if (!result.affectedRows) throw AppError.validation('Nothing to reverse.');
  sendSuccess(response, { reversed: result.affectedRows }, `${result.affectedRows} payment(s) reversed.`);
});

/* ───────────────────────────────── Payslip ───────────────────────────────── */

router.get('/payslip/employees', async (request, response) => {
  const month = monthOrCurrent(request.query.month);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT l.userID, u.employeeCode, u.FullName AS fullName, o.department
     ${LINE_FROM} WHERE p.payMonth = ? AND l.isPublish = 1
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName`,
    [month]
  );
  sendSuccess(response, {
    month,
    data: rows.map((row) => ({
      userID: Number(row.userID),
      employeeCode: row.employeeCode ?? null,
      fullName: row.fullName ?? null,
      department: row.department ?? null,
    })),
  });
});

router.get('/payslip', async (request, response) => {
  const month = monthOrCurrent(request.query.month);
  const userID = intOrNull(request.query.userId);
  if (!userID) throw AppError.validation('Choose an employee.');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${LINE_COLUMNS}, DATE_FORMAT(o.joiningDate, '%Y-%m-%d') AS joiningDate, o.salaryPaymentMode
     ${LINE_FROM} WHERE p.payMonth = ? AND l.userID = ? AND l.isPublish = 1`,
    [month, userID]
  );
  if (!rows.length) throw AppError.notFound('Salary has not been processed for this employee and month.');
  sendSuccess(response, {
    ...lineRow(rows[0]),
    joiningDate: rows[0].joiningDate ?? null,
    processingBranch: String(rows[0].processingBranch),
  });
});

export default router;
