/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the employee routes for the hr.
 */
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const uploadsRoot = path.join(process.cwd(), 'uploads', 'employees');
fs.mkdirSync(uploadsRoot, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsRoot),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 8 * 1024 * 1024 },
});

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return value;
};

/*
 * This function is used to define the numOrNull type.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const parseJsonField = <T>(value: unknown, fallback: T): T => {
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  if (value && typeof value === 'object') return value as T;
  return fallback;
};

/*
 * This function is used to define the maskAadhaar type.
*/
const maskAadhaar = (value: string | null | undefined) => {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `XXXX-XXXX-${digits.slice(-4)}`;
};

/*
 * This function is used to define the maskPan type.
*/
const maskPan = (value: string | null | undefined) => {
  if (!value) return null;
  if (value.length < 4) return '****';
  return `${value.slice(0, 2)}******${value.slice(-2)}`;
};

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const META_START = '---STAFF_META---';
const META_END = '---END_STAFF_META---';

/*
 * This function is used to define the parseStaffMeta type.
*/
const parseStaffMeta = (raw?: string | null): Record<string, unknown> => {
  if (!raw) return {};
  const start = raw.indexOf(META_START);
  const end = raw.indexOf(META_END);
  if (start < 0 || end < 0 || end <= start) return {};
  try {
    return JSON.parse(raw.slice(start + META_START.length, end).trim()) as Record<string, unknown>;
  } catch {
    return {};
  }
};

/*
 * This function is used to define the activityFromMeta type.
*/
const activityFromMeta = (meta: Record<string, unknown>) => {
  const flags: string[] = [];
  if (meta.introducedAsMember) flags.push('M');
  if (meta.introducedAsAgent) flags.push('A');
  if (meta.introducedAsGuarantor) flags.push('G');
  if (meta.introducedAsStaff) flags.push('S');
  if (!flags.length && meta.introducedAsAll) return 'M, A, G, S';
  return flags.join(', ') || 'S';
};

/*
 * This function is used to define the assertPhoneAvailable type.
*/
async function assertPhoneAvailable(
  phoneNumber: string,
  excludeUserId?: number
): Promise<void> {
  if (!phoneNumber) return;
  const params: Array<string | number> = [phoneNumber];
  let sql = `SELECT UserId FROM tblUser WHERE PhoneNumber = ?`;
  if (excludeUserId) {
    sql += ` AND UserId <> ?`;
    params.push(excludeUserId);
  }
  sql += ` LIMIT 1`;
  const [rows] = await pool.query<RowDataPacket[]>(sql, params);
  if (rows[0]) {
    throw AppError.exists('Mobile number is already registered.');
  }
}

/*
 * This function is used to define the upsertUserPassword type.
*/
async function upsertUserPassword(
  conn: Awaited<ReturnType<typeof pool.getConnection>>,
  userID: number,
  password: string
) {
  const trimmed = password.trim();
  if (!trimmed) return;
  const hash = await bcrypt.hash(trimmed, 10);
  await conn.query(`UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ?`, [userID]);
  await conn.query(
    `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
    [userID, hash]
  );
}

/*
 * This function is used to define the assertRoleAvailable type.
*/
async function assertRoleAvailable(roleId: number | null): Promise<void> {
  if (!roleId) return;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT roleID FROM tblRole WHERE roleID = ? AND isActive = 1 LIMIT 1`,
    [roleId]
  );
  if (!rows[0]) {
    throw AppError.validation('Selected role is not available. Please choose another role.');
  }
}

/*
 * This function is used to define the syncStaffRole type.
*/
async function syncStaffRole(
  conn: Awaited<ReturnType<typeof pool.getConnection>>,
  userID: number,
  roleId: number | null,
  branchID: number | null,
  actorId: number | null
) {
  if (!roleId) return;
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT assignment_id FROM tblUserRoleAssignment
     WHERE user_id = ? AND status = 'Active'
     ORDER BY assignment_id DESC LIMIT 1`,
    [userID]
  );
  if (rows[0]) {
    await conn.query(
      `UPDATE tblUserRoleAssignment SET role_id = ?, branch_id = ? WHERE assignment_id = ?`,
      [roleId, branchID, rows[0].assignment_id]
    );
    return;
  }
  await conn.query(
    `INSERT INTO tblUserRoleAssignment (user_id, role_id, branch_id, effective_from, status, created_by)
     VALUES (?, ?, ?, CURDATE(), 'Active', ?)`,
    [userID, roleId, branchID, actorId]
  );
}

/*
 * This function is used to define the nextEmployeeCode type.
*/
async function nextEmployeeCode(): Promise<string> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblUser WHERE Role <> 'Admin' OR Role IS NULL`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `EMP${String(next).padStart(4, '0')}`;
}

/*
 * This function is used to define the loadEmployee type.
*/
async function loadEmployee(userID: number) {
  const [users] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblUser WHERE UserId = ? AND isPublish = 1 LIMIT 1`,
    [userID]
  );
  const user = users[0];
  if (!user) return null;

  const [officialRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblUserOfficialDetails WHERE userID = ? LIMIT 1`,
    [userID]
  );
  const [education] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblUserEducationDetails WHERE userID = ? ORDER BY sortOrder ASC, userEducationDetailsID ASC`,
    [userID]
  );
  const [experience] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblUserExperienceDetails WHERE userID = ? ORDER BY sortOrder ASC, userExperienceDetailsID ASC`,
    [userID]
  );
  const [kycRows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblUserKycDetails WHERE userID = ? LIMIT 1`,
    [userID]
  );
  const [documents] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblUserDocumentDetails WHERE userID = ? ORDER BY userDocumentDetailsID DESC`,
    [userID]
  );

  const [roleRows] = await pool.query<RowDataPacket[]>(
    `SELECT a.role_id AS roleId, r.roleName
     FROM tblUserRoleAssignment a
     LEFT JOIN tblRole r ON r.roleID = a.role_id
     WHERE a.user_id = ? AND a.status = 'Active'
     ORDER BY a.assignment_id DESC LIMIT 1`,
    [userID]
  );

  const kyc = kycRows[0] ?? null;

  return {
    userID: Number(user.UserId),
    personal: {
      employeeCode: user.employeeCode,
      employeePhoto: user.employeePhoto,
      firstName: user.firstName,
      middleName: user.middleName,
      lastName: user.lastName,
      fatherName: user.fatherName,
      motherName: user.motherName,
      dateOfBirth: user.dateOfBirth,
      gender: user.gender,
      maritalStatus: user.maritalStatus,
      bloodGroup: user.bloodGroup,
      phoneNumber: user.PhoneNumber,
      alternatePhoneNumber: user.alternatePhoneNumber,
      emailID: user.emailID ?? user.Email,
      personalEmailID: user.personalEmailID,
      addressLine1: user.addressLine1,
      addressLine2: user.addressLine2,
      country: user.country,
      state: user.state,
      district: user.district,
      city: user.city,
      pincode: user.pincode,
      emergencyContactName: user.emergencyContactName,
      emergencyContactNumber: user.emergencyContactNumber,
      relationship: user.relationship,
      userName: user.UserName,
      role: user.Role,
      roleId: roleRows[0]?.roleId ? Number(roleRows[0].roleId) : null,
      roleName: roleRows[0]?.roleName ?? null,
      isActive: Boolean(user.IsActive),
      fullName: user.FullName,
      branchID: user.branchID ? Number(user.branchID) : null,
      staffMeta: user.staff_meta ?? null,
    },
    official: officialRows[0] ?? null,
    education,
    experience,
    kyc: kyc
      ? {
          ...kyc,
          aadhaarNumberMasked: maskAadhaar(kyc.aadhaarNumber),
          panNumberMasked: maskPan(kyc.panNumber),
          aadhaarNumber: undefined,
          panNumber: undefined,
        }
      : null,
    documents,
  };
}

router.use(requireAuthentication);

