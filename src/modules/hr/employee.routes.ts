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

const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return value;
};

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

const maskAadhaar = (value: string | null | undefined) => {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (digits.length < 4) return '****';
  return `XXXX-XXXX-${digits.slice(-4)}`;
};

const maskPan = (value: string | null | undefined) => {
  if (!value) return null;
  if (value.length < 4) return '****';
  return `${value.slice(0, 2)}******${value.slice(-2)}`;
};

const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

const META_START = '---STAFF_META---';
const META_END = '---END_STAFF_META---';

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

const activityFromMeta = (meta: Record<string, unknown>) => {
  const flags: string[] = [];
  if (meta.introducedAsMember) flags.push('M');
  if (meta.introducedAsAgent) flags.push('A');
  if (meta.introducedAsGuarantor) flags.push('G');
  if (meta.introducedAsStaff) flags.push('S');
  if (!flags.length && meta.introducedAsAll) return 'M, A, G, S';
  return flags.join(', ') || 'S';
};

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

async function nextEmployeeCode(): Promise<string> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblUser WHERE Role <> 'Admin' OR Role IS NULL`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `EMP${String(next).padStart(4, '0')}`;
}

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
