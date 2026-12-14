/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the auth routes.
 */
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import {
  createAccessToken,
  createRefreshToken,
  getExpiryDate,
  requireAuthentication,
  resolveAccessScope,
  verifyRefreshToken,
} from '../../middlewares/auth';
import { checkScopeAssignment, runWithScope } from '../../shared/accessScope/scopeContext';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';
import { jwtConfig } from '../../config/jwt';

const router = Router();

router.post(
  '/login',
  asyncHandler(async (request, response) => {
    const identifier =
      typeof request.body?.username === 'string'
        ? request.body.username.trim()
        : typeof request.body?.identifier === 'string'
          ? request.body.identifier.trim()
          : '';
    const password = typeof request.body?.password === 'string' ? request.body.password : '';

    if (!identifier || !password || identifier.length > 100 || password.length > 255) {
      throw AppError.invalid('Username and password are required.');
    }

    const userAgent = String(request.headers['user-agent'] ?? '');
    const ipAddress =
      (typeof request.headers['x-forwarded-for'] === 'string'
        ? request.headers['x-forwarded-for'].split(',')[0]?.trim()
        : null) ||
      request.socket.remoteAddress ||
      null;
    const browser = userAgent.slice(0, 120) || null;
    const device = /Mobile|Android|iPhone/i.test(userAgent) ? 'Mobile' : 'Desktop';

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         u.UserId,
         u.UserName,
         u.Email,
         u.FullName,
         u.PhoneNumber,
         u.Role,
         u.IsActive,
         u.branchID,
         u.employeeCode,
         u.employeePhoto,
         u.companyId,
         u.isAdmin,
         b.companyId AS branchCompanyId,
         cs.company_setting_id AS companyFound,
         p.PasswordHash
       FROM tblUser u
       INNER JOIN tblUserPassword p
         ON p.UserId = u.UserId AND p.IsCurrent = 1
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       LEFT JOIN tblCompanySettings cs ON cs.company_setting_id = u.companyId
       WHERE u.UserName = ? OR u.Email = ? OR u.PhoneNumber = ?
       LIMIT 1`,
      [identifier, identifier, identifier]
    );

    if (rows.length === 0) {
      await pool.query(
        `INSERT INTO tblLoginHistory
           (user_id, user_name, login_status, failure_reason, ip_address, browser, device)
         VALUES (NULL, ?, 'Failed', 'Invalid username or password', ?, ?, ?)`,
        [identifier, ipAddress, browser, device]
      );
      throw AppError.unauthorized('Invalid username or password.');
    }

    const user = rows[0] as {
      UserId: number;
      UserName: string;
      Email: string | null;
      FullName: string | null;
      PhoneNumber: string | null;
      Role: string;
      IsActive: number | boolean;
      branchID: number | null;
      employeeCode: string | null;
      employeePhoto: string | null;
      companyId: number | null;
      isAdmin: number | boolean | null;
      branchCompanyId: number | null;
      companyFound: number | null;
      PasswordHash: string;
    };

    if (!user.IsActive) {
      await pool.query(
        `INSERT INTO tblLoginHistory
           (user_id, user_name, employee_code, branch_id, login_status, failure_reason, ip_address, browser, device)
         VALUES (?, ?, ?, ?, 'Failed', 'Inactive account', ?, ?, ?)`,
        [
          user.UserId,
          user.UserName,
          user.employeeCode,
          user.branchID,
          ipAddress,
          browser,
          device,
        ]
      );
      throw AppError.forbidden('User account is inactive. Contact your administrator.');
    }

    const passwordValid = await bcrypt.compare(password, String(user.PasswordHash));
    if (!passwordValid) {
      const legacyMatch = password === String(user.PasswordHash);
      if (!legacyMatch) {
        await pool.query(
          `INSERT INTO tblLoginHistory
             (user_id, user_name, employee_code, branch_id, login_status, failure_reason, ip_address, browser, device)
           VALUES (?, ?, ?, ?, 'Failed', 'Invalid password', ?, ?, ?)`,
          [
            user.UserId,
            user.UserName,
            user.employeeCode,
            user.branchID,
            ipAddress,
            browser,
            device,
          ]
        );
        throw AppError.unauthorized('Invalid username or password.');
      }

      const upgradedHash = await bcrypt.hash(password, 10);
      await pool.query(
        `UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ? AND IsCurrent = 1`,
        [user.UserId]
      );
      await pool.query(
        `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
        [user.UserId, upgradedHash]
      );
    }

    // Company / branch access rules (tblUser.isAdmin, companyId, branchID)
    const scope = resolveAccessScope(user);
    const scopeProblem =
      checkScopeAssignment({ ...scope, companyFound: user.companyFound != null }) ??
      (!scope.isAdmin && Number(user.branchCompanyId ?? 0) !== scope.companyId
        ? 'Login not allowed: the assigned branch does not belong to the assigned company.'
        : null);
    if (scopeProblem) {
      await pool.query(
        `INSERT INTO tblLoginHistory
           (user_id, user_name, employee_code, branch_id, login_status, failure_reason, ip_address, browser, device)
         VALUES (?, ?, ?, ?, 'Failed', ?, ?, ?, ?)`,
        [user.UserId, user.UserName, user.employeeCode, user.branchID, scopeProblem.slice(0, 250), ipAddress, browser, device]
      );
      throw AppError.forbidden(scopeProblem);
    }

    const branchId = scope.branchId;
    const token = createAccessToken({
      userId: user.UserId,
      role: user.Role,
      branchId,
      isAdmin: scope.isAdmin,
      companyId: scope.companyId,
    });
    const refreshToken = createRefreshToken(user.UserId);
    const expiresAt = getExpiryDate(jwtConfig.accessExpiresIn);
    const refreshExpiresAt = getExpiryDate(jwtConfig.refreshExpiresIn);

    await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND IsRevoked = 0`, [
      user.UserId,
    ]);

    await pool.query(
      `INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`,
      [user.UserId, token, expiresAt]
    );
    await pool.query(
      `INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`,
      [user.UserId, refreshToken, refreshExpiresAt]
    );

    await runWithScope({ userId: user.UserId, ...scope }, async () => {
    await pool.query(
      `INSERT INTO tblLoginHistory
         (user_id, user_name, employee_code, branch_id, login_status, ip_address, browser, device)
       VALUES (?, ?, ?, ?, 'Success', ?, ?, ?)`,
      [user.UserId, user.UserName, user.employeeCode, branchId, ipAddress, browser, device]
    );
    await pool.query(
      `INSERT INTO tblAuditLog
         (user_id, user_name, module_name, page_name, action_name, record_id, branch_id, ip_address)
       VALUES (?, ?, 'User Management', 'Login', 'Login', ?, ?, ?)`,
      [user.UserId, user.UserName, String(user.UserId), branchId, ipAddress]
    );
    });

    sendSuccess(
      response,
      {
        token,
        refreshToken,
        expiresAt,
        tokenType: 'Bearer',
        algorithm: 'HS256',
        user: {
          userId: user.UserId,
          userName: user.UserName,
          email: user.Email,
          fullName: user.FullName,
          phoneNumber: user.PhoneNumber,
          role: user.Role,
          branchId,
          employeeCode: user.employeeCode,
          employeePhoto: user.employeePhoto,
          isAdmin: scope.isAdmin,
          companyId: scope.companyId,
        },
      },
      'Login successful'
    );
  })
);

router.post(
  '/refresh',
  asyncHandler(async (request, response) => {
    const refreshToken =
      typeof request.body?.refreshToken === 'string' ? request.body.refreshToken.trim() : '';

    if (!refreshToken) {
      throw AppError.invalid('Refresh token is required.');
    }

    let decoded: { userId: number };
    try {
      decoded = verifyRefreshToken(refreshToken);
    } catch {
      throw AppError.unauthorized('Invalid or expired refresh token.');
    }

    const [tokenRows] = await pool.query<RowDataPacket[]>(
      `SELECT TokenId, IsRevoked, ExpiresAt
       FROM tblToken
       WHERE UserId = ? AND Token = ?
       ORDER BY TokenId DESC
       LIMIT 1`,
      [decoded.userId, refreshToken]
    );

    const stored = tokenRows[0] as
      | { TokenId: number; IsRevoked: number | boolean; ExpiresAt: string }
      | undefined;

    if (!stored || Boolean(stored.IsRevoked) || new Date(stored.ExpiresAt) <= new Date()) {
      throw AppError.unauthorized('Refresh token expired. Please sign in again.');
    }

    const [userRows] = await pool.query<RowDataPacket[]>(
      `SELECT u.UserId, u.UserName, u.Email, u.FullName, u.PhoneNumber, u.Role, u.IsActive, u.branchID,
              u.companyId, u.isAdmin, b.companyId AS branchCompanyId, cs.company_setting_id AS companyFound
       FROM tblUser u
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       LEFT JOIN tblCompanySettings cs ON cs.company_setting_id = u.companyId
       WHERE u.UserId = ?`,
      [decoded.userId]
    );

    const user = userRows[0] as
      | {
          UserId: number;
          UserName: string;
          Email: string | null;
          FullName: string | null;
          PhoneNumber: string | null;
          Role: string;
          IsActive: number | boolean;
          branchID: number | null;
          companyId: number | null;
          isAdmin: number | boolean | null;
          branchCompanyId: number | null;
          companyFound: number | null;
        }
      | undefined;

    if (!user || !user.IsActive) {
      throw AppError.unauthorized('Your account is no longer active.');
    }
    const scope = resolveAccessScope(user);
    const scopeProblem =
      checkScopeAssignment({ ...scope, companyFound: user.companyFound != null }) ??
      (!scope.isAdmin && Number(user.branchCompanyId ?? 0) !== scope.companyId
        ? 'Login not allowed: the assigned branch does not belong to the assigned company.'
        : null);
    if (scopeProblem) {
      throw AppError.forbidden(scopeProblem);
    }

    // Rotate refresh token
    await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND Token = ?`, [
      user.UserId,
      refreshToken,
    ]);

    const branchId = scope.branchId;
    const token = createAccessToken({
      userId: user.UserId,
      role: user.Role,
      branchId,
      isAdmin: scope.isAdmin,
      companyId: scope.companyId,
    });
    const nextRefreshToken = createRefreshToken(user.UserId);
    const expiresAt = getExpiryDate(jwtConfig.accessExpiresIn);
    const refreshExpiresAt = getExpiryDate(jwtConfig.refreshExpiresIn);

    await pool.query(
      `INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`,
      [user.UserId, token, expiresAt]
    );
    await pool.query(
      `INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`,
      [user.UserId, nextRefreshToken, refreshExpiresAt]
    );

    sendSuccess(
      response,
      {
        token,
        refreshToken: nextRefreshToken,
        expiresAt,
        tokenType: 'Bearer',
        algorithm: 'HS256',
        user: {
          userId: user.UserId,
          userName: user.UserName,
          email: user.Email,
          fullName: user.FullName,
          phoneNumber: user.PhoneNumber,
          role: user.Role,
          branchId,
          isAdmin: scope.isAdmin,
          companyId: scope.companyId,
        },
      },
      'Token refreshed'
    );
  })
);

