/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 23/12/2026
 * @description Staff registration save and fetch against the staff tables.
 */
import { Router, type Request } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();
const uploadsRoot = path.join(process.cwd(), 'uploads', 'staff');
fs.mkdirSync(uploadsRoot, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsRoot),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 8 * 1024 * 1024 },
});

type AddressPayload = {
  addressType?: string;
  doorNo?: string;
  streetName?: string;
  addressLine1?: string;
  city?: string;
  district?: string;
  state?: string;
  country?: string;
  pincode?: string;
  phone?: string;
  mobile?: string;
  fax?: string;
};

type EducationPayload = {
  qualification?: string;
  courseName?: string;
  specialization?: string;
  institutionName?: string;
  universityBoard?: string;
  yearOfPassing?: string;
  percentage?: string;
};

type ExperiencePayload = {
  companyName?: string;
  designation?: string;
  department?: string;
  fromDate?: string;
  toDate?: string;
  totalExperience?: string;
  reasonForLeaving?: string;
};

type DocumentPayload = {
  documentId?: number | null;
  documentName?: string;
  documentType?: string;
  documentNumber?: string;
  filePath?: string;
  remarks?: string;
};

type StaffPayload = {
  staffCode?: string;
  branchId?: number | string;
  roleId?: number | string;
  namePrefix?: string;
  staffName?: string;
  relationType?: string;
  fatherHusbandName?: string;
  gender?: string;
  dateOfBirth?: string;
  age?: string;
  occupation?: string;
  occupationOther?: string;
  mobile?: string;
  alternateMobile?: string;
  email?: string;
  registrationDate?: string;
  department?: string;
  designation?: string;
  dateOfJoining?: string;
  password?: string;
  photoPath?: string;
  signaturePath?: string;
  addresses?: AddressPayload[];
  education?: EducationPayload[];
  experience?: ExperiencePayload[];
  documents?: DocumentPayload[];
};

const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text : null;
};

const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

const dateOnly = (value: unknown) => {
  const text = emptyToNull(value);
  return text ? text.slice(0, 10) : null;
};

const parsePayload = (body: Record<string, unknown>): StaffPayload => {
  if (typeof body.payload === 'string') {
    try {
      return JSON.parse(body.payload) as StaffPayload;
    } catch {
      throw AppError.validation('Staff payload is invalid.');
    }
  }
  return body as StaffPayload;
};

const filePathFor = (files: Express.Multer.File[], field: string) => {
  const file = files.find((item) => item.fieldname === field);
  return file ? `/uploads/staff/${file.filename}` : null;
};

