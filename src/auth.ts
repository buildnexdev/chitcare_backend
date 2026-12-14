/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the auth.
 */
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from './db';
import type { AuthUser } from './middlewares/auth';

export type { AuthUser };

const jwtSecret = process.env.JWT_SECRET ?? 'chit_dev_jwt_secret_change_me';
const jwtExpiresIn = process.env.JWT_EXPIRES_IN ?? '8h';

/*
 * This function is used to define the createAccessToken type.
*/
export const createAccessToken = (user: AuthUser): string => {
  return jwt.sign(
    {
      userId: user.userId,
      userName: user.userName,
      fullName: user.fullName,
      role: user.role,
      email: user.email ?? null,
      branchId: user.branchId ?? null,
    },
    jwtSecret,
    { expiresIn: jwtExpiresIn as jwt.SignOptions['expiresIn'] }
  );
};

/*
 * This function is used to define the verifyAccessToken type.
*/
export const verifyAccessToken = (token: string): AuthUser | null => {
  try {
    const payload = jwt.verify(token, jwtSecret) as AuthUser;
    if (!payload?.userId || !payload?.userName) return null;
    return {
      userId: Number(payload.userId),
      userName: String(payload.userName),
      fullName: String(payload.fullName ?? payload.userName),
      role: String(payload.role ?? 'User'),
      email: payload.email ?? null,
      branchId: payload.branchId == null ? null : Number(payload.branchId),
      isAdmin: false,
      companyId: 0,
    };
  } catch {
    return null;
  }
};

/*
 * This function is used to define the getTokenExpiryDate type.
*/
export const getTokenExpiryDate = (): Date => {
  const expires = new Date();
  const match = /^(\d+)([smhd])$/i.exec(jwtExpiresIn.trim());
  if (!match) {
    expires.setHours(expires.getHours() + 8);
    return expires;
  }

  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 's') expires.setSeconds(expires.getSeconds() + amount);
  else if (unit === 'm') expires.setMinutes(expires.getMinutes() + amount);
  else if (unit === 'h') expires.setHours(expires.getHours() + amount);
  else if (unit === 'd') expires.setDate(expires.getDate() + amount);
  else expires.setHours(expires.getHours() + 8);

  return expires;
};

/*
 * This function is used to define the requireAuthentication type.
*/
export const requireAuthentication = async (
  request: Request,
  response: Response,
  next: NextFunction
): Promise<void> => {
  const authorization = request.get('authorization');
  const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';

  if (!token) {
    response.status(401).json({ error: 'A valid session is required.' });
    return;
  }

  const decoded = verifyAccessToken(token);
  if (!decoded) {
    response.status(401).json({ error: 'Invalid or expired token.' });
    return;
  }

  try {
    const [tokenRows] = await pool.query<RowDataPacket[]>(
      `SELECT TokenId, IsRevoked, ExpiresAt
       FROM tblToken
       WHERE UserId = ? AND Token = ?
       ORDER BY TokenId DESC
       LIMIT 1`,
      [decoded.userId, token]
    );

    const stored = tokenRows[0] as
      | { TokenId: number; IsRevoked: number | boolean; ExpiresAt: string }
      | undefined;

    if (!stored || Boolean(stored.IsRevoked) || new Date(stored.ExpiresAt) <= new Date()) {
      response.status(401).json({ error: 'Session expired. Please sign in again.' });
      return;
    }

    const [userRows] = await pool.query<RowDataPacket[]>(
      `SELECT UserId, UserName, FullName, Role, Email, IsActive
       FROM tblUser
       WHERE UserId = ?`,
      [decoded.userId]
    );

    const currentUser = userRows[0] as
      | {
          UserId: number;
          UserName: string;
          FullName: string | null;
          Role: string;
          Email: string | null;
          IsActive: number | boolean;
        }
      | undefined;

    if (!currentUser || !currentUser.IsActive) {
      response.status(401).json({ error: 'Your account is no longer active.' });
      return;
    }

    request.user = {
      userId: currentUser.UserId,
      userName: currentUser.UserName,
      fullName: currentUser.FullName ?? currentUser.UserName,
      role: currentUser.Role,
      email: currentUser.Email,
      branchId: null,
      isAdmin: false,
      companyId: 0,
    };
    next();
  } catch (error) {
    next(error);
  }
};
