/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file is used to create the leave routes for the HR modules.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode, stampUniqueCode } from '../../shared/uniqueCode';
import {
  addDays,
  daysBetween,
  employeeFilters,
  EMPLOYEE_FROM,
  intOrNull,
  localToday,
  pageParams,
  requireDate,
  round1,
  str,
} from './hrCommon';

/* Create the leave routes */
const router = Router();

/* Use the require authentication middleware */
router.use(requireAuthentication);

/* Leave statuses */
export const LEAVE_STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancelled'] as const;

/* Leave status type */
type LeaveStatus = (typeof LEAVE_STATUSES)[number];

/* Get the year of the value */
const yearOf = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : Number(localToday().slice(0, 4));
};

/* Create the type row */
const typeRow = (row: RowDataPacket) => ({
  leaveTypeID: Number(row.leaveTypeID),
  leaveCode: String(row.leaveCode),
  leaveName: String(row.leaveName),
  annualQuota: Number(row.annualQuota),
  isPaid: Boolean(row.isPaid),
  carryForward: Boolean(row.carryForward),
  description: row.description ?? null,
  isActive: Boolean(row.isActive),
  usedCount: Number(row.usedCount ?? 0),
  createdAt: row.createdAt ? String(row.createdAt) : null,
});

/* Days of a leave that fall inside [start, end]; half-day leaves count 0.5. */
const overlapDays = (fromDate: string, toDate: string, halfDay: boolean, start: string, end: string) => {
  const from = fromDate > start ? fromDate : start;
  const to = toDate < end ? toDate : end;
  if (from > to) return 0;
  return halfDay ? 0.5 : daysBetween(from, to);
};

/* Quota / taken / pending / balance for one employee, leave type and year. */
const balanceFor = async (userID: number, leaveTypeID: number, year: number, excludeID = 0) => {
  const [[type]] = await pool.query<RowDataPacket[]>(
    `SELECT annualQuota FROM tblLeaveType WHERE leaveTypeID = ?`,
    [leaveTypeID]
  );
  const quota = Number(type?.annualQuota ?? 0);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT status, DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate, DATE_FORMAT(toDate, '%Y-%m-%d') AS toDate, halfDay
     FROM tblLeaveApplication
     WHERE userID = ? AND leaveTypeID = ? AND isPublish = 1 AND status IN ('Approved', 'Pending')
       AND leaveApplicationID <> ? AND fromDate <= ? AND toDate >= ?`,
    [userID, leaveTypeID, excludeID, `${year}-12-31`, `${year}-01-01`]
  );
  let taken = 0;
  let pending = 0;
  for (const row of rows) {
    const days = overlapDays(row.fromDate, row.toDate, Boolean(row.halfDay), `${year}-01-01`, `${year}-12-31`);
    if (row.status === 'Approved') taken += days;
    else pending += days;
  }
  return {
    quota,
    taken: round1(taken),
    pending: round1(pending),
    balance: quota > 0 ? round1(quota - taken - pending) : null,
  };
};

/* Get the lookups for the leave routes */
router.get('/lookups', async (_request, response) => {
  const [types] = await pool.query<RowDataPacket[]>(
    `SELECT leaveTypeID, leaveCode, leaveName, annualQuota, isPaid, carryForward, description, isActive
     FROM tblLeaveType WHERE isPublish = 1 AND isActive = 1 ORDER BY leaveName`
  );
  const [employees] = await pool.query<RowDataPacket[]>(
    `SELECT u.UserId AS userID, u.employeeCode, u.FullName AS fullName, o.department, b.branchName
     ${EMPLOYEE_FROM}
     WHERE ${employeeFilters({}, [], { activeOnly: true }).join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT 2000`
  );
  const [departments] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT o.department FROM tblUserOfficialDetails o
     JOIN tblUser u ON u.UserId = o.userID AND u.isPublish = 1
     WHERE o.department IS NOT NULL AND o.department <> '' ORDER BY o.department`
  );
  sendSuccess(response, {
    statuses: LEAVE_STATUSES,
    leaveTypes: types.map(typeRow),
    employees: employees.map((row) => ({
      userID: Number(row.userID),
      employeeCode: row.employeeCode ?? null,
      fullName: row.fullName ?? null,
      department: row.department ?? null,
      branchName: row.branchName ?? null,
    })),
    departments: departments.map((row) => String(row.department)),
  });
});

