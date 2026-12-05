import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { RowDataPacket } from 'mysql2/promise';
import { jwtConfig } from '../config/jwt';
import { pool } from '../database/db';
import { AppError } from '../shared/AppError';
import { asyncHandler } from './errorHandler';

export type JwtAccessClaims = {
  sub: string;
  userId: number;
  role: string;
  branchId: number | null;
  typ: 'access';
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string | string[];
};

export type AuthUser = {
  userId: number;
  userName: string;
  fullName: string;
  role: string;
  email?: string | null;
  branchId: number | null;
};

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    accessToken?: string;
  }
}

const parseDurationToMs = (value: string): number => {
  const match = /^(\d+)([smhd])$/i.exec(value.trim());
  if (!match) return 8 * 60 * 60 * 1000;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (unit === 's') return amount * 1000;
  if (unit === 'm') return amount * 60 * 1000;
  if (unit === 'h') return amount * 60 * 60 * 1000;
  if (unit === 'd') return amount * 24 * 60 * 60 * 1000;
  return 8 * 60 * 60 * 1000;
};

export const getExpiryDate = (duration = jwtConfig.accessExpiresIn): Date =>
  new Date(Date.now() + parseDurationToMs(duration));

export const createAccessToken = (input: {
  userId: number;
  role: string;
  branchId?: number | null;
}): string => {
  const payload: Omit<JwtAccessClaims, 'iat' | 'exp' | 'iss' | 'aud'> = {
    sub: String(input.userId),
    userId: input.userId,
    role: input.role,
    branchId: input.branchId ?? null,
    typ: 'access',
  };

  return jwt.sign(payload, jwtConfig.secret, {
    algorithm: jwtConfig.algorithm,
    expiresIn: jwtConfig.accessExpiresIn as jwt.SignOptions['expiresIn'],
    issuer: jwtConfig.issuer,
    audience: jwtConfig.audience,
  });
};

export const createRefreshToken = (userId: number): string => {
  return jwt.sign(
    {
      sub: String(userId),
      userId,
      typ: 'refresh',
    },
    jwtConfig.secret,
    {
      algorithm: jwtConfig.algorithm,
      expiresIn: jwtConfig.refreshExpiresIn as jwt.SignOptions['expiresIn'],
      issuer: jwtConfig.issuer,
      audience: jwtConfig.audience,
    }
  );
};

export const verifyAccessToken = (token: string): JwtAccessClaims => {
  const decoded = jwt.verify(token, jwtConfig.secret, {
    algorithms: [jwtConfig.algorithm],
    issuer: jwtConfig.issuer,
    audience: jwtConfig.audience,
  }) as JwtAccessClaims;

  if (!decoded?.userId || decoded.typ !== 'access') {
    throw AppError.unauthorized('Invalid access token.');
  }

  return {
    ...decoded,
    userId: Number(decoded.userId),
    role: String(decoded.role ?? 'User'),
    branchId: decoded.branchId == null ? null : Number(decoded.branchId),
  };
};

export const verifyRefreshToken = (token: string): { userId: number } => {
  const decoded = jwt.verify(token, jwtConfig.secret, {
    algorithms: [jwtConfig.algorithm],
    issuer: jwtConfig.issuer,
    audience: jwtConfig.audience,
  }) as { userId?: number; typ?: string };

  if (!decoded?.userId || decoded.typ !== 'refresh') {
    throw AppError.unauthorized('Invalid refresh token.');
  }

  return { userId: Number(decoded.userId) };
};

export const decodeToken = (token: string): jwt.JwtPayload | string | null => {
  try {
    return jwt.decode(token);
  } catch {
    return null;
  }
};

export const requireAuthentication = asyncHandler(
  async (request: Request, _response: Response, next: NextFunction) => {
    const authorization = request.get('authorization');
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';

    if (!token) {
      throw AppError.unauthorized('A valid Bearer JWT token is required.');
    }

    let claims: JwtAccessClaims;
    try {
      claims = verifyAccessToken(token);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw AppError.unauthorized('Invalid or expired token.');
    }

    const [tokenRows] = await pool.query<RowDataPacket[]>(
      `SELECT TokenId, IsRevoked, ExpiresAt
       FROM tblToken
       WHERE UserId = ? AND Token = ?
       ORDER BY TokenId DESC
       LIMIT 1`,
      [claims.userId, token]
    );

    const stored = tokenRows[0] as
      | { TokenId: number; IsRevoked: number | boolean; ExpiresAt: string }
      | undefined;

    if (!stored || Boolean(stored.IsRevoked) || new Date(stored.ExpiresAt) <= new Date()) {
      throw AppError.unauthorized('Session expired. Please sign in again.');
    }

    const [userRows] = await pool.query<RowDataPacket[]>(
      `SELECT UserId, UserName, FullName, Role, Email, IsActive, branchID
       FROM tblUser
       WHERE UserId = ?`,
      [claims.userId]
    );

    const currentUser = userRows[0] as
      | {
          UserId: number;
          UserName: string;
          FullName: string | null;
          Role: string;
          Email: string | null;
          IsActive: number | boolean;
          branchID: number | null;
        }
      | undefined;

    if (!currentUser || !currentUser.IsActive) {
      throw AppError.unauthorized('Your account is no longer active.');
    }

    request.accessToken = token;
    request.user = {
      userId: currentUser.UserId,
      userName: currentUser.UserName,
      fullName: currentUser.FullName ?? currentUser.UserName,
      role: currentUser.Role,
      email: currentUser.Email,
      branchId: currentUser.branchID == null ? null : Number(currentUser.branchID),
    };
    next();
  }
);

export const requireRoles = (...roles: string[]) =>
  asyncHandler(async (request: Request, _response: Response, next: NextFunction) => {
    if (!request.user) {
      throw AppError.unauthorized('A valid Bearer JWT token is required.');
    }

    const allowed = roles.map((role) => role.toLowerCase());
    if (!allowed.includes(String(request.user.role).toLowerCase())) {
      throw AppError.forbidden('You do not have permission to access this resource.');
    }

    next();
  });

export const requireBranchAccess = (branchIdResolver?: (request: Request) => number | null) =>
  asyncHandler(async (request: Request, _response: Response, next: NextFunction) => {
    if (!request.user) {
      throw AppError.unauthorized('A valid Bearer JWT token is required.');
    }

    if (String(request.user.role).toLowerCase() === 'admin') {
      next();
      return;
    }

    const requestedBranchId = branchIdResolver
      ? branchIdResolver(request)
      : Number(request.params.branchID || request.body?.branchID || request.query.branchID || 0) ||
        null;

    if (requestedBranchId && request.user.branchId && requestedBranchId !== request.user.branchId) {
      throw AppError.forbidden('Branch access denied for this user.');
    }

    next();
  });