router.get('/', async (request, response) => {
  try {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const joiningDateFrom =
      typeof request.query.joiningDateFrom === 'string' ? request.query.joiningDateFrom.trim() : '';
    const joiningDateTo =
      typeof request.query.joiningDateTo === 'string' ? request.query.joiningDateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = [
      `(u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`,
      'u.isPublish = 1',
    ];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(u.FullName LIKE ? OR u.firstName LIKE ? OR u.lastName LIKE ? OR u.employeeCode LIKE ? OR u.PhoneNumber LIKE ? OR u.Email LIKE ? OR u.fatherName LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like);
    }
    if (branchId) {
      filters.push('u.branchID = ?');
      params.push(branchId);
    }
    if (joiningDateFrom) {
      filters.push('o.joiningDate >= ?');
      params.push(joiningDateFrom);
    }
    if (joiningDateTo) {
      filters.push('o.joiningDate <= ?');
      params.push(joiningDateTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblUser u
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         u.UserId AS userID,
         u.employeeCode,
         u.FullName AS fullName,
         u.firstName,
         u.lastName,
         u.fatherName,
         u.city,
         u.PhoneNumber AS phoneNumber,
         u.Email AS email,
         u.IsActive AS isActive,
         u.branchID AS branchId,
         u.staff_meta AS staffMeta,
         b.branchName AS branchName,
         (SELECT r.roleName
            FROM tblUserRoleAssignment a
            JOIN tblRole r ON r.roleID = a.role_id
           WHERE a.user_id = u.UserId AND a.status = 'Active'
           ORDER BY a.assignment_id DESC LIMIT 1) AS roleName,
         o.department,
         o.designation,
         o.employeeStatus,
         o.joiningDate
       FROM tblUser u
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       WHERE ${where}
       ORDER BY u.UpdatedAt DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map((row) => {
      const meta = parseStaffMeta(row.staffMeta as string | null);
      const employeeStatus =
        row.employeeStatus ??
        (Number(row.isActive) === 1 || row.isActive === true ? 'Active' : 'Inactive');
      return {
        userID: Number(row.userID),
        employeeCode: row.employeeCode,
        fullName: row.fullName,
        firstName: row.firstName,
        lastName: row.lastName,
        fatherName: row.fatherName ?? null,
        place: row.city ?? null,
        phoneNumber: row.phoneNumber,
        email: row.email,
        isActive: row.isActive,
        branchId: row.branchId ? Number(row.branchId) : null,
        branchName: row.branchName ?? null,
        roleName: row.roleName ?? null,
        department: row.department,
        designation: row.designation,
        employeeStatus,
        joiningDate: row.joiningDate,
        activity: activityFromMeta(meta),
      };
    });

    const payload = {
      data,
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (payload.total === 0) {
      sendNoData(response, payload, 'No employees found');
      return;
    }
    sendSuccess(response, payload);
  } catch (error) {
    console.error('Employee list error:', error);
    throw AppError.server('Unable to load employees.');
  }
});

/*
 * This function is used to define the strParam type.
*/
const strParam = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/*
 * This function is used to define the isoDateParam type.
*/
const isoDateParam = (value: unknown) => {
  const text = strParam(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : '';
};

/*
 * This function is used to define the toIso type.
*/
const toIso = (value: unknown) => {
  if (!value) return null;
  if (value instanceof Date) {
    const local = new Date(value.getTime() - value.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 10);
  }
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
};

/*
 * This function is used to define the monthsBetween type.
*/
const monthsBetween = (fromIso: string, toDate: Date) => {
  const from = new Date(`${fromIso}T00:00:00`);
  if (Number.isNaN(from.getTime()) || from > toDate) return 0;
  let months = (toDate.getFullYear() - from.getFullYear()) * 12 + (toDate.getMonth() - from.getMonth());
  if (toDate.getDate() < from.getDate()) months -= 1;
  return Math.max(0, months);
};

/*
 * This function is used to define the nameKey type.
*/
const nameKey = (value: unknown) =>
  String(value ?? '')
    .replace(/^(Mr\.|Mrs\.|Ms\.|Dr\.)\s+/i, '')
    .trim()
    .toLowerCase();

/*
 * This function is used to define the AttendanceSummary type.
*/
type AttendanceSummary = { present: number; absent: number; halfDay: number; late: number; leave: number; marked: number };

/*
 * This function is used to define the emptyAttendance type.
*/
const emptyAttendance = (): AttendanceSummary => ({ present: 0, absent: 0, halfDay: 0, late: 0, leave: 0, marked: 0 });

/**
 * HR register: every employee with official, salary, KYC and the selected
 * month's attendance / leave. Attendance and leave records are matched to the
 * employee by employee code or name, as the HR entry screens store free text.
 */
router.get('/hr-register', async (request, response) => {
  const search = strParam(request.query.search);
  const branchId = intOrNull(request.query.branchId);
  const department = strParam(request.query.department);
  const designation = strParam(request.query.designation);
  const status = strParam(request.query.status);
  const joiningFrom = isoDateParam(request.query.joiningFrom);
  const joiningTo = isoDateParam(request.query.joiningTo);
  const monthParam = strParam(request.query.month);
  const month = /^\d{4}-\d{2}$/.test(monthParam) ? monthParam : new Date().toISOString().slice(0, 7);
  const monthStart = `${month}-01`;
  const [year, monthIndex] = month.split('-').map(Number);
  const monthEnd = `${month}-${String(new Date(year, monthIndex, 0).getDate()).padStart(2, '0')}`;

  const filters = [`(u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`, 'u.isPublish = 1'];
  const params: Array<string | number> = [];
  if (search) {
    filters.push(`(u.FullName LIKE ? OR u.employeeCode LIKE ? OR u.PhoneNumber LIKE ? OR o.department LIKE ? OR o.designation LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like, like, like);
  }
  if (branchId) {
    filters.push('u.branchID = ?');
    params.push(branchId);
  }
  if (department) {
    filters.push('o.department = ?');
    params.push(department);
  }
  if (designation) {
    filters.push('o.designation = ?');
    params.push(designation);
  }
  if (status === 'Active') {
    filters.push(`COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) = 'Active'`);
  } else if (status === 'Inactive') {
    filters.push(`COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) <> 'Active'`);
  }
  if (joiningFrom) {
    filters.push('o.joiningDate >= ?');
    params.push(joiningFrom);
  }
  if (joiningTo) {
    filters.push('o.joiningDate <= ?');
    params.push(joiningTo);
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       u.UserId AS userID, u.employeeCode, u.FullName AS fullName, u.firstName,
       u.PhoneNumber AS phoneNumber, u.Email AS email, u.gender, u.dateOfBirth,
       u.IsActive AS isActive, u.staff_meta AS staffMeta,
       b.branchName,
       o.department, o.designation, o.employmentType, o.joiningDate, o.confirmationDate,
       o.probationPeriod, o.employeeStatus, o.shiftName, o.workLocation,
       o.basicSalary, o.hra, o.allowances, o.grossSalary, o.pfDeduction, o.esiDeduction,
       o.otherDeductions, o.netSalary, o.salaryPaymentMode, o.rolePermissions,
       k.panNumber, k.aadhaarNumber, k.panVerificationStatus, k.aadhaarVerificationStatus,
       (SELECT COUNT(*) FROM tblUserDocumentDetails d WHERE d.userID = u.UserId) AS documents,
       (SELECT r.roleName FROM tblUserRoleAssignment a JOIN tblRole r ON r.roleID = a.role_id
         WHERE a.user_id = u.UserId AND a.status = 'Active'
         ORDER BY a.assignment_id DESC LIMIT 1) AS roleName
     FROM tblUser u
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblUserKycDetails k ON k.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     WHERE ${filters.join(' AND ')}
     ORDER BY u.employeeCode IS NULL, u.employeeCode, u.FullName
     LIMIT 2000`,
    params
  );

  const [hrRows] = await pool.query<RowDataPacket[]>(
    `SELECT Resource, Payload FROM tblHrRecord
     WHERE Resource IN ('attendance', 'leaves')`
  );

  const attendanceByKey = new Map<string, AttendanceSummary>();
  const leaveByKey = new Map<string, { approvedDays: number; pending: number }>();
  for (const row of hrRows) {
    let payload: Record<string, unknown>;
    try {
      payload = typeof row.Payload === 'string' ? JSON.parse(row.Payload) : (row.Payload as Record<string, unknown>);
    } catch {
      continue;
    }
    const keys = [nameKey(payload.employeeCode), nameKey(payload.employeeName)].filter(Boolean);
    if (!keys.length) continue;

    if (row.Resource === 'attendance') {
      const date = String(payload.date ?? '').slice(0, 10);
      if (date < monthStart || date > monthEnd) continue;
      const state = String(payload.status ?? '').toLowerCase();
      for (const key of keys) {
        const summary = attendanceByKey.get(key) ?? emptyAttendance();
        summary.marked += 1;
        if (state === 'present') summary.present += 1;
        else if (state === 'absent') summary.absent += 1;
        else if (state === 'half day') summary.halfDay += 1;
        else if (state === 'late') summary.late += 1;
        else if (state === 'leave') summary.leave += 1;
        attendanceByKey.set(key, summary);
      }
    } else {
      const start = String(payload.startDate ?? '').slice(0, 10);
      const end = String(payload.endDate ?? start).slice(0, 10);
      if (!start || end < monthStart || start > monthEnd) continue;
      const leaveStatus = String(payload.status ?? 'Pending');
      const from = start < monthStart ? monthStart : start;
      const to = end > monthEnd ? monthEnd : end;
      const days =
        Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000) + 1;
      for (const key of keys) {
        const summary = leaveByKey.get(key) ?? { approvedDays: 0, pending: 0 };
        if (leaveStatus === 'Approved') summary.approvedDays += Math.max(0, days);
        else if (leaveStatus === 'Pending') summary.pending += 1;
        leaveByKey.set(key, summary);
      }
    }
  }

  const [markedRows] = await pool.query<RowDataPacket[]>(
    `SELECT userID, status, COUNT(*) AS total
     FROM tblEmployeeAttendance
     WHERE attendanceDate BETWEEN ? AND ?
     GROUP BY userID, status`,
    [monthStart, monthEnd]
  );
  const attendanceByUser = new Map<number, AttendanceSummary>();
  for (const row of markedRows) {
    const summary = attendanceByUser.get(Number(row.userID)) ?? emptyAttendance();
    const total = Number(row.total);
    summary.marked += total;
    if (row.status === 'Present' || row.status === 'On Duty') summary.present += total;
    else if (row.status === 'Absent') summary.absent += total;
    else if (row.status === 'Half Day') summary.halfDay += total;
    else if (row.status === 'Late') summary.late += total;
    else if (row.status === 'Leave') summary.leave += total;
    attendanceByUser.set(Number(row.userID), summary);
  }

  const today = new Date();
  const thisMonth = today.toISOString().slice(0, 7);
  const data = rows.map((row) => {
    const meta = parseStaffMeta(row.staffMeta as string | null);
    const employeeMeta = (meta.employee ?? {}) as Record<string, string>;
    const joiningDate = toIso(row.joiningDate) ?? (employeeMeta.dateOfJoining || null);
    const employeeStatus =
      row.employeeStatus ?? (Number(row.isActive) === 1 ? 'Active' : 'Inactive');
    const keys = [nameKey(row.employeeCode), nameKey(row.fullName), nameKey(row.firstName)].filter(Boolean);
    const attendance =
      attendanceByUser.get(Number(row.userID)) ??
      keys.map((key) => attendanceByKey.get(key)).find(Boolean) ??
      emptyAttendance();
    const leave = keys.map((key) => leaveByKey.get(key)).find(Boolean) ?? { approvedDays: 0, pending: 0 };
    const gross = Number(row.grossSalary ?? 0) || Number(row.basicSalary ?? 0) + Number(row.hra ?? 0) + Number(row.allowances ?? 0);
    const deductions = Number(row.pfDeduction ?? 0) + Number(row.esiDeduction ?? 0) + Number(row.otherDeductions ?? 0);
    const panVerified = row.panVerificationStatus === 'Verified';
    const aadhaarVerified = row.aadhaarVerificationStatus === 'Verified';

    return {
      userID: Number(row.userID),
      employeeCode: row.employeeCode ?? null,
      fullName: row.fullName ?? row.firstName ?? null,
      phoneNumber: row.phoneNumber ?? null,
      email: row.email ?? null,
      gender: row.gender ?? null,
      dateOfBirth: toIso(row.dateOfBirth),
      branchName: row.branchName ?? null,
      roleName: row.roleName ?? null,
      department: row.department ?? (employeeMeta.department || null),
      designation: row.designation ?? (employeeMeta.designation || null),
      employmentType: row.employmentType ?? null,
      joiningDate,
      confirmationDate: toIso(row.confirmationDate),
      retirementDate: employeeMeta.retirementDate || null,
      serviceMonths: joiningDate ? monthsBetween(joiningDate, today) : null,
      isNewJoiner: Boolean(joiningDate && joiningDate.slice(0, 7) === thisMonth),
      employeeStatus,
      shiftName: row.shiftName ?? null,
      workLocation: row.workLocation ?? null,
      salary: {
        basic: Number(row.basicSalary ?? 0),
        hra: Number(row.hra ?? 0),
        allowances: Number(row.allowances ?? 0),
        gross,
        pf: Number(row.pfDeduction ?? 0),
        esi: Number(row.esiDeduction ?? 0),
        otherDeductions: Number(row.otherDeductions ?? 0),
        deductions,
        net: Number(row.netSalary ?? 0) || gross - deductions,
        paymentMode: row.salaryPaymentMode ?? null,
      },
      pfNumber: employeeMeta.pfNumber || row.rolePermissions || null,
      panMasked: maskPan(row.panNumber),
      aadhaarMasked: maskAadhaar(row.aadhaarNumber),
      kycStatus:
        row.panNumber || row.aadhaarNumber
          ? panVerified || aadhaarVerified
            ? 'Verified'
            : 'Pending'
          : 'Missing',
      documents: Number(row.documents ?? 0),
      attendance,
      leave,
    };
  });

  const active = data.filter((row) => row.employeeStatus === 'Active');
  const sum = (values: number[]) => Math.round(values.reduce((total, value) => total + value, 0) * 100) / 100;
  const [lookupRows] = await pool.query<RowDataPacket[]>(
    `SELECT DISTINCT o.department, o.designation
     FROM tblUserOfficialDetails o
     JOIN tblUser u ON u.UserId = o.userID AND u.isPublish = 1`
  );
  const distinct = (key: 'department' | 'designation') =>
    [...new Set(lookupRows.map((row) => row[key]).filter(Boolean).map(String))].sort();

  sendSuccess(response, {
    month,
    data,
    summary: {
      total: data.length,
      active: active.length,
      inactive: data.length - active.length,
      newJoiners: data.filter((row) => row.isNewJoiner).length,
      departments: new Set(data.map((row) => row.department).filter(Boolean)).size,
      monthlyGross: sum(active.map((row) => row.salary.gross)),
      monthlyNet: sum(active.map((row) => row.salary.net)),
      kycPending: data.filter((row) => row.kycStatus !== 'Verified').length,
      presentDays: sum(data.map((row) => row.attendance.present + row.attendance.late + row.attendance.halfDay * 0.5)),
      leaveDays: sum(data.map((row) => row.leave.approvedDays)),
      pendingLeaves: sum(data.map((row) => row.leave.pending)),
    },
    lookups: {
      departments: distinct('department'),
      designations: distinct('designation'),
    },
  });
});

const HR_SECTIONS = ['experience', 'kyc', 'bank', 'office', 'payroll', 'benefits'] as const;

/*
 * This function is used to define the HrSection type.
*/
type HrSection = (typeof HR_SECTIONS)[number];

const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;
const VERIFICATION_STATUSES = ['Pending', 'Verified', 'Rejected'];

/*
 * This function is used to define the DbConnection type.
*/
type DbConnection = Awaited<ReturnType<typeof pool.getConnection>>;

/*
 * This function is used to define the parseUserIdParam type.
*/
const parseUserIdParam = (value: unknown) => {
  const userID = Number(value);
  if (!Number.isInteger(userID) || userID < 1) {
    throw AppError.invalid('Invalid userID.');
  }
  return userID;
};

/*
 * This function is used to define the jsonColumn type.
*/
const jsonColumn = (value: unknown): Record<string, unknown> => {
  if (!value) return {};
  if (typeof value === 'string') return parseJsonField<Record<string, unknown>>(value, {});
  return typeof value === 'object' ? (value as Record<string, unknown>) : {};
};

/*
 * This function is used to define the money2 type.
*/
const money2 = (value: unknown) => Math.round((numOrNull(value) ?? 0) * 100) / 100;

/*
 * This function is used to define the optionalDate type.
*/
const optionalDate = (value: unknown, label: string) => {
  const text = strParam(value);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    throw AppError.validation(`${label} must be a valid date.`);
  }
  return text;
};