/* ───────────────────────────── Leave types ───────────────────────────── */

/* Read the type payload */
const readTypePayload = (body: Record<string, unknown>) => {
  const leaveCode = str(body.leaveCode).toUpperCase();
  const leaveName = str(body.leaveName);
  if (!leaveCode) throw AppError.validation('Leave code is required.');
  if (!/^[A-Z0-9_-]{1,20}$/.test(leaveCode)) {
    throw AppError.validation('Leave code can contain letters, numbers, "-" and "_" (max 20).');
  }
  if (!leaveName) throw AppError.validation('Leave name is required.');
  const annualQuota = Number(body.annualQuota ?? 0);
  if (!Number.isFinite(annualQuota) || annualQuota < 0 || annualQuota > 366) {
    throw AppError.validation('Annual quota must be between 0 and 366 days.');
  }
  return {
    leaveCode,
    leaveName: leaveName.slice(0, 100),
    annualQuota: round1(annualQuota),
    isPaid: body.isPaid === false || body.isPaid === 0 || body.isPaid === '0' ? 0 : 1,
    carryForward: body.carryForward === true || body.carryForward === 1 || body.carryForward === '1' ? 1 : 0,
    description: str(body.description).slice(0, 255) || null,
  };
};

const TYPE_SELECT = `SELECT t.*, (SELECT COUNT(*) FROM tblLeaveApplication a
    WHERE a.leaveTypeID = t.leaveTypeID AND a.isPublish = 1) AS usedCount FROM tblLeaveType t`;

/* Get the types for the leave routes */
router.get('/types', async (request, response) => {
  const { page, pageSize, offset } = pageParams(request.query);
  const search = str(request.query.search);
  const status = str(request.query.status);
  const filters = ['t.isPublish = 1'];
  const params: Array<string | number> = [];
  if (search) {
    filters.push('(t.leaveCode LIKE ? OR t.leaveName LIKE ?)');
    params.push(`%${search}%`, `%${search}%`);
  }
  if (status === 'Active') filters.push('t.isActive = 1');
  if (status === 'Inactive') filters.push('t.isActive = 0');
  const where = filters.join(' AND ');
  const [[count]] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblLeaveType t WHERE ${where}`,
    params
  );
  const [rows] = await pool.query<RowDataPacket[]>(
    `${TYPE_SELECT} WHERE ${where} ORDER BY t.leaveName LIMIT ? OFFSET ?`,
    [...params, pageSize, offset]
  );
  sendSuccess(response, { page, pageSize, total: Number(count.total), data: rows.map(typeRow) });
});

/* Get the type by id for the leave routes */
router.get('/types/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave type.');
  const [rows] = await pool.query<RowDataPacket[]>(`${TYPE_SELECT} WHERE t.leaveTypeID = ? AND t.isPublish = 1`, [id]);
  if (!rows.length) throw AppError.notFound('Leave type not found.');
  sendSuccess(response, typeRow(rows[0]));
});

/* Create the type for the leave routes */
router.post('/types', async (request, response) => {
  const body = (request.body ?? {}) as Record<string, unknown>;
  if (!str(body.leaveCode)) body.leaveCode = await allocateUniqueCode('leaveType');
  const data = readTypePayload(body);
  const [dup] = await pool.query<RowDataPacket[]>(`SELECT leaveTypeID FROM tblLeaveType WHERE leaveCode = ?`, [
    data.leaveCode,
  ]);
  if (dup.length) throw AppError.exists(`Leave code "${data.leaveCode}" already exists.`);
  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO tblLeaveType (leaveCode, leaveName, annualQuota, isPaid, carryForward, description, createdBy)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [data.leaveCode, data.leaveName, data.annualQuota, data.isPaid, data.carryForward, data.description, request.user?.userId ?? null]
  );
  sendSuccess(response, { leaveTypeID: result.insertId }, 'Leave type created', 201);
});

/* Update the type by id for the leave routes */
router.put('/types/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave type.');
  const data = readTypePayload(request.body ?? {});
  const [dup] = await pool.query<RowDataPacket[]>(
    `SELECT leaveTypeID FROM tblLeaveType WHERE leaveCode = ? AND leaveTypeID <> ?`,
    [data.leaveCode, id]
  );
  if (dup.length) throw AppError.exists(`Leave code "${data.leaveCode}" already exists.`);
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblLeaveType SET leaveCode = ?, leaveName = ?, annualQuota = ?, isPaid = ?, carryForward = ?,
       description = ?, updatedBy = ? WHERE leaveTypeID = ? AND isPublish = 1`,
    [data.leaveCode, data.leaveName, data.annualQuota, data.isPaid, data.carryForward, data.description, request.user?.userId ?? null, id]
  );
  if (!result.affectedRows) throw AppError.notFound('Leave type not found.');
  sendSuccess(response, { leaveTypeID: id }, 'Leave type updated');
});

