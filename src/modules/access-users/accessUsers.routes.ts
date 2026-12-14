/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the access users routes.
 */
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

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

/*
 * This function is used to define the mapUser type.
*/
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
});

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchCode, branchName FROM tblBranch WHERE isActive = 1 ORDER BY branchName`
    );
    const [departments] = await pool.query<RowDataPacket[]>(
      `SELECT department_id, department_name FROM tblDepartment WHERE status = 'Active' ORDER BY department_name`
    );
    const [designations] = await pool.query<RowDataPacket[]>(
      `SELECT designation_id, designation_name FROM tblDesignation WHERE status = 'Active' ORDER BY designation_name`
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
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;
    const filters = [`(u.Role IS NULL OR u.Role <> 'Admin' OR u.Role = 'Admin')`];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(u.FullName LIKE ? OR u.UserName LIKE ? OR u.Email LIKE ? OR u.PhoneNumber LIKE ? OR u.employeeCode LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblUser u WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.*, b.branchName,
              o.department, o.designation
       FROM tblUser u
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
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

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const employeeName = emptyToNull(body.employeeName);
    const username = emptyToNull(body.username);
    const email = emptyToNull(body.email);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const password = typeof body.password === 'string' ? body.password : '';
    const employeeId = emptyToNull(body.employeeId);
    const department = emptyToNull(body.department);
    const designation = emptyToNull(body.designation);
    const defaultBranchId = intOrNull(body.defaultBranchId);
    const isActive = body.status === 'Inactive' ? 0 : 1;

    if (!employeeName || !username || !password) {
      throw AppError.validation('Employee name, username and password are required.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblUser
           (UserName, Email, FullName, PhoneNumber, Role, IsActive, employeeCode, branchID)
         VALUES (?, ?, ?, ?, 'Employee', ?, ?, ?)`,
        [username, email, employeeName, mobileNumber, isActive, employeeId, defaultBranchId]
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
    const employeeName = emptyToNull(body.employeeName);
    const username = emptyToNull(body.username);
    const email = emptyToNull(body.email);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const employeeId = emptyToNull(body.employeeId);
    const department = emptyToNull(body.department);
    const designation = emptyToNull(body.designation);
    const defaultBranchId = intOrNull(body.defaultBranchId);
    const isActive = body.status === 'Inactive' ? 0 : 1;

    if (!employeeName || !username) {
      throw AppError.validation('Employee name and username are required.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `UPDATE tblUser
         SET UserName = ?, Email = ?, FullName = ?, PhoneNumber = ?, IsActive = ?,
             employeeCode = ?, branchID = ?
         WHERE UserId = ?`,
        [username, email, employeeName, mobileNumber, isActive, employeeId, defaultBranchId, userId]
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
      await connection.commit();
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
      `UPDATE tblUser SET IsActive = 1 WHERE UserId = ?`,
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
      `UPDATE tblUser SET IsActive = 0 WHERE UserId = ?`,
      [userId]
    );
    if (result.affectedRows === 0) throw AppError.notFound('User not found.');
    sendSuccess(response, { userId, status: 'Inactive' }, 'User deactivated.');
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
      `SELECT UserId FROM tblUser WHERE UserId = ? LIMIT 1`,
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