router.post(
  '/logout',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    if (request.accessToken && request.user?.userId) {
      await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND Token = ?`, [
        request.user.userId,
        request.accessToken,
      ]);
    }

    const refreshToken =
      typeof request.body?.refreshToken === 'string' ? request.body.refreshToken.trim() : '';
    if (refreshToken && request.user?.userId) {
      await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND Token = ?`, [
        request.user.userId,
        refreshToken,
      ]);
    }

    sendSuccess(response, null, 'Logged out successfully');
  })
);

router.get(
  '/me',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    sendSuccess(response, { user: request.user }, 'Success');
  })
);

/* Get the signed-in user's own profile details */
router.get(
  '/profile',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    const userId = request.user?.userId;
    if (!userId) throw AppError.unauthorized('Please sign in again.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT u.UserId, u.UserName, u.FullName, u.Email, u.PhoneNumber, u.Role, u.IsActive,
         u.employeeCode, u.employeePhoto, b.branchName,
         DATE_FORMAT(u.CreatedAt, '%Y-%m-%d') AS memberSince
       FROM tblUser u
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       WHERE u.UserId = ? LIMIT 1`,
      [userId]
    );
    const row = rows[0];
    if (!row) throw AppError.notFound('User not found.');
    const [login] = await pool.query<RowDataPacket[]>(
      `SELECT DATE_FORMAT(login_at, '%d %b %Y, %H:%i') AS lastLogin
       FROM tblLoginHistory WHERE user_id = ? AND login_status = 'Success'
       ORDER BY login_history_id DESC LIMIT 1`,
      [userId]
    ).catch(() => [[] as RowDataPacket[]]);
    sendSuccess(response, {
      userId: Number(row.UserId),
      userName: row.UserName,
      fullName: row.FullName ?? null,
      email: row.Email ?? null,
      phoneNumber: row.PhoneNumber ?? null,
      role: row.Role,
      isActive: Boolean(row.IsActive),
      employeeCode: row.employeeCode ?? null,
      employeePhoto: row.employeePhoto ?? null,
      branchName: row.branchName ?? null,
      memberSince: row.memberSince ?? null,
      lastLogin: login[0]?.lastLogin ?? null,
    });
  })
);

/* Change the signed-in user's own password */
router.post(
  '/change-password',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    const userId = request.user?.userId;
    if (!userId) throw AppError.unauthorized('Please sign in again.');
    const currentPassword = typeof request.body?.currentPassword === 'string' ? request.body.currentPassword : '';
    const newPassword = typeof request.body?.newPassword === 'string' ? request.body.newPassword : '';
    if (!currentPassword) throw AppError.validation('Enter your current password.');
    if (newPassword.length < 8 || newPassword.length > 100) {
      throw AppError.validation('New password must be 8 to 100 characters.');
    }
    if (newPassword === currentPassword) {
      throw AppError.validation('New password must be different from the current password.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT PasswordHash FROM tblUserPassword WHERE UserId = ? AND IsCurrent = 1 LIMIT 1`,
      [userId]
    );
    const stored = rows[0] ? String(rows[0].PasswordHash) : '';
    const valid = stored && ((await bcrypt.compare(currentPassword, stored)) || currentPassword === stored);
    if (!valid) throw AppError.validation('Current password is incorrect.');

    const hash = await bcrypt.hash(newPassword, 10);
    await pool.query(`UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ? AND IsCurrent = 1`, [userId]);
    await pool.query(`INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`, [
      userId,
      hash,
    ]);
    sendSuccess(response, { userId }, 'Password changed successfully');
  })
);

export default router;