/* Update the status of the type by id for the leave routes */
router.patch('/types/:id/status', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave type.');
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblLeaveType SET isActive = IF(isActive = 1, 0, 1), updatedBy = ? WHERE leaveTypeID = ? AND isPublish = 1`,
    [request.user?.userId ?? null, id]
  );
  if (!result.affectedRows) throw AppError.notFound('Leave type not found.');
  sendSuccess(response, { leaveTypeID: id }, 'Leave type status updated');
});

/* Delete the type by id for the leave routes */
router.delete('/types/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave type.');
  const [[used]] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblLeaveApplication WHERE leaveTypeID = ? AND isPublish = 1`,
    [id]
  );
  if (Number(used.total) > 0) {
    throw AppError.validation('This leave type is used by leave applications. Deactivate it instead of deleting.');
  }
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblLeaveType SET isPublish = 0, updatedBy = ? WHERE leaveTypeID = ? AND isPublish = 1`,
    [request.user?.userId ?? null, id]
  );
  if (!result.affectedRows) throw AppError.notFound('Leave type not found.');
  sendSuccess(response, { leaveTypeID: id }, 'Leave type deleted');
});

/* ──────────────────────────── Applications ──────────────────────────── */

const APPLICATION_FROM = `FROM tblLeaveApplication a
     JOIN tblUser u ON u.UserId = a.userID
     JOIN tblLeaveType t ON t.leaveTypeID = a.leaveTypeID
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     LEFT JOIN tblUser d ON d.UserId = a.decidedBy`;

const APPLICATION_COLUMNS = `
  a.leaveApplicationID, a.userID, a.leaveTypeID, DATE_FORMAT(a.fromDate, '%Y-%m-%d') AS fromDate,
  DATE_FORMAT(a.toDate, '%Y-%m-%d') AS toDate, a.halfDay, a.days, a.reason, a.status,
  DATE_FORMAT(a.decidedAt, '%Y-%m-%d %H:%i') AS decidedAt, a.decisionRemarks,
  DATE_FORMAT(a.createdAt, '%Y-%m-%d %H:%i') AS appliedOn,
  u.employeeCode, u.FullName AS fullName, b.branchName, o.department, o.designation,
  t.leaveCode, t.leaveName, t.isPaid, d.FullName AS decidedByName`;

/* Create the application row */
const applicationRow = (row: RowDataPacket) => ({
  leaveApplicationID: Number(row.leaveApplicationID),
  userID: Number(row.userID),
  leaveTypeID: Number(row.leaveTypeID),
  fromDate: String(row.fromDate),
  toDate: String(row.toDate),
  halfDay: Boolean(row.halfDay),
  days: Number(row.days),
  reason: row.reason ?? null,
  status: String(row.status) as LeaveStatus,
  decidedAt: row.decidedAt ?? null,
  decisionRemarks: row.decisionRemarks ?? null,
  decidedByName: row.decidedByName ?? null,
  appliedOn: row.appliedOn ?? null,
  employeeCode: row.employeeCode ?? null,
  fullName: row.fullName ?? null,
  branchName: row.branchName ?? null,
  department: row.department ?? null,
  designation: row.designation ?? null,
  leaveCode: String(row.leaveCode),
  leaveName: String(row.leaveName),
  isPaid: Boolean(row.isPaid),
});

/* Get the applications for the leave routes */
router.get('/applications', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const { page, pageSize, offset } = pageParams(query);
  const params: Array<string | number> = [];
  const filters = employeeFilters(query, params);
  filters.push('a.isPublish = 1');
  const leaveTypeID = intOrNull(query.leaveTypeId);
  if (leaveTypeID) {
    filters.push('a.leaveTypeID = ?');
    params.push(leaveTypeID);
  }
  const userID = intOrNull(query.userId);
  if (userID) {
    filters.push('a.userID = ?');
    params.push(userID);
  }
  const from = str(query.from) ? requireDate(query.from, 'From date') : '';
  const to = str(query.to) ? requireDate(query.to, 'To date') : '';
  if (from && to && from > to) throw AppError.validation('"From" date cannot be after "To" date.');
  if (from) {
    filters.push('a.toDate >= ?');
    params.push(from);
  }
  if (to) {
    filters.push('a.fromDate <= ?');
    params.push(to);
  }
  const where = filters.join(' AND ');

  const [countRows] = await pool.query<RowDataPacket[]>(
    `SELECT a.status, COUNT(*) AS total ${APPLICATION_FROM} WHERE ${where} GROUP BY a.status`,
    params
  );
  const counts = Object.fromEntries(LEAVE_STATUSES.map((item) => [item, 0])) as Record<string, number>;
  for (const row of countRows) counts[String(row.status)] = Number(row.total);
  const allTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);

  const status = str(query.status);
  const listParams = [...params];
  let listWhere = where;
  if (LEAVE_STATUSES.includes(status as LeaveStatus)) {
    listWhere += ' AND a.status = ?';
    listParams.push(status);
  }
  const total = LEAVE_STATUSES.includes(status as LeaveStatus) ? counts[status] ?? 0 : allTotal;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_FROM}
     WHERE ${listWhere}
     ORDER BY a.status = 'Pending' DESC, a.fromDate DESC, a.leaveApplicationID DESC
     LIMIT ? OFFSET ?`,
    [...listParams, pageSize, offset]
  );
  sendSuccess(response, { page, pageSize, total, allTotal, counts, data: rows.map(applicationRow) });
});

