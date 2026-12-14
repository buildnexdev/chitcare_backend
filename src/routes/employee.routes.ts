/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the employee routes.
 */
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../auth';
import { pool } from '../db';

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
    `SELECT * FROM tblUser WHERE UserId = ? LIMIT 1`,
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
      isActive: Boolean(user.IsActive),
      fullName: user.FullName,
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
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = [`(u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(u.FullName LIKE ? OR u.firstName LIKE ? OR u.lastName LIKE ? OR u.employeeCode LIKE ? OR u.PhoneNumber LIKE ? OR u.Email LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like);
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
         u.PhoneNumber AS phoneNumber,
         u.Email AS email,
         u.IsActive AS isActive,
         o.department,
         o.designation,
         o.employeeStatus,
         o.joiningDate
       FROM tblUser u
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
       WHERE ${where}
       ORDER BY u.UpdatedAt DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    response.json({
      data: rows,
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    });
  } catch (error) {
    console.error('Employee list error:', error);
    response.status(500).json({ error: 'Unable to load employees.' });
  }
});

router.get('/:userID', async (request, response) => {
  try {
    const userID = Number(request.params.userID);
    if (!Number.isInteger(userID) || userID < 1) {
      response.status(400).json({ error: 'Invalid userID.' });
      return;
    }
    const employee = await loadEmployee(userID);
    if (!employee) {
      response.status(404).json({ error: 'Employee not found.' });
      return;
    }
    response.json(employee);
  } catch (error) {
    console.error('Employee get error:', error);
    response.status(500).json({ error: 'Unable to load employee.' });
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
    const lastName = String(personal.lastName ?? '').trim();
    if (!firstName || !lastName) {
      response.status(400).json({ error: 'First name and last name are required.' });
      return;
    }

    const fullName = [firstName, String(personal.middleName ?? '').trim(), lastName]
      .filter(Boolean)
      .join(' ');
    const employeeCode = String(personal.employeeCode ?? '').trim() || (await nextEmployeeCode());
    const phoneNumber = String(personal.phoneNumber ?? '').trim();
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
         emergencyContactName, emergencyContactNumber, relationship
       ) VALUES (?, ?, ?, ?, 'Employee', 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      ]
    );

    const userID = Number(userResult.insertId);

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
    response.status(201).json({ success: true, userID, employee });
  } catch (error: unknown) {
    await conn.rollback();
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'Username or employee code already exists.' });
      return;
    }
    console.error('Employee create error:', error);
    response.status(500).json({ error: 'Unable to create employee.' });
  } finally {
    conn.release();
  }
});

router.delete('/:userID', async (request, response) => {
  try {
    const userID = Number(request.params.userID);
    if (!Number.isInteger(userID) || userID < 1) {
      response.status(400).json({ error: 'Invalid userID.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `DELETE FROM tblUser WHERE UserId = ? AND Role = 'Employee'`,
      [userID]
    );

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'Employee not found or cannot be deleted.' });
      return;
    }

    response.json({ success: true });
  } catch (error) {
    console.error('Employee delete error:', error);
    response.status(500).json({ error: 'Unable to delete employee.' });
  }
});

export default router;
