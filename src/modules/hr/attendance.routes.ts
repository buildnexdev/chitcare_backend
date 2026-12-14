/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the attendance routes for the hr.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();

export const ATTENDANCE_STATUSES = [
  'Present',
  'Late',
  'Half Day',
  'Absent',
  'Leave',
  'On Duty',
  'Week Off',
  'Holiday',
] as const;

/*
 * This function is used to define the AttendanceStatus type.
*/
type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/*
 * This function is used to define the str type.
*/
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/*
 * This function is used to define the localToday type.
*/
const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/*
 * This function is used to define the isIsoDate type.
*/
const isIsoDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime());

/*
 * This function is used to define the requireDate type.
*/
const requireDate = (value: unknown, label = 'Date') => {
  const text = str(value);
  if (!isIsoDate(text)) throw AppError.validation(`${label} must be a valid date.`);
  return text;
};

/*
 * This function is used to define the timeOrNull type.
*/
const timeOrNull = (value: unknown, label: string) => {
  const text = str(value);
  if (!text) return null;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text.slice(0, 5))) {
    throw AppError.validation(`${label} must be a valid time (HH:MM).`);
  }
  return text.slice(0, 5);
};

/*
 * This function is used to define the minutesOf type.
*/
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/*
 * This function is used to define the isWeeklyOff type.
*/
const isWeeklyOff = (weeklyOff: string | null, date: string) => {
  if (!weeklyOff) return false;
  const day = WEEKDAYS[new Date(`${date}T00:00:00`).getDay()];
  return weeklyOff.includes(day);
};

/** Employees considered on the rolls on a given date (joined on/before it, not exited). */
const employeeFilters = (
  query: Record<string, unknown>,
  params: Array<string | number>,
  options: { activeOnly: boolean }
) => {
  const filters = [`(u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`, 'u.isPublish = 1'];
  const branchId = intOrNull(query.branchId);
  const department = str(query.department);
  const search = str(query.search);
  if (options.activeOnly) {
    filters.push(
      `COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) IN ('Active', 'On Notice')`
    );
  }
  if (branchId) {
    filters.push('u.branchID = ?');
    params.push(branchId);
  }
  if (department) {
    filters.push('o.department = ?');
    params.push(department);
  }
  if (search) {
    filters.push('(u.FullName LIKE ? OR u.employeeCode LIKE ? OR o.designation LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  return filters;
};

router.use(requireAuthentication);

router.get('/lookups', async (_request, response) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT o.department FROM tblUserOfficialDetails o
     JOIN tblUser u ON u.UserId = o.userID AND u.isPublish = 1
     WHERE o.department IS NOT NULL AND o.department <> ''
     ORDER BY o.department`
  );
  sendSuccess(response, {
    statuses: ATTENDANCE_STATUSES,
    departments: rows.map((row) => String(row.department)),
  });
});

/** Daily sheet: every active employee with the attendance already marked for the date. */
router.get('/daily', async (request, response) => {
  const date = request.query.date ? requireDate(request.query.date) : localToday();
  const params: Array<string | number> = [date];
  const filters = employeeFilters(request.query as Record<string, unknown>, params, { activeOnly: true });
  filters.push('(o.joiningDate IS NULL OR o.joiningDate <= ?)');
  params.push(date);

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       u.UserId AS userID, u.employeeCode, u.FullName AS fullName, b.branchName,
       o.department, o.designation, o.shiftName, o.weeklyOff,
       a.attendanceID, a.status, TIME_FORMAT(a.inTime, '%H:%i') AS inTime,
       TIME_FORMAT(a.outTime, '%H:%i') AS outTime, a.workMinutes, a.remarks,
       DATE_FORMAT(a.updatedAt, '%Y-%m-%d %H:%i') AS markedAt
     FROM tblUser u
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     LEFT JOIN tblEmployeeAttendance a ON a.userID = u.UserId AND a.attendanceDate = ?
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName
     LIMIT 2000`,
    params
  );

  const data = rows.map((row) => ({
    userID: Number(row.userID),
    employeeCode: row.employeeCode ?? null,
    fullName: row.fullName ?? null,
    branchName: row.branchName ?? null,
    department: row.department ?? null,
    designation: row.designation ?? null,
    shiftName: row.shiftName ?? null,
    weeklyOff: row.weeklyOff ?? null,
    isWeeklyOff: isWeeklyOff(row.weeklyOff ?? null, date),
    record: row.attendanceID
      ? {
          attendanceID: Number(row.attendanceID),
          status: String(row.status) as AttendanceStatus,
          inTime: row.inTime ?? null,
          outTime: row.outTime ?? null,
          workMinutes: row.workMinutes === null ? null : Number(row.workMinutes),
          remarks: row.remarks ?? null,
          markedAt: row.markedAt ?? null,
        }
      : null,
  }));

  const counts = Object.fromEntries(ATTENDANCE_STATUSES.map((status) => [status, 0])) as Record<string, number>;
  for (const row of data) if (row.record) counts[row.record.status] = (counts[row.record.status] ?? 0) + 1;

  sendSuccess(response, {
    date,
    isFuture: date > localToday(),
    data,
    summary: {
      employees: data.length,
      marked: data.filter((row) => row.record).length,
      counts,
    },
  });
});