/* Get the application by id for the leave routes */
router.get('/applications/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave application.');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT ${APPLICATION_COLUMNS} ${APPLICATION_FROM} WHERE a.leaveApplicationID = ? AND a.isPublish = 1`,
    [id]
  );
  if (!rows.length) throw AppError.notFound('Leave application not found.');
  sendSuccess(response, applicationRow(rows[0]));
});

/* Get the balance for the leave routes */
router.get('/balance', async (request, response) => {
  const userID = intOrNull(request.query.userId);
  const leaveTypeID = intOrNull(request.query.leaveTypeId);
  if (!userID || !leaveTypeID) throw AppError.validation('Choose an employee and a leave type.');
  sendSuccess(response, {
    year: yearOf(request.query.year),
    ...(await balanceFor(userID, leaveTypeID, yearOf(request.query.year), intOrNull(request.query.excludeId) ?? 0)),
  });
});

/* Read the application payload */
const readApplicationPayload = async (body: Record<string, unknown>, excludeID = 0) => {
  const userID = intOrNull(body.userID);
  const leaveTypeID = intOrNull(body.leaveTypeID);
  if (!userID) throw AppError.validation('Choose an employee.');
  if (!leaveTypeID) throw AppError.validation('Choose a leave type.');
  const fromDate = requireDate(body.fromDate, 'From date');
  const toDate = requireDate(body.toDate, 'To date');
  if (fromDate > toDate) throw AppError.validation('"To" date cannot be before "From" date.');
  const halfDay = body.halfDay === true || body.halfDay === 1 || body.halfDay === '1';
  if (halfDay && fromDate !== toDate) throw AppError.validation('A half-day leave must be for a single date.');
  if (fromDate.slice(0, 4) !== toDate.slice(0, 4)) {
    throw AppError.validation('A leave application cannot span two calendar years. Please split it.');
  }
  const days = halfDay ? 0.5 : daysBetween(fromDate, toDate);
  if (days > 120) throw AppError.validation('A single leave application cannot exceed 120 days.');
  const reason = str(body.reason).slice(0, 500);
  if (!reason) throw AppError.validation('Reason is required.');

  const [[employee]] = await pool.query<RowDataPacket[]>(
    `SELECT UserId FROM tblUser WHERE UserId = ? AND isPublish = 1`,
    [userID]
  );
  if (!employee) throw AppError.validation('Employee not found.');
  const [[type]] = await pool.query<RowDataPacket[]>(
    `SELECT leaveName, isActive FROM tblLeaveType WHERE leaveTypeID = ? AND isPublish = 1`,
    [leaveTypeID]
  );
  if (!type) throw AppError.validation('Leave type not found.');
  if (!type.isActive) throw AppError.validation(`Leave type "${type.leaveName}" is inactive.`);

  const [overlap] = await pool.query<RowDataPacket[]>(
    `SELECT leaveApplicationID FROM tblLeaveApplication
     WHERE userID = ? AND isPublish = 1 AND status IN ('Pending', 'Approved')
       AND leaveApplicationID <> ? AND fromDate <= ? AND toDate >= ? LIMIT 1`,
    [userID, excludeID, toDate, fromDate]
  );
  if (overlap.length) {
    throw AppError.validation('This employee already has a pending or approved leave overlapping these dates.');
  }

  const year = Number(fromDate.slice(0, 4));
  const balance = await balanceFor(userID, leaveTypeID, year, excludeID);
  if (balance.quota > 0 && balance.balance !== null && days > balance.balance) {
    throw AppError.validation(
      `Insufficient leave balance. Available ${balance.balance} day(s), requested ${days} day(s).`
    );
  }
  return { userID, leaveTypeID, fromDate, toDate, halfDay: halfDay ? 1 : 0, days, reason };
};

/* Create the application for the leave routes */
router.post('/applications', async (request, response) => {
  const data = await readApplicationPayload(request.body ?? {});
  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO tblLeaveApplication (userID, leaveTypeID, fromDate, toDate, halfDay, days, reason, createdBy)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [data.userID, data.leaveTypeID, data.fromDate, data.toDate, data.halfDay, data.days, data.reason, request.user?.userId ?? null]
  );
  await stampUniqueCode('leaveApplication', Number(result.insertId));
  sendSuccess(response, { leaveApplicationID: result.insertId }, 'Leave application submitted', 201);
});

/* Update the application by id for the leave routes */
router.put('/applications/:id', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave application.');
  const [[current]] = await pool.query<RowDataPacket[]>(
    `SELECT status FROM tblLeaveApplication WHERE leaveApplicationID = ? AND isPublish = 1`,
    [id]
  );
  if (!current) throw AppError.notFound('Leave application not found.');
  if (current.status !== 'Pending') throw AppError.validation('Only pending applications can be edited.');
  const data = await readApplicationPayload(request.body ?? {}, id);
  await pool.query(
    `UPDATE tblLeaveApplication SET userID = ?, leaveTypeID = ?, fromDate = ?, toDate = ?, halfDay = ?,
       days = ?, reason = ?, updatedBy = ? WHERE leaveApplicationID = ?`,
    [data.userID, data.leaveTypeID, data.fromDate, data.toDate, data.halfDay, data.days, data.reason, request.user?.userId ?? null, id]
  );
  sendSuccess(response, { leaveApplicationID: id }, 'Leave application updated');
});

/* Cancel the application by id for the leave routes */
router.patch('/applications/:id/cancel', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave application.');
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblLeaveApplication SET status = 'Cancelled', updatedBy = ?
     WHERE leaveApplicationID = ? AND isPublish = 1 AND status = 'Pending'`,
    [request.user?.userId ?? null, id]
  );
  if (!result.affectedRows) throw AppError.validation('Only pending applications can be cancelled.');
  sendSuccess(response, { leaveApplicationID: id }, 'Leave application cancelled');
});