const assertStaff = async (staffId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT staff_id FROM tblStaffDetails WHERE staff_id = ? AND isPublish = 1 LIMIT 1`,
    [staffId]
  );
  if (!rows[0]) throw AppError.notFound('Staff not found.');
};

const loadStaff = async (staffId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       s.staff_id AS staffId,
       s.staff_code AS staffCode,
       s.user_id AS userId,
       s.branch_id AS branchId,
       s.role_id AS roleId,
       s.name_prefix AS namePrefix,
       s.staff_name AS staffName,
       s.relation_type AS relationType,
       s.father_husband_name AS fatherHusbandName,
       s.gender,
       s.date_of_birth AS dateOfBirth,
       s.age,
       s.occupation,
       s.occupation_other AS occupationOther,
       s.mobile,
       s.alternate_mobile AS alternateMobile,
       s.email,
       s.registration_date AS registrationDate,
       s.department,
       s.designation,
       s.date_of_joining AS dateOfJoining,
       s.photo_path AS photoPath,
       s.signature_path AS signaturePath,
       s.status,
       b.branchName,
       r.roleName
     FROM tblStaffDetails s
     LEFT JOIN tblBranch b ON b.branchID = s.branch_id
     LEFT JOIN tblRole r ON r.roleID = s.role_id
     WHERE s.staff_id = ? AND s.isPublish = 1
     LIMIT 1`,
    [staffId]
  );
  const staff = rows[0];
  if (!staff) throw AppError.notFound('Staff not found.');

  const [addresses] = await pool.query<RowDataPacket[]>(
    `SELECT address_type AS addressType, door_no AS doorNo, street_name AS streetName,
            address_line1 AS addressLine1, city, district, state, country, pincode, phone, mobile, fax
     FROM tblStaffAdress
     WHERE staff_id = ? AND isPublish = 1`,
    [staffId]
  );
  const [education] = await pool.query<RowDataPacket[]>(
    `SELECT education_id AS educationId, qualification, course_name AS courseName,
            specialization, institution_name AS institutionName, university_board AS universityBoard,
            year_of_passing AS yearOfPassing, percentage
     FROM tblStaffEduction
     WHERE staff_id = ? AND isPublish = 1
     ORDER BY education_id ASC`,
    [staffId]
  );
  const [experience] = await pool.query<RowDataPacket[]>(
    `SELECT experience_id AS experienceId, company_name AS companyName, designation, department,
            from_date AS fromDate, to_date AS toDate, total_experience AS totalExperience,
            reason_for_leaving AS reasonForLeaving
     FROM tblStaffExperince
     WHERE staff_id = ? AND isPublish = 1
     ORDER BY experience_id ASC`,
    [staffId]
  );
  const [documents] = await pool.query<RowDataPacket[]>(
    `SELECT document_id AS documentId, document_name AS documentName, document_type AS documentType,
            document_number AS documentNumber, file_path AS filePath, upload_date AS uploadDate, remarks
     FROM tblStaffDocuments
     WHERE staff_id = ? AND isPublish = 1
     ORDER BY document_id ASC`,
    [staffId]
  );

  return { ...staff, addresses, education, experience, documents };
};

const validateStaff = (payload: StaffPayload) => {
  const staffName = emptyToNull(payload.staffName);
  const branchId = intOrNull(payload.branchId);
  const roleId = intOrNull(payload.roleId);
  const mobile = emptyToNull(payload.mobile);
  if (!staffName) throw AppError.validation('Staff name is required.');
  if (!branchId) throw AppError.validation('Branch is required.');
  if (!roleId) throw AppError.validation('Role is required.');
  if (!mobile || !/^[6-9]\d{9}$/.test(mobile)) {
    throw AppError.validation('Enter a valid 10-digit mobile number.');
  }
  const password = emptyToNull(payload.password);
  if (password && password.length < 6) {
    throw AppError.validation('Password must be at least 6 characters.');
  }
  return { staffName, branchId, roleId, mobile, password };
};

