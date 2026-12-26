/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the access users routes.
 */
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

const uploadsRoot = path.join(process.cwd(), 'uploads', 'users');
fs.mkdirSync(uploadsRoot, { recursive: true });

const saveDataUrl = (value: unknown, prefix: string) => {
  if (typeof value !== 'string' || !value.startsWith('data:image/')) return null;
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/.exec(value);
  if (!match) throw AppError.validation('Image must be a JPG, PNG, or WEBP file.');
  const ext = match[1].includes('png') ? 'png' : match[1].includes('webp') ? 'webp' : 'jpg';
  const filename = `${prefix}-${Date.now()}-${Math.round(Math.random() * 1e6)}.${ext}`;
  fs.writeFileSync(path.join(uploadsRoot, filename), Buffer.from(match[2], 'base64'));
  return `/uploads/users/${filename}`;
};

const roleById = async (roleId: number | null) => {
  if (!roleId) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT roleID, roleName FROM tblRole WHERE roleID = ? AND isActive = 1 LIMIT 1`,
    [roleId]
  );
  return rows[0] ? { roleId: Number(rows[0].roleID), roleName: String(rows[0].roleName) } : null;
};

const branchCompanyId = async (branchId: number | null) => {
  if (!branchId) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT companyId FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  const companyId = Number(rows[0]?.companyId ?? 0);
  return companyId > 0 ? companyId : null;
};

const assertUniqueLogin = async (
  username: string,
  email: string | null,
  phone: string | null,
  exceptUserId?: number
) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT UserId, UserName, Email, PhoneNumber
     FROM tblUser
     WHERE (UserName = ? OR (? IS NOT NULL AND Email = ?) OR (? IS NOT NULL AND PhoneNumber = ?))
       AND (? IS NULL OR UserId <> ?)
     LIMIT 1`,
    [username, email, email, phone, phone, exceptUserId ?? null, exceptUserId ?? null]
  );
  if (!rows[0]) return;
  if (String(rows[0].UserName) === username) throw AppError.exists('Username already exists.');
  if (email && String(rows[0].Email ?? '') === email) throw AppError.exists('Mail ID already exists.');
  throw AppError.exists('Phone number already exists.');
};

const saveRoleAssignment = async (userId: number, roleId: number, branchId: number | null) => {
  await pool.query(
    `UPDATE tblUserRoleAssignment SET status = 'Inactive' WHERE user_id = ? AND status = 'Active'`,
    [userId]
  );
  await pool.query(
    `INSERT INTO tblUserRoleAssignment (user_id, role_id, branch_id, status)
     VALUES (?, ?, ?, 'Active')`,
    [userId, roleId, branchId]
  );
};

/*
 * This function is used to define the mapUser type.
*/
const managedUserSql = `IFNULL(u.isPublish, 1) = 1 AND IFNULL(u.isAdmin, 0) = 0`;