/* Decide the application by id for the leave routes */
router.patch('/applications/:id/decision', async (request, response) => {
  const id = intOrNull(request.params.id);
  if (!id) throw AppError.invalid('Invalid leave application.');
  const decision = str(request.body?.decision);
  if (decision !== 'Approved' && decision !== 'Rejected') {
    throw AppError.validation('Decision must be Approved or Rejected.');
  }
  const remarks = str(request.body?.remarks).slice(0, 255);
  if (decision === 'Rejected' && !remarks) throw AppError.validation('Please enter a reason for rejecting.');

  const actorId = request.user?.userId ?? null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[app]] = await conn.query<RowDataPacket[]>(
      `SELECT userID, status, halfDay, DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate,
         DATE_FORMAT(toDate, '%Y-%m-%d') AS toDate
       FROM tblLeaveApplication WHERE leaveApplicationID = ? AND isPublish = 1 FOR UPDATE`,
      [id]
    );
    if (!app) throw AppError.notFound('Leave application not found.');
    if (app.status !== 'Pending') throw AppError.validation(`This application is already ${String(app.status).toLowerCase()}.`);

    await conn.query(
      `UPDATE tblLeaveApplication SET status = ?, decidedBy = ?, decidedAt = NOW(), decisionRemarks = ?, updatedBy = ?
       WHERE leaveApplicationID = ?`,
      [decision, actorId, remarks || null, actorId, id]
    );

    // Approved full-day leave is reflected on the attendance sheet.
    if (decision === 'Approved' && !app.halfDay) {
      for (let date = app.fromDate as string; date <= app.toDate; date = addDays(date, 1)) {
        await conn.query(
          `INSERT INTO tblEmployeeAttendance (userID, attendanceDate, status, remarks, markedBy)
           VALUES (?, ?, 'Leave', 'Approved leave', ?)
           ON DUPLICATE KEY UPDATE status = 'Leave', inTime = NULL, outTime = NULL, workMinutes = NULL,
             remarks = 'Approved leave', markedBy = VALUES(markedBy)`,
          [app.userID, date, actorId]
        );
      }
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  sendSuccess(response, { leaveApplicationID: id }, `Leave ${decision.toLowerCase()}`);
});

