import { Router } from 'express';
import bcrypt from 'bcryptjs';
import type { RowDataPacket } from 'mysql2/promise';
import {
  createAccessToken,
  createRefreshToken,
  getExpiryDate,
  requireAuthentication,
  verifyRefreshToken,
} from '../../middlewares/auth';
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
         p.PasswordHash
       FROM tblUser u
       INNER JOIN tblUserPassword p
         ON p.UserId = u.UserId AND p.IsCurrent = 1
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

    const branchId = user.branchID == null ? null : Number(user.branchID);
    const token = createAccessToken({
      userId: user.UserId,
      role: user.Role,
      branchId,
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
      `SELECT UserId, UserName, Email, FullName, PhoneNumber, Role, IsActive, branchID
       FROM tblUser
       WHERE UserId = ?`,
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
        }
      | undefined;

    if (!user || !user.IsActive) {
      throw AppError.unauthorized('Your account is no longer active.');
    }

    // Rotate refresh token
    await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND Token = ?`, [
      user.UserId,
      refreshToken,
    ]);

    const branchId = user.branchID == null ? null : Number(user.branchID);
    const token = createAccessToken({
      userId: user.UserId,
      role: user.Role,
      branchId,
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

export default router;
