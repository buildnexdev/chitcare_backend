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
  getTokenExpiryDate,
  requireAuthentication,
  type AuthUser,
} from '../auth';
import { pool } from '../db';

const router = Router();

router.post('/login', async (request, response) => {
  try {
    const identifier =
      typeof request.body?.username === 'string'
        ? request.body.username.trim()
        : typeof request.body?.identifier === 'string'
          ? request.body.identifier.trim()
          : '';
    const password = typeof request.body?.password === 'string' ? request.body.password : '';

    if (!identifier || !password || identifier.length > 100 || password.length > 255) {
      response.status(400).json({ error: 'Username and password are required.' });
      return;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         u.UserId,
         u.UserName,
         u.Email,
         u.FullName,
         u.PhoneNumber,
         u.Role,
         u.IsActive,
         p.PasswordHash
       FROM tblUser u
       INNER JOIN tblUserPassword p
         ON p.UserId = u.UserId AND p.IsCurrent = 1
       WHERE u.UserName = ? OR u.Email = ? OR u.PhoneNumber = ?
       LIMIT 1`,
      [identifier, identifier, identifier]
    );

    if (rows.length === 0) {
      response.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const user = rows[0] as {
      UserId: number;
      UserName: string;
      Email: string | null;
      FullName: string | null;
      PhoneNumber: string | null;
      Role: string;
      IsActive: number | boolean;
      PasswordHash: string;
    };

    if (!user.IsActive) {
      response.status(403).json({ error: 'User account is inactive. Contact your administrator.' });
      return;
    }

    const passwordValid = await bcrypt.compare(password, String(user.PasswordHash));
    if (!passwordValid) {
      // Allow plain-text legacy passwords from older data, then upgrade to hash.
      const legacyMatch = password === String(user.PasswordHash);
      if (!legacyMatch) {
        response.status(401).json({ error: 'Invalid username or password.' });
        return;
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

    const authUser: AuthUser = {
      userId: user.UserId,
      userName: user.UserName,
      fullName: user.FullName ?? user.UserName,
      role: user.Role,
      email: user.Email,
      branchId: null,
      isAdmin: false,
      companyId: 0,
    };

    const token = createAccessToken(authUser);
    const expiresAt = getTokenExpiryDate();

    await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND IsRevoked = 0`, [
      user.UserId,
    ]);

    await pool.query(
      `INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`,
      [user.UserId, token, expiresAt]
    );

    response.json({
      success: true,
      message: 'Login successful',
      token,
      expiresAt,
      user: {
        userId: user.UserId,
        userName: user.UserName,
        email: user.Email,
        fullName: user.FullName,
        phoneNumber: user.PhoneNumber,
        role: user.Role,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    response.status(500).json({ error: 'Internal server error while processing login.' });
  }
});

router.post('/logout', requireAuthentication, async (request, response) => {
  try {
    const authorization = request.get('authorization');
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';

    if (token && request.user?.userId) {
      await pool.query(
        `UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND Token = ?`,
        [request.user.userId, token]
      );
    }

    response.json({ success: true, message: 'Logged out successfully' });
  } catch (error) {
    console.error('Logout error:', error);
    response.status(500).json({ error: 'Internal server error while logging out.' });
  }
});

router.get('/me', requireAuthentication, (request, response) => {
  response.json({ success: true, user: request.user });
});

export default router;