/*
 * This function is used to define the assertEmployeeExists type.
*/
async function assertEmployeeExists(userID: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT UserId, FullName, staff_meta FROM tblUser WHERE UserId = ? AND isPublish = 1 LIMIT 1`,
    [userID]
  );
  if (!rows[0]) throw AppError.notFound('Employee not found.');
  return rows[0];
}

/** Keeps the Staff registration form (which reads staff_meta.employee) in step with HR edits. */
async function patchStaffMetaEmployee(
  conn: DbConnection,
  userID: number,
  patch: Record<string, string>
) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT staff_meta FROM tblUser WHERE UserId = ? LIMIT 1`,
    [userID]
  );
  const raw = (rows[0]?.staff_meta as string | null) ?? '';
  const meta = parseStaffMeta(raw);
  const employee = { ...((meta.employee as Record<string, string> | undefined) ?? {}), ...patch };
  const encoded = `${META_START}\n${JSON.stringify({ ...meta, employee })}\n${META_END}`;
  const start = raw.indexOf(META_START);
  const end = raw.indexOf(META_END);
  const next =
    start >= 0 && end > start
      ? `${raw.slice(0, start)}${encoded}${raw.slice(end + META_END.length)}`
      : encoded;
  await conn.query(`UPDATE tblUser SET staff_meta = ? WHERE UserId = ?`, [next, userID]);
}