const syncLoginUser = async (
  conn: PoolConnection,
  staffId: number,
  payload: StaffPayload,
  staffCode: string,
  password: string | null,
  actorId: number | null
) => {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT user_id AS userId FROM tblStaffDetails WHERE staff_id = ? LIMIT 1`,
    [staffId]
  );
  let userId = intOrNull(rows[0]?.userId);
  if (!password && !userId) return;

  const fullName = [emptyToNull(payload.namePrefix), emptyToNull(payload.staffName)].filter(Boolean).join(' ');
  const email = emptyToNull(payload.email);
  const mobile = emptyToNull(payload.mobile);
  const branchId = intOrNull(payload.branchId);

  if (!userId) {
    const username = staffCode.toLowerCase();
    const [taken] = await conn.query<RowDataPacket[]>(
      `SELECT UserId FROM tblUser WHERE UserName = ? LIMIT 1`,
      [username]
    );
    if (taken[0]) throw AppError.validation('A login already exists for this staff code.');
    const hash = await bcrypt.hash(password as string, 10);
    const [created] = await conn.query<ResultSetHeader>(
      `INSERT INTO tblUser (
         UserName, Email, FullName, PhoneNumber, Role, IsActive, employeeCode,
         firstName, fatherName, dateOfBirth, gender, alternatePhoneNumber, emailID,
         branchID, isPublish, createdBy
       ) VALUES (?, ?, ?, ?, 'Employee', 1, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        username,
        email,
        fullName,
        mobile,
        staffCode,
        emptyToNull(payload.staffName),
        emptyToNull(payload.fatherHusbandName),
        dateOnly(payload.dateOfBirth),
        emptyToNull(payload.gender),
        emptyToNull(payload.alternateMobile),
        email,
        branchId,
        actorId,
      ]
    );
    userId = created.insertId;
    await conn.query(`UPDATE tblStaffDetails SET user_id = ? WHERE staff_id = ?`, [userId, staffId]);
    await conn.query(
      `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
      [userId, hash]
    );
  } else {
    await conn.query(
      `UPDATE tblUser
       SET FullName = ?, PhoneNumber = ?, Email = COALESCE(?, Email), emailID = COALESCE(?, emailID),
           firstName = ?, fatherName = ?, dateOfBirth = ?, gender = ?, alternatePhoneNumber = ?,
           branchID = ?, employeeCode = ?, IsActive = 1
       WHERE UserId = ? AND Role = 'Employee'`,
      [
        fullName,
        mobile,
        email,
        email,
        emptyToNull(payload.staffName),
        emptyToNull(payload.fatherHusbandName),
        dateOnly(payload.dateOfBirth),
        emptyToNull(payload.gender),
        emptyToNull(payload.alternateMobile),
        branchId,
        staffCode,
        userId,
      ]
    );
    if (password) {
      const hash = await bcrypt.hash(password, 10);
      await conn.query(`UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ?`, [userId]);
      await conn.query(
        `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
        [userId, hash]
      );
    }
  }

  const roleId = intOrNull(payload.roleId);
  if (userId && roleId) {
    await conn.query(
      `UPDATE tblUserRoleAssignment SET status = 'Inactive', isPublish = 0 WHERE user_id = ?`,
      [userId]
    );
    await conn.query(
      `INSERT INTO tblUserRoleAssignment (user_id, role_id, branch_id, effective_from, status, created_by)
       VALUES (?, ?, ?, CURDATE(), 'Active', ?)`,
      [userId, roleId, branchId, actorId]
    );
  }
};