const mapUser = (row: RowDataPacket) => ({
  userId: Number(row.UserId),
  employeeName: row.FullName ?? '',
  username: row.UserName ?? '',
  email: row.Email ?? '',
  mobileNumber: row.PhoneNumber ?? '',
  employeeId: row.employeeCode ?? '',
  department: row.department ?? '',
  designation: row.designation ?? '',
  defaultBranchId: row.branchID ? Number(row.branchID) : null,
  defaultBranchName: row.branchName ?? null,
  status: row.IsActive ? 'Active' : 'Inactive',
  role: row.Role ?? null,
  roleId: row.roleId ? Number(row.roleId) : null,
  roleName: row.roleName ?? row.Role ?? null,
  imagePath: row.employeePhoto ?? '',
  signaturePath: row.signaturePhoto ?? '',
  fingerprintAuth: Boolean(row.fingerprintAuth),
});

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchCode, branchName FROM tblBranch WHERE isActive = 1 AND IFNULL(isPublish, 1) = 1 ORDER BY branchName`
    );
    const [departments] = await pool.query<RowDataPacket[]>(
      `SELECT department_id, department_name FROM tblDepartment WHERE status = 'Active' ORDER BY department_name`
    );
    const [designations] = await pool.query<RowDataPacket[]>(
      `SELECT designation_id, designation_name FROM tblDesignation WHERE status = 'Active' ORDER BY designation_name`
    );
    const [roles] = await pool.query<RowDataPacket[]>(
      `SELECT roleID, roleCode, roleName FROM tblRole WHERE isActive = 1 ORDER BY roleName`
    );
    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branchID),
        branchCode: row.branchCode,
        branchName: row.branchName,
      })),
      departments: departments.map((row) => ({
        departmentId: Number(row.department_id),
        departmentName: row.department_name,
      })),
      designations: designations.map((row) => ({
        designationId: Number(row.designation_id),
        designationName: row.designation_name,
      })),
      roles: roles.map((row) => ({
        roleId: Number(row.roleID),
        roleCode: row.roleCode,
        roleName: row.roleName,
      })),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const roleId = intOrNull(request.query.roleId);
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;
    const filters = [managedUserSql];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(u.FullName LIKE ? OR u.UserName LIKE ? OR u.Email LIKE ? OR u.PhoneNumber LIKE ? OR u.employeeCode LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (status === 'Active') filters.push('u.IsActive = 1');
    if (status === 'Inactive') filters.push('u.IsActive = 0');
    if (roleId) {
      filters.push(
        `(a.role_id = ? OR r.roleID = ? OR u.Role = (SELECT roleName FROM tblRole WHERE roleID = ? LIMIT 1))`
      );
      params.push(roleId, roleId, roleId);
    }

    const where = filters.join(' AND ');
    const fromSql = `FROM tblUser u
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
       LEFT JOIN tblUserRoleAssignment a ON a.user_id = u.UserId AND a.status = 'Active'
       LEFT JOIN tblRole r ON r.roleID = a.role_id`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${fromSql} WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.*, b.branchName,
              o.department, o.designation,
              a.role_id AS roleId, r.roleName
       ${fromSql}
       WHERE ${where}
       ORDER BY u.FullName ASC, u.UserName ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapUser),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No users found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:userId',
  asyncHandler(async (request, response) => {
    const userId = Number(request.params.userId);
    if (!Number.isInteger(userId) || userId < 1) throw AppError.invalid('Invalid userId.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.*, b.branchName,
              o.department, o.designation,
              a.role_id AS roleId, r.roleName
       FROM tblUser u
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
       LEFT JOIN tblUserRoleAssignment a ON a.user_id = u.UserId AND a.status = 'Active'
       LEFT JOIN tblRole r ON r.roleID = a.role_id
       WHERE u.UserId = ? AND ${managedUserSql}
       LIMIT 1`,
      [userId]
    );
    if (!rows[0]) throw AppError.notFound('User not found.');
    sendSuccess(response, mapUser(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const username = emptyToNull(body.username);
    const email = emptyToNull(body.email);
    const mobileNumber = emptyToNull(body.mobileNumber) ?? emptyToNull(body.phoneNumber);
    const password = typeof body.password === 'string' ? body.password : '';
    const confirmPassword = typeof body.confirmPassword === 'string' ? body.confirmPassword : password;
    const employeeName = emptyToNull(body.employeeName) ?? username;
    const employeeId = emptyToNull(body.employeeId) ?? (await allocateUniqueCode('staff'));
    const department = emptyToNull(body.department);
    const designation = emptyToNull(body.designation);
    const defaultBranchId = intOrNull(body.defaultBranchId) ?? intOrNull(body.branchId);
    const role = await roleById(intOrNull(body.roleId));
    const isActive = body.status === 'Inactive' ? 0 : 1;
    const fingerprintAuth = body.fingerprintAuth === true || body.fingerprintAuth === 1 || body.fingerprintAuth === '1' ? 1 : 0;

    if (!username || !password) {
      throw AppError.validation('Username and password are required.');
    }
    if (!employeeName) throw AppError.validation('Username is required.');
    if (password !== confirmPassword) throw AppError.validation('Password and confirm password must match.');
    if (body.roleId && !role) throw AppError.validation('Select a valid role.');
    if (body.branchId && !defaultBranchId) throw AppError.validation('Select a valid branch.');
    await assertUniqueLogin(username, email, mobileNumber);

    const imagePath = saveDataUrl(body.imageData, 'image') ?? emptyToNull(body.imagePath);
    const signaturePath = saveDataUrl(body.signatureData, 'signature') ?? emptyToNull(body.signaturePath);
    const companyId = await branchCompanyId(defaultBranchId);
    const roleName = role?.roleName ?? 'Employee';
    const isAdmin = roleName.trim().toLowerCase() === 'admin' ? 1 : 0;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblUser
           (UserName, Email, emailID, FullName, PhoneNumber, Role, IsActive, employeeCode, branchID,
            companyId, isAdmin, employeePhoto, signaturePhoto, fingerprintAuth)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          username,
          email,
          email,
          employeeName,
          mobileNumber,
          roleName,
          isActive,
          employeeId,
          defaultBranchId,
          companyId,
          isAdmin,
          imagePath,
          signaturePath,
          fingerprintAuth,
        ]
      );
      const userId = Number(result.insertId);
      const hash = await bcrypt.hash(password, 10);
      await connection.query(
        `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
        [userId, hash]
      );
      const [official] = await connection.query<RowDataPacket[]>(
        `SELECT userOfficialDetailsID FROM tblUserOfficialDetails WHERE userID = ? LIMIT 1`,
        [userId]
      );
      if (official[0]) {
        await connection.query(
          `UPDATE tblUserOfficialDetails SET department = ?, designation = ? WHERE userID = ?`,
          [department, designation, userId]
        );
      } else {
        await connection.query(
          `INSERT INTO tblUserOfficialDetails (userID, department, designation) VALUES (?, ?, ?)`,
          [userId, department, designation]
        );
      }
      await connection.commit();
      if (role) await saveRoleAssignment(userId, role.roleId, defaultBranchId);
      sendSuccess(response, { userId }, 'User created successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Username or employee ID already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:userId',
  asyncHandler(async (request, response) => {
    const userId = Number(request.params.userId);
    if (!Number.isInteger(userId) || userId < 1) throw AppError.invalid('Invalid userId.');
    const body = request.body ?? {};
    const username = emptyToNull(body.username);
    const email = emptyToNull(body.email);
    const mobileNumber = emptyToNull(body.mobileNumber) ?? emptyToNull(body.phoneNumber);
    const employeeName = emptyToNull(body.employeeName) ?? username;
    const employeeId = emptyToNull(body.employeeId);
    const department = emptyToNull(body.department);
    const designation = emptyToNull(body.designation);
    const defaultBranchId = intOrNull(body.defaultBranchId) ?? intOrNull(body.branchId);
    const role = await roleById(intOrNull(body.roleId));
    const isActive = body.status === 'Inactive' ? 0 : body.status === 'Active' ? 1 : null;
    const fingerprintAuth =
      body.fingerprintAuth === undefined
        ? null
        : body.fingerprintAuth === true || body.fingerprintAuth === 1 || body.fingerprintAuth === '1'
          ? 1
          : 0;
    const password = typeof body.password === 'string' ? body.password.trim() : '';
    const confirmPassword =
      typeof body.confirmPassword === 'string' ? body.confirmPassword.trim() : password;

    if (!employeeName || !username) {
      throw AppError.validation('Username is required.');
    }
    if (password && password !== confirmPassword) {
      throw AppError.validation('Password and confirm password must match.');
    }
    if (body.roleId && !role) throw AppError.validation('Select a valid role.');
    await assertUniqueLogin(username, email, mobileNumber, userId);

    const imagePath = saveDataUrl(body.imageData, 'image') ?? emptyToNull(body.imagePath);
    const signaturePath = saveDataUrl(body.signatureData, 'signature') ?? emptyToNull(body.signaturePath);
    const companyId = await branchCompanyId(defaultBranchId);
    const roleName = role?.roleName;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `UPDATE tblUser
         SET UserName = ?, Email = ?, emailID = ?, FullName = ?, PhoneNumber = ?,
             IsActive = COALESCE(?, IsActive),
             employeeCode = COALESCE(?, employeeCode), branchID = ?, companyId = COALESCE(?, companyId),
             Role = COALESCE(?, Role), isAdmin = CASE WHEN ? IS NULL THEN isAdmin ELSE ? END,
             employeePhoto = COALESCE(?, employeePhoto), signaturePhoto = COALESCE(?, signaturePhoto),
             fingerprintAuth = COALESCE(?, fingerprintAuth)
         WHERE UserId = ? AND IFNULL(isPublish, 1) = 1 AND IFNULL(isAdmin, 0) = 0`,
        [
          username,
          email,
          email,
          employeeName,
          mobileNumber,
          isActive,
          employeeId,
          defaultBranchId,
          companyId,
          roleName ?? null,
          roleName ?? null,
          roleName && roleName.trim().toLowerCase() === 'admin' ? 1 : 0,
          imagePath,
          signaturePath,
          fingerprintAuth,
          userId,
        ]
      );
      if (result.affectedRows === 0) throw AppError.notFound('User not found.');
      const [official] = await connection.query<RowDataPacket[]>(
        `SELECT userOfficialDetailsID FROM tblUserOfficialDetails WHERE userID = ? LIMIT 1`,
        [userId]
      );
      if (official[0]) {
        await connection.query(
          `UPDATE tblUserOfficialDetails SET department = ?, designation = ? WHERE userID = ?`,
          [department, designation, userId]
        );
      } else {
        await connection.query(
          `INSERT INTO tblUserOfficialDetails (userID, department, designation) VALUES (?, ?, ?)`,
          [userId, department, designation]
        );
      }
      if (password) {
        const hash = await bcrypt.hash(password, 10);
        await connection.query(
          `UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ? AND IsCurrent = 1`,
          [userId]
        );
        await connection.query(
          `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
          [userId, hash]
        );
      }
      await connection.commit();
      if (role) await saveRoleAssignment(userId, role.roleId, defaultBranchId);
      sendSuccess(response, { userId }, 'User updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Username or employee ID already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:userId/activate',
  asyncHandler(async (request, response) => {
    const userId = Number(request.params.userId);
    if (!Number.isInteger(userId) || userId < 1) throw AppError.invalid('Invalid userId.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblUser SET IsActive = 1 WHERE UserId = ? AND IFNULL(isPublish, 1) = 1 AND IFNULL(isAdmin, 0) = 0`,
      [userId]
    );
    if (result.affectedRows === 0) throw AppError.notFound('User not found.');
    sendSuccess(response, { userId, status: 'Active' }, 'User activated.');
  })
);