/*
 * This function is used to define the upsertHrProfileColumn type.
*/
async function upsertHrProfileColumn(
  conn: DbConnection,
  userID: number,
  column: 'bankDetails' | 'payrollDetails' | 'benefitDetails',
  value: Record<string, unknown>,
  actorId: number | null
) {
  await conn.query(
    `INSERT INTO tblUserHrProfile (userID, ${column}, updatedBy) VALUES (?, CAST(? AS JSON), ?)
     ON DUPLICATE KEY UPDATE ${column} = VALUES(${column}), updatedBy = VALUES(updatedBy)`,
    [userID, JSON.stringify(value), actorId]
  );
}

/*
 * This function is used to define the ensureOfficialRow type.
*/
async function ensureOfficialRow(conn: DbConnection, userID: number, fullName: string | null) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT userOfficialDetailsID FROM tblUserOfficialDetails WHERE userID = ? LIMIT 1`,
    [userID]
  );
  if (!rows[0]) {
    await conn.query(
      `INSERT INTO tblUserOfficialDetails (userID, employeeName, employeeStatus) VALUES (?, ?, 'Active')`,
      [userID, fullName]
    );
  }
}

/*
 * This function is used to define the loadHrProfile type.
*/
async function loadHrProfile(userID: number) {
  const employee = await loadEmployee(userID);
  if (!employee) return null;

  const [kycRows] = await pool.query<RowDataPacket[]>(
    `SELECT panNumber, aadhaarNumber FROM tblUserKycDetails WHERE userID = ? LIMIT 1`,
    [userID]
  );
  const [profileRows] = await pool.query<RowDataPacket[]>(
    `SELECT bankDetails, payrollDetails, benefitDetails, updatedAt FROM tblUserHrProfile WHERE userID = ? LIMIT 1`,
    [userID]
  );
  const [branchRows] = await pool.query<RowDataPacket[]>(
    `SELECT b.branchName FROM tblUser u LEFT JOIN tblBranch b ON b.branchID = u.branchID WHERE u.UserId = ? LIMIT 1`,
    [userID]
  );
  const [managerRows] = await pool.query<RowDataPacket[]>(
    `SELECT UserId AS userID, FullName AS fullName, employeeCode
     FROM tblUser
     WHERE Role = 'Employee' AND isPublish = 1 AND IsActive = 1 AND UserId <> ?
     ORDER BY FullName ASC LIMIT 500`,
    [userID]
  );

  const profile = profileRows[0];
  const meta = parseStaffMeta(employee.personal.staffMeta as string | null);
  const metaEmployee = (meta.employee as Record<string, string> | undefined) ?? {};
  const official = (employee.official ?? {}) as Record<string, unknown>;

  return {
    ...employee,
    official: {
      ...official,
      joiningDate: toIso(official.joiningDate) ?? toIso(metaEmployee.dateOfJoining),
      confirmationDate: toIso(official.confirmationDate),
      salaryEffectiveDate: toIso(official.salaryEffectiveDate),
      department: official.department ?? metaEmployee.department ?? null,
      designation: official.designation ?? metaEmployee.designation ?? null,
      companyName: official.companyName ?? metaEmployee.organization ?? null,
      retirementDate: toIso(metaEmployee.retirementDate),
    },
    experience: (employee.experience as RowDataPacket[]).map((row) => ({
      ...row,
      joiningDate: toIso(row.joiningDate),
      relievingDate: toIso(row.relievingDate),
    })),
    kycValues: {
      panNumber: kycRows[0]?.panNumber ?? metaEmployee.itPan ?? null,
      aadhaarOnFile: Boolean(kycRows[0]?.aadhaarNumber),
    },
    documents: (employee.documents as RowDataPacket[]).map((row) => ({
      ...row,
      uploadDate: toIso(row.uploadDate),
      expiryDate: toIso(row.expiryDate),
    })),
    branchName: branchRows[0]?.branchName ?? null,
    pfNumber: metaEmployee.pfNumber || official.rolePermissions || null,
    bank: jsonColumn(profile?.bankDetails),
    payroll: jsonColumn(profile?.payrollDetails),
    benefits: jsonColumn(profile?.benefitDetails),
    profileUpdatedAt: profile?.updatedAt ?? null,
    managers: managerRows.map((row) => ({
      userID: Number(row.userID),
      fullName: row.fullName,
      employeeCode: row.employeeCode,
    })),
  };
}

router.get('/:userID/hr-profile', async (request, response) => {
  const userID = parseUserIdParam(request.params.userID);
  const profile = await loadHrProfile(userID);
  if (!profile) throw AppError.notFound('Employee not found.');
  sendSuccess(response, profile);
});

router.put('/:userID/hr-profile/:section', async (request, response) => {
  const userID = parseUserIdParam(request.params.userID);
  const section = String(request.params.section) as HrSection;
  if (!HR_SECTIONS.includes(section)) {
    throw AppError.notFound('Unknown HR profile section.');
  }
  const body = (request.body && typeof request.body === 'object' ? request.body : {}) as Record<string, unknown>;
  const user = await assertEmployeeExists(userID);
  const actorId = request.user?.userId ?? null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (section === 'experience') {
      const isFresher = body.isFresher === true;
      const items = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
      const rows = isFresher ? [] : items.filter((item) => strParam(item.previousCompanyName));
      for (const [index, item] of rows.entries()) {
        const joining = optionalDate(item.joiningDate, `Experience ${index + 1} joining date`);
        const relieving = optionalDate(item.relievingDate, `Experience ${index + 1} relieving date`);
        if (joining && relieving && joining > relieving) {
          throw AppError.validation(`Experience ${index + 1}: relieving date is before joining date.`);
        }
      }
      await conn.query(`DELETE FROM tblUserExperienceDetails WHERE userID = ?`, [userID]);
      if (isFresher) {
        await conn.query(
          `INSERT INTO tblUserExperienceDetails (userID, isFresher, sortOrder) VALUES (?, 1, 0)`,
          [userID]
        );
      }
      for (const [index, item] of rows.entries()) {
        await conn.query(
          `INSERT INTO tblUserExperienceDetails (
             userID, isFresher, previousCompanyName, previousDesignation, previousDepartment,
             employmentType, joiningDate, relievingDate, previousSalary, lastDrawnSalary,
             totalExperience, reasonForLeaving, previousCompanyHrName, previousCompanyContact,
             experienceLetterFile, relievingLetterFile, sortOrder
           ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            userID,
            strParam(item.previousCompanyName),
            emptyToNull(strParam(item.previousDesignation)),
            emptyToNull(strParam(item.previousDepartment)),
            emptyToNull(strParam(item.employmentType)),
            emptyToNull(strParam(item.joiningDate)),
            emptyToNull(strParam(item.relievingDate)),
            numOrNull(item.previousSalary),
            numOrNull(item.lastDrawnSalary),
            emptyToNull(strParam(item.totalExperience)),
            emptyToNull(strParam(item.reasonForLeaving)),
            emptyToNull(strParam(item.previousCompanyHrName)),
            emptyToNull(strParam(item.previousCompanyContact)),
            emptyToNull(item.experienceLetterFile),
            emptyToNull(item.relievingLetterFile),
            index,
          ]
        );
      }
    }

    if (section === 'kyc') {
      const panNumber = strParam(body.panNumber).toUpperCase();
      const aadhaarDigits = strParam(body.aadhaarNumber).replace(/\D/g, '');
      if (panNumber && !PAN_PATTERN.test(panNumber)) {
        throw AppError.validation('PAN must look like ABCDE1234F.');
      }
      if (aadhaarDigits && aadhaarDigits.length !== 12) {
        throw AppError.validation('Aadhaar number must be 12 digits.');
      }
      const aadhaarStatus = VERIFICATION_STATUSES.includes(strParam(body.aadhaarVerificationStatus))
        ? strParam(body.aadhaarVerificationStatus)
        : 'Pending';
      const panStatus = VERIFICATION_STATUSES.includes(strParam(body.panVerificationStatus))
        ? strParam(body.panVerificationStatus)
        : 'Pending';
      const anyVerified = aadhaarStatus === 'Verified' || panStatus === 'Verified';
      const verifiedDate = optionalDate(body.kycVerifiedDate, 'KYC verified date');

      const [existing] = await conn.query<RowDataPacket[]>(
        `SELECT userKycDetailsID FROM tblUserKycDetails WHERE userID = ? LIMIT 1`,
        [userID]
      );
      const values = [
        emptyToNull(panNumber),
        emptyToNull(strParam(body.voterId).toUpperCase()),
        emptyToNull(strParam(body.passportNumber).toUpperCase()),
        emptyToNull(strParam(body.drivingLicenceNumber).toUpperCase()),
        aadhaarStatus,
        panStatus,
        anyVerified ? actorId : null,
        anyVerified ? verifiedDate ?? new Date().toISOString().slice(0, 10) : null,
      ];
      if (existing[0]) {
        await conn.query(
          `UPDATE tblUserKycDetails SET
             panNumber = ?, voterId = ?, passportNumber = ?, drivingLicenceNumber = ?,
             aadhaarVerificationStatus = ?, panVerificationStatus = ?, kycVerifiedBy = ?, kycVerifiedDate = ?
           WHERE userID = ?`,
          [...values, userID]
        );
      } else {
        await conn.query(
          `INSERT INTO tblUserKycDetails (
             panNumber, voterId, passportNumber, drivingLicenceNumber,
             aadhaarVerificationStatus, panVerificationStatus, kycVerifiedBy, kycVerifiedDate, userID
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [...values, userID]
        );
      }
      if (aadhaarDigits) {
        await conn.query(`UPDATE tblUserKycDetails SET aadhaarNumber = ? WHERE userID = ?`, [
          aadhaarDigits,
          userID,
        ]);
      }
      await patchStaffMetaEmployee(conn, userID, { itPan: panNumber });
    }

    if (section === 'bank') {
      const accountNumber = strParam(body.accountNumber).replace(/\s/g, '');
      const confirmAccountNumber = strParam(body.confirmAccountNumber).replace(/\s/g, '');
      const ifscCode = strParam(body.ifscCode).toUpperCase();
      if (accountNumber && !/^\d{6,18}$/.test(accountNumber)) {
        throw AppError.validation('Account number must be 6 to 18 digits.');
      }
      if (accountNumber && confirmAccountNumber && accountNumber !== confirmAccountNumber) {
        throw AppError.validation('Account numbers do not match.');
      }
      if (ifscCode && !IFSC_PATTERN.test(ifscCode)) {
        throw AppError.validation('IFSC must look like SBIN0001234.');
      }
      if (accountNumber && (!ifscCode || !strParam(body.bankName))) {
        throw AppError.validation('Bank name and IFSC are required with an account number.');
      }
      await upsertHrProfileColumn(
        conn,
        userID,
        'bankDetails',
        {
          accountHolderName: strParam(body.accountHolderName),
          bankName: strParam(body.bankName),
          branchName: strParam(body.branchName),
          accountNumber,
          ifscCode,
          accountType: strParam(body.accountType),
          upiId: strParam(body.upiId),
          isSalaryAccount: body.isSalaryAccount !== false,
        },
        actorId
      );
    }

    if (section === 'office') {
      const joiningDate = optionalDate(body.joiningDate, 'Joining date');
      const confirmationDate = optionalDate(body.confirmationDate, 'Confirmation date');
      const retirementDate = optionalDate(body.retirementDate, 'Retirement date');
      if (joiningDate && confirmationDate && confirmationDate < joiningDate) {
        throw AppError.validation('Confirmation date cannot be before the joining date.');
      }
      if (joiningDate && retirementDate && retirementDate <= joiningDate) {
        throw AppError.validation('Retirement date must be after the joining date.');
      }
      const status = ['Active', 'Inactive', 'On Notice', 'Resigned', 'Terminated'].includes(
        strParam(body.employeeStatus)
      )
        ? strParam(body.employeeStatus)
        : 'Active';
      const reportingManagerID = intOrNull(body.reportingManagerID);
      if (reportingManagerID === userID) {
        throw AppError.validation('An employee cannot report to themselves.');
      }
      const branchID = intOrNull(body.branchID);
      let branchName: string | null = null;
      if (branchID) {
        const [branchRows] = await conn.query<RowDataPacket[]>(
          `SELECT branchName FROM tblBranch WHERE branchID = ? LIMIT 1`,
          [branchID]
        );
        if (!branchRows[0]) throw AppError.validation('Selected branch was not found.');
        branchName = String(branchRows[0].branchName);
      }

      await ensureOfficialRow(conn, userID, user.FullName ?? null);
      await conn.query(
        `UPDATE tblUserOfficialDetails SET
           companyName = ?, branch = ?, department = ?, designation = ?, reportingManagerID = ?,
           employmentType = ?, joiningDate = ?, probationPeriod = ?, confirmationDate = ?,
           workLocation = ?, shiftName = ?, weeklyOff = ?, employeeStatus = ?
         WHERE userID = ?`,
        [
          emptyToNull(strParam(body.companyName)),
          branchName,
          emptyToNull(strParam(body.department)),
          emptyToNull(strParam(body.designation)),
          reportingManagerID,
          emptyToNull(strParam(body.employmentType)),
          joiningDate,
          intOrNull(body.probationPeriod),
          confirmationDate,
          emptyToNull(strParam(body.workLocation)),
          emptyToNull(strParam(body.shiftName)),
          emptyToNull(strParam(body.weeklyOff)),
          status,
          userID,
        ]
      );
      await conn.query(`UPDATE tblUser SET branchID = ?, IsActive = ? WHERE UserId = ?`, [
        branchID,
        status === 'Active' || status === 'On Notice' ? 1 : 0,
        userID,
      ]);
      await patchStaffMetaEmployee(conn, userID, {
        organization: strParam(body.companyName),
        department: strParam(body.department),
        designation: strParam(body.designation),
        dateOfJoining: joiningDate ?? '',
        retirementDate: retirementDate ?? '',
      });
    }

    if (section === 'payroll') {
      const basic = money2(body.basicSalary);
      const hra = money2(body.hra);
      const da = money2(body.da);
      const otherAllowance = money2(body.otherAllowance);
      const pf = money2(body.pfDeduction);
      const esi = money2(body.esiDeduction);
      const professionalTax = money2(body.professionalTax);
      const tds = money2(body.tds);
      const otherDeductions = money2(body.otherDeductions);
      const amounts = [basic, hra, da, otherAllowance, pf, esi, professionalTax, tds, otherDeductions];
      if (amounts.some((amount) => amount < 0)) {
        throw AppError.validation('Salary amounts cannot be negative.');
      }
      const gross = basic + hra + da + otherAllowance;
      const totalDeductions = pf + esi + professionalTax + tds + otherDeductions;
      if (totalDeductions > gross) {
        throw AppError.validation('Total deductions cannot exceed the gross salary.');
      }
      const net = Math.round((gross - totalDeductions) * 100) / 100;
      const pfNumber = strParam(body.pfNumber).toUpperCase();
      const effectiveDate = optionalDate(body.salaryEffectiveDate, 'Salary effective date');

      await ensureOfficialRow(conn, userID, user.FullName ?? null);
      await conn.query(
        `UPDATE tblUserOfficialDetails SET
           basicSalary = ?, hra = ?, allowances = ?, grossSalary = ?, pfDeduction = ?, esiDeduction = ?,
           otherDeductions = ?, netSalary = ?, salaryPaymentMode = ?, salaryEffectiveDate = ?, rolePermissions = ?
         WHERE userID = ?`,
        [
          basic,
          hra,
          da + otherAllowance,
          gross,
          pf,
          esi,
          professionalTax + tds + otherDeductions,
          net,
          emptyToNull(strParam(body.salaryPaymentMode)),
          effectiveDate,
          emptyToNull(pfNumber),
          userID,
        ]
      );
      await upsertHrProfileColumn(
        conn,
        userID,
        'payrollDetails',
        {
          da,
          otherAllowance,
          professionalTax,
          tds,
          otherDeductions,
          pfApplicable: body.pfApplicable === true,
          esiApplicable: body.esiApplicable === true,
          pfNumber,
          uanNumber: strParam(body.uanNumber),
          esiNumber: strParam(body.esiNumber),
          payCycle: strParam(body.payCycle) || 'Monthly',
          annualCtc: Math.round(gross * 12 * 100) / 100,
        },
        actorId
      );
      await patchStaffMetaEmployee(conn, userID, {
        pfNumber,
        basicSalary: String(basic),
        hra: String(hra),
        da: String(da),
        othersAllowance: String(otherAllowance),
        deductions: String(totalDeductions),
        netSalary: String(net),
      });
    }

    if (section === 'benefits') {
      const policies = Array.isArray(body.policies)
        ? (body.policies as Array<Record<string, unknown>>).map((policy) => ({
            name: strParam(policy.name),
            acknowledged: policy.acknowledged === true,
            acknowledgedOn: policy.acknowledged === true ? optionalDate(policy.acknowledgedOn, 'Policy date') : null,
          }))
        : [];
      await upsertHrProfileColumn(
        conn,
        userID,
        'benefitDetails',
        {
          benefits: Array.isArray(body.benefits) ? body.benefits.map(String) : [],
          insuranceProvider: strParam(body.insuranceProvider),
          policyNumber: strParam(body.policyNumber),
          sumInsured: money2(body.sumInsured),
          insuranceValidTill: optionalDate(body.insuranceValidTill, 'Insurance valid till'),
          nomineeName: strParam(body.nomineeName),
          nomineeRelation: strParam(body.nomineeRelation),
          casualLeave: money2(body.casualLeave),
          sickLeave: money2(body.sickLeave),
          earnedLeave: money2(body.earnedLeave),
          policies: policies.filter((policy) => policy.name),
          dataConsent: body.dataConsent === true,
          remarks: strParam(body.remarks),
        },
        actorId
      );
    }

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  sendSuccess(response, await loadHrProfile(userID), 'Details saved successfully');
});

router.post('/:userID/documents', upload.single('file'), async (request, response) => {
  const userID = parseUserIdParam(request.params.userID);
  await assertEmployeeExists(userID);
  const documentType = strParam(request.body.documentType);
  const documentName = strParam(request.body.documentName) || documentType;
  if (!documentName) throw AppError.validation('Document type is required.');
  if (!request.file) throw AppError.validation('Choose a file to upload.');
  const expiryDate = optionalDate(request.body.expiryDate, 'Expiry date');

  await pool.query(
    `INSERT INTO tblUserDocumentDetails (
       userID, documentName, documentType, documentNumber, filePath, uploadDate, expiryDate, verificationStatus, remarks
     ) VALUES (?, ?, ?, ?, ?, CURDATE(), ?, 'Pending', ?)`,
    [
      userID,
      documentName,
      emptyToNull(documentType),
      emptyToNull(strParam(request.body.documentNumber)),
      `/uploads/employees/${request.file.filename}`,
      expiryDate,
      emptyToNull(strParam(request.body.remarks)),
    ]
  );
  sendSuccess(response, await loadHrProfile(userID), 'Document uploaded');
});

router.patch('/:userID/documents/:documentId', async (request, response) => {
  const userID = parseUserIdParam(request.params.userID);
  const documentId = parseUserIdParam(request.params.documentId);
  const status = strParam(request.body?.verificationStatus);
  if (!VERIFICATION_STATUSES.includes(status)) {
    throw AppError.validation('Choose Pending, Verified or Rejected.');
  }
  const [result] = await pool.query<ResultSetHeader>(
    `UPDATE tblUserDocumentDetails SET verificationStatus = ?, verifiedBy = ?, remarks = COALESCE(?, remarks)
     WHERE userDocumentDetailsID = ? AND userID = ?`,
    [
      status,
      status === 'Pending' ? null : request.user?.userId ?? null,
      emptyToNull(strParam(request.body?.remarks)),
      documentId,
      userID,
    ]
  );
  if (result.affectedRows === 0) throw AppError.notFound('Document not found.');
  sendSuccess(response, await loadHrProfile(userID), `Document marked ${status}`);
});

router.delete('/:userID/documents/:documentId', async (request, response) => {
  const userID = parseUserIdParam(request.params.userID);
  const documentId = parseUserIdParam(request.params.documentId);
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT filePath FROM tblUserDocumentDetails WHERE userDocumentDetailsID = ? AND userID = ? LIMIT 1`,
    [documentId, userID]
  );
  if (!rows[0]) throw AppError.notFound('Document not found.');
  await pool.query(`DELETE FROM tblUserDocumentDetails WHERE userDocumentDetailsID = ?`, [documentId]);
  const filePath = String(rows[0].filePath ?? '');
  if (filePath.startsWith('/uploads/employees/')) {
    const absolute = path.join(uploadsRoot, path.basename(filePath));
    fs.promises.unlink(absolute).catch(() => undefined);
  }
  sendSuccess(response, await loadHrProfile(userID), 'Document deleted');
});