/* ───────────────────────────── Leave register ───────────────────────────── */

/* Get the register for the leave routes */
router.get('/register', async (request, response) => {
  const query = request.query as Record<string, unknown>;
  const year = yearOf(query.year);
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const [types] = await pool.query<RowDataPacket[]>(
    `SELECT leaveTypeID, leaveCode, leaveName, annualQuota, isPaid, carryForward, description, isActive
     FROM tblLeaveType WHERE isPublish = 1 AND isActive = 1 ORDER BY leaveName`
  );

  const params: Array<string | number> = [];
  const filters = employeeFilters(query, params, { activeOnly: true });
  const [employees] = await pool.query<RowDataPacket[]>(
    `SELECT u.UserId AS userID, u.employeeCode, u.FullName AS fullName, b.branchName, o.department, o.designation
     ${EMPLOYEE_FROM}
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName LIMIT 1000`,
    params
  );

  const ids = employees.map((row) => Number(row.userID));
  const apps = ids.length
    ? (
        await pool.query<RowDataPacket[]>(
          `SELECT userID, leaveTypeID, status, halfDay, DATE_FORMAT(fromDate, '%Y-%m-%d') AS fromDate,
             DATE_FORMAT(toDate, '%Y-%m-%d') AS toDate
           FROM tblLeaveApplication
           WHERE isPublish = 1 AND status IN ('Approved', 'Pending') AND userID IN (?)
             AND fromDate <= ? AND toDate >= ?`,
          [ids, yearEnd, yearStart]
        )
      )[0]
    : [];

  const used = new Map<string, { taken: number; pending: number }>();
  for (const app of apps) {
    const key = `${app.userID}:${app.leaveTypeID}`;
    const entry = used.get(key) ?? { taken: 0, pending: 0 };
    const days = overlapDays(app.fromDate, app.toDate, Boolean(app.halfDay), yearStart, yearEnd);
    if (app.status === 'Approved') entry.taken += days;
    else entry.pending += days;
    used.set(key, entry);
  }

  const leaveTypes = types.map(typeRow);
  const data = employees.map((employee) => {
    const balances: Record<string, { quota: number; taken: number; pending: number; balance: number | null }> = {};
    let totalTaken = 0;
    for (const type of leaveTypes) {
      const entry = used.get(`${employee.userID}:${type.leaveTypeID}`) ?? { taken: 0, pending: 0 };
      totalTaken += entry.taken;
      balances[String(type.leaveTypeID)] = {
        quota: type.annualQuota,
        taken: round1(entry.taken),
        pending: round1(entry.pending),
        balance: type.annualQuota > 0 ? round1(type.annualQuota - entry.taken - entry.pending) : null,
      };
    }
    return {
      userID: Number(employee.userID),
      employeeCode: employee.employeeCode ?? null,
      fullName: employee.fullName ?? null,
      branchName: employee.branchName ?? null,
      department: employee.department ?? null,
      designation: employee.designation ?? null,
      balances,
      totalTaken: round1(totalTaken),
    };
  });

  sendSuccess(response, {
    year,
    leaveTypes,
    data,
    summary: { employees: data.length, totalTaken: round1(data.reduce((sum, row) => sum + row.totalTaken, 0)) },
  });
});

export default router;