router.patch(
  '/:userId/deactivate',
  asyncHandler(async (request, response) => {
    const userId = Number(request.params.userId);
    if (!Number.isInteger(userId) || userId < 1) throw AppError.invalid('Invalid userId.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblUser SET IsActive = 0 WHERE UserId = ? AND IFNULL(isPublish, 1) = 1 AND IFNULL(isAdmin, 0) = 0`,
      [userId]
    );
    if (result.affectedRows === 0) throw AppError.notFound('User not found.');
    sendSuccess(response, { userId, status: 'Inactive' }, 'User deactivated.');
  })
);

router.delete(
  '/:userId',
  asyncHandler(async (request, response) => {
    const userId = Number(request.params.userId);
    if (!Number.isInteger(userId) || userId < 1) throw AppError.invalid('Invalid userId.');
    const actorId = Number((request as { user?: { userId?: number } }).user?.userId ?? 0);
    if (actorId && actorId === userId) throw AppError.validation('You cannot delete your own user.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblUser
       SET isPublish = 0, IsActive = 0
       WHERE UserId = ? AND IFNULL(isPublish, 1) = 1 AND IFNULL(isAdmin, 0) = 0`,
      [userId]
    );
    if (result.affectedRows === 0) throw AppError.notFound('User not found.');
    sendSuccess(response, { userId }, 'User deleted.');
  })
);

router.post(
  '/:userId/reset-password',
  asyncHandler(async (request, response) => {
    const userId = Number(request.params.userId);
    if (!Number.isInteger(userId) || userId < 1) throw AppError.invalid('Invalid userId.');
    const password =
      typeof request.body?.password === 'string' && request.body.password.trim()
        ? request.body.password.trim()
        : 'Welcome@123';
    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT UserId FROM tblUser u WHERE u.UserId = ? AND ${managedUserSql} LIMIT 1`,
      [userId]
    );
    if (!existing[0]) throw AppError.notFound('User not found.');
    const hash = await bcrypt.hash(password, 10);
    await pool.query(`UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ? AND IsCurrent = 1`, [
      userId,
    ]);
    await pool.query(
      `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
      [userId, hash]
    );
    sendSuccess(response, { userId }, 'Password reset successfully');
  })
);

export default router;