router.get('/:userID', async (request, response, next) => {
  try {
    const userID = Number(request.params.userID);
    if (!Number.isInteger(userID) || userID < 1) {
      throw AppError.invalid('Invalid userID.');
    }
    const employee = await loadEmployee(userID);
    if (!employee) {
      throw AppError.notFound('Employee not found.');
    }
    sendSuccess(response, employee);
  } catch (error) {
    next(error);
  }
});

router.post('/', upload.any(), async (request, response) => {
  const conn = await pool.getConnection();
  try {
    const personal = parseJsonField<Record<string, unknown>>(request.body.personal, {});
    const official = parseJsonField<Record<string, unknown>>(request.body.official, {});
    const education = parseJsonField<Array<Record<string, unknown>>>(request.body.education, []);
    const experience = parseJsonField<Array<Record<string, unknown>>>(request.body.experience, []);
    const kyc = parseJsonField<Record<string, unknown>>(request.body.kyc, {});
    const documents = parseJsonField<Array<Record<string, unknown>>>(request.body.documents, []);

    const firstName = String(personal.firstName ?? '').trim();
    let lastName = String(personal.lastName ?? '').trim();
    if (!firstName) {
      throw AppError.validation('First name is required.');
    }
    if (!lastName) lastName = '.';

    const namePrefix = String(personal.namePrefix ?? '').trim();
    const fullName =
      String(personal.fullName ?? '').trim() ||
      [namePrefix, firstName, String(personal.middleName ?? '').trim(), lastName === '.' ? '' : lastName]
        .filter(Boolean)
        .join(' ');
    const employeeCode = String(personal.employeeCode ?? '').trim() || (await nextEmployeeCode());
    const phoneNumber = String(personal.phoneNumber ?? '').trim();
    await assertPhoneAvailable(phoneNumber);
    const roleId = intOrNull(personal.roleId);
    await assertRoleAvailable(roleId);
    const branchID = intOrNull(personal.branchID ?? official.branchID);
    const staffMeta = emptyToNull(personal.staffMeta ?? official.staffMeta);
    const password = String(personal.password ?? '').trim();
    const emailID = String(personal.emailID ?? '').trim();
    const loginUsername =
      String(official.loginUsername ?? personal.userName ?? '').trim() ||
      employeeCode.toLowerCase();
    const loginEmail = String(official.loginEmail ?? emailID).trim() || null;

    const files = (request.files as Express.Multer.File[] | undefined) ?? [];
    const fileMap = new Map(files.map((file) => [file.fieldname, `/uploads/employees/${file.filename}`]));

    await conn.beginTransaction();

    const [userResult] = await conn.query<ResultSetHeader>(
      `INSERT INTO tblUser (
         UserName, Email, FullName, PhoneNumber, Role, IsActive,
         employeeCode, employeePhoto, firstName, middleName, lastName,
         fatherName, motherName, dateOfBirth, gender, maritalStatus, bloodGroup,
         alternatePhoneNumber, emailID, personalEmailID,
         addressLine1, addressLine2, country, state, district, city, pincode,
         emergencyContactName, emergencyContactNumber, relationship,
         branchID, staff_meta
       ) VALUES (?, ?, ?, ?, 'Employee', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        loginUsername,
        loginEmail,
        fullName,
        emptyToNull(phoneNumber),
        employeeCode,
        fileMap.get('employeePhoto') ?? emptyToNull(personal.employeePhoto),
        firstName,
        emptyToNull(personal.middleName),
        lastName,
        emptyToNull(personal.fatherName),
        emptyToNull(personal.motherName),
        emptyToNull(personal.dateOfBirth),
        emptyToNull(personal.gender),
        emptyToNull(personal.maritalStatus),
        emptyToNull(personal.bloodGroup),
        emptyToNull(personal.alternatePhoneNumber),
        emptyToNull(emailID),
        emptyToNull(personal.personalEmailID),
        emptyToNull(personal.addressLine1),
        emptyToNull(personal.addressLine2),
        emptyToNull(personal.country),
        emptyToNull(personal.state),
        emptyToNull(personal.district),
        emptyToNull(personal.city),
        emptyToNull(personal.pincode),
        emptyToNull(personal.emergencyContactName),
        emptyToNull(personal.emergencyContactNumber),
        emptyToNull(personal.relationship),
        branchID,
        staffMeta,
      ]
    );

    const userID = Number(userResult.insertId);
    await upsertUserPassword(conn, userID, password);
    await syncStaffRole(conn, userID, roleId, branchID, request.user?.userId ?? null);

    const basicSalary = numOrNull(official.basicSalary) ?? 0;
    const hra = numOrNull(official.hra) ?? 0;
    const allowances = numOrNull(official.allowances) ?? 0;
    const pfDeduction = numOrNull(official.pfDeduction) ?? 0;
    const esiDeduction = numOrNull(official.esiDeduction) ?? 0;
    const otherDeductions = numOrNull(official.otherDeductions) ?? 0;
    const grossSalary = basicSalary + hra + allowances;
    const netSalary = grossSalary - pfDeduction - esiDeduction - otherDeductions;

    await conn.query(
      `INSERT INTO tblUserOfficialDetails (
         userID, employeeID, employeeName, companyName, branch, department, designation,
         reportingManagerID, employmentType, joiningDate, probationPeriod, confirmationDate,
         workLocation, shiftName, weeklyOff, employeeStatus, loginUsername, loginEmail, rolePermissions,
         basicSalary, hra, allowances, grossSalary, pfDeduction, esiDeduction, otherDeductions,
         netSalary, salaryPaymentMode, salaryEffectiveDate
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userID,
        emptyToNull(official.employeeID) ?? employeeCode,
        fullName,
        emptyToNull(official.companyName),
        emptyToNull(official.branch),
        emptyToNull(official.department),
        emptyToNull(official.designation),
        numOrNull(official.reportingManagerID),
        emptyToNull(official.employmentType),
        emptyToNull(official.joiningDate),
        numOrNull(official.probationPeriod),
        emptyToNull(official.confirmationDate),
        emptyToNull(official.workLocation),
        emptyToNull(official.shiftName),
        emptyToNull(official.weeklyOff),
        emptyToNull(official.employeeStatus) ?? 'Active',
        loginUsername,
        loginEmail,
        emptyToNull(official.rolePermissions),
        basicSalary,
        hra,
        allowances,
        grossSalary,
        pfDeduction,
        esiDeduction,
        otherDeductions,
        netSalary,
        emptyToNull(official.salaryPaymentMode),
        emptyToNull(official.salaryEffectiveDate),
      ]
    );

    for (const [index, item] of education.entries()) {
      await conn.query(
        `INSERT INTO tblUserEducationDetails (
           userID, highestQualification, degreeCourseName, specialization, institutionName,
           universityBoard, yearOfPassing, percentageCgpa, educationType, certificateFile, sortOrder
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userID,
          emptyToNull(item.highestQualification),
          emptyToNull(item.degreeCourseName),
          emptyToNull(item.specialization),
          emptyToNull(item.institutionName),
          emptyToNull(item.universityBoard),
          emptyToNull(item.yearOfPassing),
          numOrNull(item.percentageCgpa),
          emptyToNull(item.educationType),
          fileMap.get(`educationCertificate_${index}`) ?? emptyToNull(item.certificateFile),
          index,
        ]
      );
    }

    for (const [index, item] of experience.entries()) {
      await conn.query(
        `INSERT INTO tblUserExperienceDetails (
           userID, isFresher, previousCompanyName, previousDesignation, previousDepartment,
           employmentType, joiningDate, relievingDate, previousSalary, lastDrawnSalary,
           totalExperience, reasonForLeaving, previousCompanyHrName, previousCompanyContact,
           experienceLetterFile, relievingLetterFile, sortOrder
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userID,
          item.isFresher === true || item.isFresher === 'true' || item.isFresher === 1 ? 1 : 0,
          emptyToNull(item.previousCompanyName),
          emptyToNull(item.previousDesignation),
          emptyToNull(item.previousDepartment),
          emptyToNull(item.employmentType),
          emptyToNull(item.joiningDate),
          emptyToNull(item.relievingDate),
          numOrNull(item.previousSalary),
          numOrNull(item.lastDrawnSalary),
          emptyToNull(item.totalExperience),
          emptyToNull(item.reasonForLeaving),
          emptyToNull(item.previousCompanyHrName),
          emptyToNull(item.previousCompanyContact),
          fileMap.get(`experienceLetter_${index}`) ?? emptyToNull(item.experienceLetterFile),
          fileMap.get(`relievingLetter_${index}`) ?? emptyToNull(item.relievingLetterFile),
          index,
        ]
      );
    }

    await conn.query(
      `INSERT INTO tblUserKycDetails (
         userID, aadhaarNumber, panNumber, voterId, passportNumber, drivingLicenceNumber,
         aadhaarVerificationStatus, panVerificationStatus, kycVerifiedBy, kycVerifiedDate
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userID,
        emptyToNull(kyc.aadhaarNumber),
        emptyToNull(kyc.panNumber),
        emptyToNull(kyc.voterId),
        emptyToNull(kyc.passportNumber),
        emptyToNull(kyc.drivingLicenceNumber),
        emptyToNull(kyc.aadhaarVerificationStatus) ?? 'Pending',
        emptyToNull(kyc.panVerificationStatus) ?? 'Pending',
        numOrNull(kyc.kycVerifiedBy),
        emptyToNull(kyc.kycVerifiedDate),
      ]
    );

    for (const [index, item] of documents.entries()) {
      const documentName = String(item.documentName ?? item.documentType ?? '').trim();
      if (!documentName) continue;
      await conn.query(
        `INSERT INTO tblUserDocumentDetails (
           userID, documentName, documentType, documentNumber, filePath,
           uploadDate, expiryDate, verificationStatus, verifiedBy, remarks
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userID,
          documentName,
          emptyToNull(item.documentType),
          emptyToNull(item.documentNumber),
          fileMap.get(`documentFile_${index}`) ?? emptyToNull(item.filePath),
          emptyToNull(item.uploadDate) ?? new Date().toISOString().slice(0, 10),
          emptyToNull(item.expiryDate),
          emptyToNull(item.verificationStatus) ?? 'Pending',
          numOrNull(item.verifiedBy),
          emptyToNull(item.remarks),
        ]
      );
    }

    await conn.commit();
    const employee = await loadEmployee(userID);
    sendSuccess(response, { userID, employee }, 'Employee created successfully');
  } catch (error: unknown) {
    await conn.rollback();
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      throw AppError.exists('Username or employee code already exists.');
    }
    if (error instanceof AppError) throw error;
    console.error('Employee create error:', error);
    throw AppError.server('Unable to create employee.');
  } finally {
    conn.release();
  }
});