const saveChildren = async (
  conn: PoolConnection,
  staffId: number,
  payload: StaffPayload,
  files: Express.Multer.File[],
  branchId: number,
  actorId: number | null
) => {
  await conn.query(`UPDATE tblStaffAdress SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
  const addresses = payload.addresses?.length
    ? payload.addresses
    : [{ addressType: 'Residential' }, { addressType: 'Office' }, { addressType: 'Correspondence' }];
  for (const address of addresses) {
    const addressType = emptyToNull(address.addressType) || 'Residential';
    await conn.query(
      `INSERT INTO tblStaffAdress (
         staff_id, address_type, door_no, street_name, address_line1, city, district, state,
         country, pincode, phone, mobile, fax, createdBy, branchId
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         door_no = VALUES(door_no), street_name = VALUES(street_name), address_line1 = VALUES(address_line1),
         city = VALUES(city), district = VALUES(district), state = VALUES(state), country = VALUES(country),
         pincode = VALUES(pincode), phone = VALUES(phone), mobile = VALUES(mobile), fax = VALUES(fax),
         isPublish = 1, isActive = 1, updatedBy = VALUES(createdBy)`,
      [
        staffId,
        addressType,
        emptyToNull(address.doorNo),
        emptyToNull(address.streetName),
        emptyToNull(address.addressLine1),
        emptyToNull(address.city),
        emptyToNull(address.district),
        emptyToNull(address.state),
        emptyToNull(address.country),
        emptyToNull(address.pincode),
        emptyToNull(address.phone),
        emptyToNull(address.mobile),
        emptyToNull(address.fax),
        actorId,
        branchId,
      ]
    );
  }

  await conn.query(`UPDATE tblStaffEduction SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
  for (const row of payload.education ?? []) {
    if (!emptyToNull(row.qualification) && !emptyToNull(row.courseName) && !emptyToNull(row.institutionName)) {
      continue;
    }
    await conn.query(
      `INSERT INTO tblStaffEduction (
         staff_id, qualification, course_name, specialization, institution_name,
         university_board, year_of_passing, percentage, createdBy, branchId
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        staffId,
        emptyToNull(row.qualification),
        emptyToNull(row.courseName),
        emptyToNull(row.specialization),
        emptyToNull(row.institutionName),
        emptyToNull(row.universityBoard),
        emptyToNull(row.yearOfPassing),
        emptyToNull(row.percentage),
        actorId,
        branchId,
      ]
    );
  }

  await conn.query(`UPDATE tblStaffExperince SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
  for (const row of payload.experience ?? []) {
    if (!emptyToNull(row.companyName) && !emptyToNull(row.designation)) continue;
    await conn.query(
      `INSERT INTO tblStaffExperince (
         staff_id, company_name, designation, department, from_date, to_date,
         total_experience, reason_for_leaving, createdBy, branchId
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        staffId,
        emptyToNull(row.companyName),
        emptyToNull(row.designation),
        emptyToNull(row.department),
        dateOnly(row.fromDate),
        dateOnly(row.toDate),
        emptyToNull(row.totalExperience),
        emptyToNull(row.reasonForLeaving),
        actorId,
        branchId,
      ]
    );
  }

  const keptIds: number[] = [];
  for (const [index, row] of (payload.documents ?? []).entries()) {
    const documentName = emptyToNull(row.documentName) || emptyToNull(row.documentType);
    if (!documentName) continue;
    const uploaded = filePathFor(files, `document_${index}`);
    const filePath = uploaded || emptyToNull(row.filePath);
    const documentId = intOrNull(row.documentId);
    if (documentId) {
      await conn.query(
        `UPDATE tblStaffDocuments
         SET document_name = ?, document_type = ?, document_number = ?, file_path = COALESCE(?, file_path),
             remarks = ?, isPublish = 1, isActive = 1, updatedBy = ?
         WHERE document_id = ? AND staff_id = ?`,
        [
          documentName,
          emptyToNull(row.documentType),
          emptyToNull(row.documentNumber),
          filePath,
          emptyToNull(row.remarks),
          actorId,
          documentId,
          staffId,
        ]
      );
      keptIds.push(documentId);
    } else {
      const [inserted] = await conn.query<ResultSetHeader>(
        `INSERT INTO tblStaffDocuments (
           staff_id, document_name, document_type, document_number, file_path, upload_date, remarks, createdBy, branchId
         ) VALUES (?, ?, ?, ?, ?, CURDATE(), ?, ?, ?)`,
        [
          staffId,
          documentName,
          emptyToNull(row.documentType),
          emptyToNull(row.documentNumber),
          filePath,
          emptyToNull(row.remarks),
          actorId,
          branchId,
        ]
      );
      keptIds.push(inserted.insertId);
    }
  }
  if (keptIds.length) {
    await conn.query(
      `UPDATE tblStaffDocuments SET isPublish = 0 WHERE staff_id = ? AND document_id NOT IN (${keptIds.map(() => '?').join(',')})`,
      [staffId, ...keptIds]
    );
  } else {
    await conn.query(`UPDATE tblStaffDocuments SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
  }
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const joiningDateFrom =
      typeof request.query.joiningDateFrom === 'string' ? request.query.joiningDateFrom.trim() : '';
    const joiningDateTo =
      typeof request.query.joiningDateTo === 'string' ? request.query.joiningDateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 25) || 25));
    const offset = (page - 1) * pageSize;

    const filters = ['s.isPublish = 1'];
    const params: Array<string | number> = [];
    if (search) {
      filters.push(
        `(s.staff_name LIKE ? OR s.staff_code LIKE ? OR s.mobile LIKE ? OR s.father_husband_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (branchId) {
      filters.push('s.branch_id = ?');
      params.push(branchId);
    }
    if (status) {
      filters.push('s.status = ?');
      params.push(status);
    }
    if (joiningDateFrom) {
      filters.push('s.date_of_joining >= ?');
      params.push(joiningDateFrom);
    }
    if (joiningDateTo) {
      filters.push('s.date_of_joining <= ?');
      params.push(joiningDateTo);
    }
    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblStaffDetails s WHERE ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         s.staff_id AS staffId,
         s.staff_code AS staffCode,
         s.staff_name AS staffName,
         s.name_prefix AS namePrefix,
         s.father_husband_name AS fatherHusbandName,
         s.mobile,
         s.email,
         s.status,
         s.date_of_joining AS dateOfJoining,
         s.designation,
         b.branchName,
         r.roleName
       FROM tblStaffDetails s
       LEFT JOIN tblBranch b ON b.branchID = s.branch_id
       LEFT JOIN tblRole r ON r.roleID = s.role_id
       WHERE ${where}
       ORDER BY s.staff_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const payload = { data: rows, page, pageSize, total };
    if (!total) {
      sendNoData(response, payload, 'No staff found');
      return;
    }
    sendSuccess(response, payload);
  })
);

router.get(
  '/:staffId',
  asyncHandler(async (request, response) => {
    const staffId = Number(request.params.staffId);
    if (!Number.isInteger(staffId) || staffId < 1) throw AppError.validation('Invalid staff id.');
    sendSuccess(response, await loadStaff(staffId));
  })
);

const saveStaff = async (request: Request, staffId?: number) => {
  const payload = parsePayload((request.body ?? {}) as Record<string, unknown>);
  const files = Array.isArray(request.files) ? request.files : [];
  const checked = validateStaff(payload);
  const actorId = request.user?.userId ?? null;
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    let id = staffId ?? 0;
    let staffCode = emptyToNull(payload.staffCode);
    if (id) {
      await assertStaff(id);
      const [current] = await conn.query<RowDataPacket[]>(
        `SELECT staff_code AS staffCode, photo_path AS photoPath, signature_path AS signaturePath
         FROM tblStaffDetails WHERE staff_id = ? LIMIT 1`,
        [id]
      );
      staffCode = current[0]?.staffCode || staffCode;
      const photoPath = filePathFor(files, 'photo') || emptyToNull(payload.photoPath) || current[0]?.photoPath || null;
      const signaturePath =
        filePathFor(files, 'signature') || emptyToNull(payload.signaturePath) || current[0]?.signaturePath || null;
      await conn.query(
        `UPDATE tblStaffDetails SET
           branch_id = ?, role_id = ?, name_prefix = ?, staff_name = ?, relation_type = ?,
           father_husband_name = ?, gender = ?, date_of_birth = ?, age = ?, occupation = ?,
           occupation_other = ?, mobile = ?, alternate_mobile = ?, email = ?, registration_date = ?,
           department = ?, designation = ?, date_of_joining = ?, photo_path = ?, signature_path = ?,
           updatedBy = ?, branchId = ?
         WHERE staff_id = ?`,
        [
          checked.branchId,
          checked.roleId,
          emptyToNull(payload.namePrefix),
          checked.staffName,
          emptyToNull(payload.relationType),
          emptyToNull(payload.fatherHusbandName),
          emptyToNull(payload.gender),
          dateOnly(payload.dateOfBirth),
          emptyToNull(payload.age),
          emptyToNull(payload.occupation),
          emptyToNull(payload.occupationOther),
          checked.mobile,
          emptyToNull(payload.alternateMobile),
          emptyToNull(payload.email),
          dateOnly(payload.registrationDate),
          emptyToNull(payload.department),
          emptyToNull(payload.designation),
          dateOnly(payload.dateOfJoining),
          photoPath,
          signaturePath,
          actorId,
          checked.branchId,
          id,
        ]
      );
    } else {
      if (!staffCode) staffCode = await allocateUniqueCode('staffDetails');
      const [duplicate] = await conn.query<RowDataPacket[]>(
        `SELECT staff_id FROM tblStaffDetails WHERE staff_code = ? AND isPublish = 1 LIMIT 1`,
        [staffCode]
      );
      if (duplicate[0]) throw AppError.validation('Staff code already exists.');
      const [inserted] = await conn.query<ResultSetHeader>(
        `INSERT INTO tblStaffDetails (
           staff_code, branch_id, role_id, name_prefix, staff_name, relation_type, father_husband_name,
           gender, date_of_birth, age, occupation, occupation_other, mobile, alternate_mobile, email,
           registration_date, department, designation, date_of_joining, photo_path, signature_path,
           status, createdBy, branchId
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`,
        [
          staffCode,
          checked.branchId,
          checked.roleId,
          emptyToNull(payload.namePrefix),
          checked.staffName,
          emptyToNull(payload.relationType),
          emptyToNull(payload.fatherHusbandName),
          emptyToNull(payload.gender),
          dateOnly(payload.dateOfBirth),
          emptyToNull(payload.age),
          emptyToNull(payload.occupation),
          emptyToNull(payload.occupationOther),
          checked.mobile,
          emptyToNull(payload.alternateMobile),
          emptyToNull(payload.email),
          dateOnly(payload.registrationDate),
          emptyToNull(payload.department),
          emptyToNull(payload.designation),
          dateOnly(payload.dateOfJoining),
          filePathFor(files, 'photo'),
          filePathFor(files, 'signature'),
          actorId,
          checked.branchId,
        ]
      );
      id = inserted.insertId;
    }

    await saveChildren(conn, id, payload, files, checked.branchId, actorId);
    await syncLoginUser(conn, id, payload, staffCode as string, checked.password, actorId);
    await conn.commit();
    return loadStaff(id);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
};

router.post(
  '/',
  upload.any(),
  asyncHandler(async (request, response) => {
    const saved = await saveStaff(request);
    sendSuccess(response, saved, 'Staff registered successfully');
  })
);

router.put(
  '/:staffId',
  upload.any(),
  asyncHandler(async (request, response) => {
    const staffId = Number(request.params.staffId);
    if (!Number.isInteger(staffId) || staffId < 1) throw AppError.validation('Invalid staff id.');
    const saved = await saveStaff(request, staffId);
    sendSuccess(response, saved, 'Staff updated successfully');
  })
);

router.patch(
  '/:staffId/activate',
  asyncHandler(async (request, response) => {
    const staffId = Number(request.params.staffId);
    await assertStaff(staffId);
    await pool.query(
      `UPDATE tblStaffDetails SET status = 'Active', isActive = 1 WHERE staff_id = ?`,
      [staffId]
    );
    sendSuccess(response, await loadStaff(staffId), 'Staff activated');
  })
);

router.patch(
  '/:staffId/deactivate',
  asyncHandler(async (request, response) => {
    const staffId = Number(request.params.staffId);
    await assertStaff(staffId);
    await pool.query(
      `UPDATE tblStaffDetails SET status = 'Inactive', isActive = 0 WHERE staff_id = ?`,
      [staffId]
    );
    sendSuccess(response, await loadStaff(staffId), 'Staff deactivated');
  })
);

router.delete(
  '/:staffId',
  asyncHandler(async (request, response) => {
    const staffId = Number(request.params.staffId);
    await assertStaff(staffId);
    await pool.query(`UPDATE tblStaffDetails SET isPublish = 0, isActive = 0 WHERE staff_id = ?`, [staffId]);
    await pool.query(`UPDATE tblStaffAdress SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
    await pool.query(`UPDATE tblStaffDocuments SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
    await pool.query(`UPDATE tblStaffExperince SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
    await pool.query(`UPDATE tblStaffEduction SET isPublish = 0 WHERE staff_id = ?`, [staffId]);
    sendSuccess(response, { staffId }, 'Staff deleted');
  })
);

export default router;