/** Saves the daily sheet. An entry with an empty status clears that employee's mark. */
router.post('/daily', async (request, response) => {
  const date = requireDate(request.body?.date);
  if (date > localToday()) throw AppError.validation('Attendance cannot be marked for a future date.');
  const entries = Array.isArray(request.body?.entries) ? (request.body.entries as Array<Record<string, unknown>>) : [];
  if (!entries.length) throw AppError.validation('There is nothing to save.');

  const prepared = entries.map((entry, index) => {
    const userID = intOrNull(entry.userID);
    if (!userID) throw AppError.validation(`Row ${index + 1}: invalid employee.`);
    const status = str(entry.status);
    if (status && !ATTENDANCE_STATUSES.includes(status as AttendanceStatus)) {
      throw AppError.validation(`Row ${index + 1}: unknown status "${status}".`);
    }
    const timed = status === 'Present' || status === 'Late' || status === 'Half Day' || status === 'On Duty';
    const inTime = timed ? timeOrNull(entry.inTime, `Row ${index + 1} in time`) : null;
    const outTime = timed ? timeOrNull(entry.outTime, `Row ${index + 1} out time`) : null;
    if (inTime && outTime && minutesOf(outTime) <= minutesOf(inTime)) {
      throw AppError.validation(`Row ${index + 1}: out time must be after in time.`);
    }
    return {
      userID,
      status,
      inTime,
      outTime,
      workMinutes: inTime && outTime ? minutesOf(outTime) - minutesOf(inTime) : null,
      remarks: str(entry.remarks).slice(0, 255) || null,
    };
  });

  const ids = prepared.map((entry) => entry.userID);
  const [known] = await pool.query<RowDataPacket[]>(
    `SELECT UserId FROM tblUser WHERE isPublish = 1 AND UserId IN (?)`,
    [ids]
  );
  const knownIds = new Set(known.map((row) => Number(row.UserId)));
  const missing = ids.find((id) => !knownIds.has(id));
  if (missing) throw AppError.validation(`Employee #${missing} was not found.`);

  const actorId = request.user?.userId ?? null;
  const conn = await pool.getConnection();
  let saved = 0;
  let cleared = 0;
  try {
    await conn.beginTransaction();
    for (const entry of prepared) {
      if (!entry.status) {
        const [result] = await conn.query<ResultSetHeader>(
          `DELETE FROM tblEmployeeAttendance WHERE userID = ? AND attendanceDate = ?`,
          [entry.userID, date]
        );
        cleared += result.affectedRows;
        continue;
      }
      await conn.query(
        `INSERT INTO tblEmployeeAttendance
           (userID, attendanceDate, status, inTime, outTime, workMinutes, remarks, markedBy)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE status = VALUES(status), inTime = VALUES(inTime), outTime = VALUES(outTime),
           workMinutes = VALUES(workMinutes), remarks = VALUES(remarks), markedBy = VALUES(markedBy)`,
        [entry.userID, date, entry.status, entry.inTime, entry.outTime, entry.workMinutes, entry.remarks, actorId]
      );
      saved += 1;
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  sendSuccess(response, { date, saved, cleared }, `Attendance saved for ${saved} employee(s).`);
});

/** Marked attendance records over a date range. */
router.get('/records', async (request, response) => {
  const today = localToday();
  const from = request.query.from ? requireDate(request.query.from, 'From date') : `${today.slice(0, 7)}-01`;
  const to = request.query.to ? requireDate(request.query.to, 'To date') : today;
  if (from > to) throw AppError.validation('"From" date cannot be after "To" date.');
  const status = str(request.query.status);
  const page = Math.max(1, Number(request.query.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));

  const params: Array<string | number> = [];
  const filters = employeeFilters(request.query as Record<string, unknown>, params, { activeOnly: false });
  filters.push('a.attendanceDate BETWEEN ? AND ?');
  params.push(from, to);
  const where = filters.join(' AND ');
  const base = `FROM tblEmployeeAttendance a
     JOIN tblUser u ON u.UserId = a.userID
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID`;

  const [countRows] = await pool.query<RowDataPacket[]>(
    `SELECT a.status, COUNT(*) AS total ${base} WHERE ${where} GROUP BY a.status`,
    params
  );
  const counts = Object.fromEntries(ATTENDANCE_STATUSES.map((item) => [item, 0])) as Record<string, number>;
  for (const row of countRows) counts[String(row.status)] = Number(row.total);
  const allTotal = Object.values(counts).reduce((sum, value) => sum + value, 0);

  const listParams = [...params];
  let listWhere = where;
  if (status && ATTENDANCE_STATUSES.includes(status as AttendanceStatus)) {
    listWhere += ' AND a.status = ?';
    listParams.push(status);
  }
  const total = status ? counts[status] ?? 0 : allTotal;

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       a.attendanceID, a.userID, DATE_FORMAT(a.attendanceDate, '%Y-%m-%d') AS attendanceDate, a.status,
       TIME_FORMAT(a.inTime, '%H:%i') AS inTime, TIME_FORMAT(a.outTime, '%H:%i') AS outTime,
       a.workMinutes, a.remarks, DATE_FORMAT(a.updatedAt, '%Y-%m-%d %H:%i') AS markedAt,
       u.employeeCode, u.FullName AS fullName, b.branchName, o.department, o.designation,
       m.FullName AS markedByName
     ${base}
     LEFT JOIN tblUser m ON m.UserId = a.markedBy
     WHERE ${listWhere}
     ORDER BY a.attendanceDate DESC, u.employeeCode, u.FullName
     LIMIT ? OFFSET ?`,
    [...listParams, pageSize, (page - 1) * pageSize]
  );

  sendSuccess(response, {
    from,
    to,
    page,
    pageSize,
    total,
    counts,
    allTotal,
    data: rows.map((row) => ({
      attendanceID: Number(row.attendanceID),
      userID: Number(row.userID),
      attendanceDate: row.attendanceDate,
      status: row.status,
      inTime: row.inTime ?? null,
      outTime: row.outTime ?? null,
      workMinutes: row.workMinutes === null ? null : Number(row.workMinutes),
      remarks: row.remarks ?? null,
      markedAt: row.markedAt ?? null,
      markedByName: row.markedByName ?? null,
      employeeCode: row.employeeCode ?? null,
      fullName: row.fullName ?? null,
      branchName: row.branchName ?? null,
      department: row.department ?? null,
      designation: row.designation ?? null,
    })),
  });
});

router.put('/records/:attendanceID', async (request, response) => {
  const attendanceID = intOrNull(request.params.attendanceID);
  if (!attendanceID) throw AppError.invalid('Invalid attendance record.');
  const status = str(request.body?.status);
  if (!ATTENDANCE_STATUSES.includes(status as AttendanceStatus)) {
    throw AppError.validation('Choose a valid status.');
  }
  const timed = status === 'Present' || status === 'Late' || status === 'Half Day' || status === 'On Duty';
  const inTime = timed ? timeOrNull(request.body?.inTime, 'In time') : null;
  const outTime = timed ? timeOrNull(request.body?.outTime, 'Out time') : null;
  if (inTime && outTime && minutesOf(outTime) <= minutesOf(inTime)) {
    throw AppError.validation('Out time must be after in time.');
  }
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblEmployeeAttendance
     SET status = ?, inTime = ?, outTime = ?, workMinutes = ?, remarks = ?, markedBy = ?
     WHERE attendanceID = ?`,
    [
      status,
      inTime,
      outTime,
      inTime && outTime ? minutesOf(outTime) - minutesOf(inTime) : null,
      str(request.body?.remarks).slice(0, 255) || null,
      request.user?.userId ?? null,
      attendanceID,
    ]
  );
  if (result.affectedRows === 0) throw AppError.notFound('Attendance record not found.');
  sendSuccess(response, { attendanceID }, 'Attendance updated');
});

router.delete('/records/:attendanceID', async (request, response) => {
  const attendanceID = intOrNull(request.params.attendanceID);
  if (!attendanceID) throw AppError.invalid('Invalid attendance record.');
  const [result] = await pool.query<ResultSetHeader>(
    `DELETE FROM tblEmployeeAttendance WHERE attendanceID = ?`,
    [attendanceID]
  );
  if (result.affectedRows === 0) throw AppError.notFound('Attendance record not found.');
  sendSuccess(response, { attendanceID }, 'Attendance record deleted');
});

/** Month summary: per-employee totals plus a day-by-day status grid. */
router.get('/summary', async (request, response) => {
  const monthParam = str(request.query.month);
  const today = localToday();
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam) ? monthParam : today.slice(0, 7);
  const [year, monthIndex] = month.split('-').map(Number);
  const daysInMonth = new Date(year, monthIndex, 0).getDate();
  const monthStart = `${month}-01`;
  const monthEnd = `${month}-${String(daysInMonth).padStart(2, '0')}`;
  const lastCountedDay = today < monthStart ? 0 : today > monthEnd ? daysInMonth : Number(today.slice(8, 10));

  const params: Array<string | number> = [];
  const filters = employeeFilters(request.query as Record<string, unknown>, params, { activeOnly: false });
  filters.push('(o.joiningDate IS NULL OR o.joiningDate <= ?)');
  params.push(monthEnd);

  const [employees] = await pool.query<RowDataPacket[]>(
    `SELECT u.UserId AS userID, u.employeeCode, u.FullName AS fullName, b.branchName,
       o.department, o.designation, o.weeklyOff, DATE_FORMAT(o.joiningDate, '%Y-%m-%d') AS joiningDate,
       COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) AS employeeStatus
     FROM tblUser u
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName
     LIMIT 1000`,
    params
  );

  const ids = employees.map((row) => Number(row.userID));
  const records = ids.length
    ? (
        await pool.query<RowDataPacket[]>(
          `SELECT userID, DAY(attendanceDate) AS day, status, workMinutes
           FROM tblEmployeeAttendance
           WHERE attendanceDate BETWEEN ? AND ? AND userID IN (?)`,
          [monthStart, monthEnd, ids]
        )
      )[0]
    : [];

  const byUser = new Map<number, RowDataPacket[]>();
  for (const record of records) {
    const list = byUser.get(Number(record.userID)) ?? [];
    list.push(record);
    byUser.set(Number(record.userID), list);
  }

  const data = employees.map((employee) => {
    const userID = Number(employee.userID);
    const days: Array<string | null> = Array.from({ length: daysInMonth }, () => null);
    const counts = Object.fromEntries(ATTENDANCE_STATUSES.map((status) => [status, 0])) as Record<string, number>;
    let workMinutes = 0;
    for (const record of byUser.get(userID) ?? []) {
      days[Number(record.day) - 1] = String(record.status);
      counts[String(record.status)] = (counts[String(record.status)] ?? 0) + 1;
      workMinutes += Number(record.workMinutes ?? 0);
    }
    const marked = Object.values(counts).reduce((sum, value) => sum + value, 0);
    const worked = counts.Present + counts.Late + counts['On Duty'] + counts['Half Day'] * 0.5;
    const offDays = counts['Week Off'] + counts.Holiday;
    const workingMarked = marked - offDays;
    const payableDays = worked + counts.Leave + offDays;
    return {
      userID,
      employeeCode: employee.employeeCode ?? null,
      fullName: employee.fullName ?? null,
      branchName: employee.branchName ?? null,
      department: employee.department ?? null,
      designation: employee.designation ?? null,
      employeeStatus: employee.employeeStatus,
      days,
      counts,
      marked,
      unmarked: Math.max(0, lastCountedDay - marked),
      payableDays,
      workHours: Math.round((workMinutes / 60) * 10) / 10,
      attendancePercent: workingMarked > 0 ? Math.round((worked / workingMarked) * 1000) / 10 : null,
    };
  });

  const totals = Object.fromEntries(ATTENDANCE_STATUSES.map((status) => [status, 0])) as Record<string, number>;
  for (const row of data) for (const status of ATTENDANCE_STATUSES) totals[status] += row.counts[status];
  const withPercent = data.filter((row) => row.attendancePercent !== null);

  sendSuccess(response, {
    month,
    daysInMonth,
    lastCountedDay,
    weekdays: Array.from({ length: daysInMonth }, (_, index) =>
      WEEKDAYS[new Date(year, monthIndex - 1, index + 1).getDay()].slice(0, 2)
    ),
    data,
    summary: {
      employees: data.length,
      totals,
      unmarked: data.reduce((sum, row) => sum + row.unmarked, 0),
      averageAttendance: withPercent.length
        ? Math.round((withPercent.reduce((sum, row) => sum + (row.attendancePercent ?? 0), 0) / withPercent.length) * 10) / 10
        : null,
    },
  });
});

export default router;