router.put('/:userID', upload.any(), async (request, response) => {
  const userID = Number(request.params.userID);
  if (!Number.isInteger(userID) || userID < 1) {
    throw AppError.invalid('Invalid userID.');
  }

  const conn = await pool.getConnection();
  try {
    const personal = parseJsonField<Record<string, unknown>>(request.body.personal, {});
    const official = parseJsonField<Record<string, unknown>>(request.body.official, {});
    const kyc = parseJsonField<Record<string, unknown>>(request.body.kyc, {});

    const firstName = String(personal.firstName ?? '').trim();
    let lastName = String(personal.lastName ?? '').trim();
    if (!firstName) {
      throw AppError.validation('First name is required.');
    }
    if (!lastName) lastName = '.';

    const namePrefix = String(personal.namePrefix ?? '').trim();
    const fullName =
      String(personal.fullName ?? '').trim() ||
      [namePrefix, firstName, String(personal.middleName ?? '').trim(), lastName === '.' ? '' : lastName]
        .filter(Boolean)
        .join(' ');
    const phoneNumber = String(personal.phoneNumber ?? '').trim();
    await assertPhoneAvailable(phoneNumber, userID);
    const roleId = intOrNull(personal.roleId);
    await assertRoleAvailable(roleId);
    const branchID = intOrNull(personal.branchID ?? official.branchID);
    const staffMeta = emptyToNull(personal.staffMeta ?? official.staffMeta);
    const password = String(personal.password ?? '').trim();
    const emailID = String(personal.emailID ?? '').trim();

    const files = (request.files as Express.Multer.File[] | undefined) ?? [];
    const fileMap = new Map(files.map((file) => [file.fieldname, `/uploads/employees/${file.filename}`]));
    const photo =
      fileMap.get('employeePhoto') ?? emptyToNull(personal.employeePhoto);

    await conn.beginTransaction();

    await conn.query(
      `UPDATE tblUser SET
         Email = COALESCE(?, Email),
         FullName = ?,
         PhoneNumber = ?,
         employeePhoto = COALESCE(?, employeePhoto),
         firstName = ?,
         middleName = ?,
         lastName = ?,
         fatherName = ?,
         dateOfBirth = ?,
         gender = ?,
         alternatePhoneNumber = ?,
         emailID = ?,
         addressLine1 = ?,
         addressLine2 = ?,
         country = ?,
         state = ?,
         district = ?,
         city = ?,
         pincode = ?,
         branchID = ?,
         staff_meta = ?
       WHERE UserId = ? AND Role = 'Employee'`,
      [
        emptyToNull(emailID),
        fullName,
        emptyToNull(phoneNumber),
        photo,
        firstName,
        emptyToNull(personal.middleName),
        lastName,
        emptyToNull(personal.fatherName),
        emptyToNull(personal.dateOfBirth),
        emptyToNull(personal.gender),
        emptyToNull(personal.alternatePhoneNumber),
        emptyToNull(emailID),
        emptyToNull(personal.addressLine1),
        emptyToNull(personal.addressLine2),
        emptyToNull(personal.country),
        emptyToNull(personal.state),
        emptyToNull(personal.district),
        emptyToNull(personal.city),
        emptyToNull(personal.pincode),
        branchID,
        staffMeta,
        userID,
      ]
    );

    const basicSalary = numOrNull(official.basicSalary) ?? 0;
    const hra = numOrNull(official.hra) ?? 0;
    const allowances = numOrNull(official.allowances) ?? 0;
    const pfDeduction = numOrNull(official.pfDeduction) ?? 0;
    const esiDeduction = numOrNull(official.esiDeduction) ?? 0;
    const otherDeductions = numOrNull(official.otherDeductions) ?? 0;
    const grossSalary = basicSalary + hra + allowances;
    const netSalary = grossSalary - pfDeduction - esiDeduction - otherDeductions;

    const [officialRows] = await conn.query<RowDataPacket[]>(
      `SELECT userOfficialDetailsID FROM tblUserOfficialDetails WHERE userID = ? LIMIT 1`,
      [userID]
    );

    const officialPayload = [
      emptyToNull(official.employeeID),
      fullName,
      emptyToNull(official.companyName),
      emptyToNull(official.branch),
      emptyToNull(official.department),
      emptyToNull(official.designation),
      emptyToNull(official.joiningDate),
      emptyToNull(official.employeeStatus) ?? 'Active',
      basicSalary,
      hra,
      allowances,
      grossSalary,
      pfDeduction,
      esiDeduction,
      otherDeductions,
      netSalary,
    ];

    if (officialRows[0]) {
      await conn.query(
        `UPDATE tblUserOfficialDetails SET
           employeeID = COALESCE(?, employeeID),
           employeeName = ?,
           companyName = ?,
           branch = ?,
           department = ?,
           designation = ?,
           joiningDate = ?,
           employeeStatus = ?,
           basicSalary = ?,
           hra = ?,
           allowances = ?,
           grossSalary = ?,
           pfDeduction = ?,
           esiDeduction = ?,
           otherDeductions = ?,
           netSalary = ?
         WHERE userID = ?`,
        [...officialPayload, userID]
      );
    } else {
      await conn.query(
        `INSERT INTO tblUserOfficialDetails (
           userID, employeeID, employeeName, companyName, branch, department, designation,
           joiningDate, employeeStatus, basicSalary, hra, allowances, grossSalary,
           pfDeduction, esiDeduction, otherDeductions, netSalary
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userID, ...officialPayload]
      );
    }

    const panNumber = emptyToNull(kyc.panNumber);
    const [kycRows] = await conn.query<RowDataPacket[]>(
      `SELECT userKycDetailsID FROM tblUserKycDetails WHERE userID = ? LIMIT 1`,
      [userID]
    );
    if (kycRows[0]) {
      await conn.query(`UPDATE tblUserKycDetails SET panNumber = ? WHERE userID = ?`, [
        panNumber,
        userID,
      ]);
    } else {
      await conn.query(
        `INSERT INTO tblUserKycDetails (userID, panNumber, aadhaarVerificationStatus, panVerificationStatus)
         VALUES (?, ?, 'Pending', 'Pending')`,
        [userID, panNumber]
      );
    }

    await upsertUserPassword(conn, userID, password);
    await syncStaffRole(conn, userID, roleId, branchID, request.user?.userId ?? null);
    await conn.commit();
    const employee = await loadEmployee(userID);
    sendSuccess(response, { userID, employee }, 'Employee updated successfully');
  } catch (error: unknown) {
    await conn.rollback();
    if (error instanceof AppError) throw error;
    console.error('Employee update error:', error);
    throw AppError.server('Unable to update employee.');
  } finally {
    conn.release();
  }
});

router.patch('/:userID/activate', async (request, response, next) => {
  try {
    const userID = Number(request.params.userID);
    if (!Number.isInteger(userID) || userID < 1) {
      throw AppError.invalid('Invalid userID.');
    }
    await pool.query(`UPDATE tblUser SET IsActive = 1 WHERE UserId = ? AND Role = 'Employee'`, [
      userID,
    ]);
    await pool.query(
      `UPDATE tblUserOfficialDetails SET employeeStatus = 'Active' WHERE userID = ?`,
      [userID]
    );
    sendSuccess(response, { userID, employeeStatus: 'Active' }, 'Employee activated');
  } catch (error) {
    next(error);
  }
});

router.patch('/:userID/deactivate', async (request, response, next) => {
  try {
    const userID = Number(request.params.userID);
    if (!Number.isInteger(userID) || userID < 1) {
      throw AppError.invalid('Invalid userID.');
    }
    await pool.query(`UPDATE tblUser SET IsActive = 0 WHERE UserId = ? AND Role = 'Employee'`, [
      userID,
    ]);
    await pool.query(
      `UPDATE tblUserOfficialDetails SET employeeStatus = 'Inactive' WHERE userID = ?`,
      [userID]
    );
    sendSuccess(response, { userID, employeeStatus: 'Inactive' }, 'Employee deactivated');
  } catch (error) {
    next(error);
  }
});

router.delete('/:userID', async (request, response, next) => {
  try {
    const userID = Number(request.params.userID);
    if (!Number.isInteger(userID) || userID < 1) {
      throw AppError.invalid('Invalid userID.');
    }

    const [issued] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblStaffTRBookIssue
       WHERE allotted_to_user_id = ? AND isPublish = 1 AND status = 'Active'`,
      [userID]
    );
    if (Number(issued[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'This staff member has TR books issued. Delete or reassign those TR book issues first.'
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblUser SET isPublish = 0, IsActive = 0, updatedBy = ?
       WHERE UserId = ? AND Role = 'Employee' AND isPublish = 1`,
      [request.user?.userId ?? null, userID]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Employee not found or cannot be deleted.');
    }
    await pool.query(
      `UPDATE tblUserOfficialDetails SET employeeStatus = 'Deleted' WHERE userID = ?`,
      [userID]
    );

    sendSuccess(response, { userID }, 'Employee deleted successfully');
  } catch (error) {
    next(error);
  }
});

export default router;
