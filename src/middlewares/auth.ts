/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the auth for the middlewares.
 */
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { RowDataPacket } from 'mysql2/promise';
import { jwtConfig } from '../config/jwt';
import { pool } from '../database/db';
import { AppError } from '../shared/AppError';
import { checkScopeAssignment, runWithScope, type AccessScope } from '../shared/accessScope/scopeContext';
import { enforceRequestScope } from '../shared/accessScope/scopeGuard';
import { asyncHandler } from './errorHandler';
import { revokedSessionMessage, SESSION_EXPIRED_MESSAGE } from './sessionConflict';

/*
 * This function is used to define the JwtAccessClaims type.
*/
export type JwtAccessClaims = {
  sub: string;
  userId: number;
  role: string;
  branchId: number | null;
  isAdmin?: boolean;
  companyId?: number;
  typ: 'access';
  iat?: number;
  exp?: number;
  iss?: string;
  aud?: string | string[];
};

/*
 * This function is used to define the AuthUser type.
*/
export type AuthUser = {
  userId: number;
  userName: string;
  fullName: string;
  role: string;
  email?: string | null;
  branchId: number | null;
  /** true = company admin (all branches of companyId); false = branch user (branchId only) */
  isAdmin: boolean;
  companyId: number;
};

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
    accessToken?: string;
  }
}

/*
 * This function is used to define the parseDurationToMs type.
*/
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

/*
 * This function is used to define the getExpiryDate type.
*/
export const getExpiryDate = (duration = jwtConfig.accessExpiresIn): Date =>
  new Date(Date.now() + parseDurationToMs(duration));

/*
 * This function is used to define the createAccessToken type.
*/
export const createAccessToken = (input: {
  userId: number;
  role: string;
  branchId?: number | null;
  isAdmin?: boolean;
  companyId?: number;
}): string => {
  const payload: Omit<JwtAccessClaims, 'iat' | 'exp' | 'iss' | 'aud'> = {
    sub: String(input.userId),
    userId: input.userId,
    role: input.role,
    branchId: input.branchId ?? null,
    isAdmin: Boolean(input.isAdmin),
    companyId: Number(input.companyId ?? 0),
    typ: 'access',
  };

  return jwt.sign(payload, jwtConfig.secret, {
    algorithm: jwtConfig.algorithm,
    expiresIn: jwtConfig.accessExpiresIn as jwt.SignOptions['expiresIn'],
    issuer: jwtConfig.issuer,
    audience: jwtConfig.audience,
  });
};

/*
 * This function is used to define the createRefreshToken type.
*/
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

/*
 * This function is used to define the verifyAccessToken type.
*/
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

/*
 * This function is used to define the verifyRefreshToken type.
*/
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

/*
 * This function is used to define the decodeToken type.
*/
export const decodeToken = (token: string): jwt.JwtPayload | string | null => {
  try {
    return jwt.decode(token);
  } catch {
    return null;
  }
};

/** Access scope straight from tblUser (isAdmin falls back to the Admin role for legacy rows). */
export const resolveAccessScope = (row: {
  Role?: string | null;
  isAdmin?: number | boolean | null;
  companyId?: number | null;
  branchID?: number | null;
}): { isAdmin: boolean; companyId: number; branchId: number | null } => {
  const isAdmin =
    row.isAdmin == null ? String(row.Role ?? '').toLowerCase() === 'admin' : Boolean(Number(row.isAdmin));
  const companyId = Number(row.companyId ?? 0) || 0;
  const branch = row.branchID == null ? null : Number(row.branchID);
  // Company admins always see the whole company; their branchID is not a restriction.
  return { isAdmin, companyId, branchId: isAdmin ? null : branch && branch > 0 ? branch : null };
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

    if (!stored || new Date(stored.ExpiresAt) <= new Date()) {
      throw AppError.unauthorized(SESSION_EXPIRED_MESSAGE);
    }
    if (Boolean(stored.IsRevoked)) {
      throw AppError.unauthorized(await revokedSessionMessage(claims.userId, stored.TokenId));
    }

    const [userRows] = await pool.query<RowDataPacket[]>(
      `SELECT u.UserId, u.UserName, u.FullName, u.Role, u.Email, u.IsActive, u.branchID, u.companyId, u.isAdmin,
              b.companyId AS branchCompanyId, cs.company_setting_id AS companyFound
       FROM tblUser u
       LEFT JOIN tblBranch b ON b.branchID = u.branchID
       LEFT JOIN tblCompanySettings cs ON cs.company_setting_id = u.companyId
       WHERE u.UserId = ?`,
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
          companyId: number | null;
          isAdmin: number | boolean | null;
          branchCompanyId: number | null;
          companyFound: number | null;
          branchPublished: number | boolean | null;
        }
      | undefined;

    if (!currentUser || !currentUser.IsActive) {
      throw AppError.unauthorized('Your account is no longer active.');
    }

    const scope = resolveAccessScope(currentUser);
    const denied = checkScopeAssignment({ ...scope, companyFound: currentUser.companyFound != null });
    if (denied) throw AppError.forbidden(denied.replace('Login not allowed', 'Access denied'));
    if (!scope.isAdmin && Number(currentUser.branchCompanyId ?? 0) !== scope.companyId) {
      throw AppError.forbidden('Access denied: your branch does not belong to your company.');
    }

    request.accessToken = token;
    request.user = {
      userId: currentUser.UserId,
      userName: currentUser.UserName,
      fullName: currentUser.FullName ?? currentUser.UserName,
      role: currentUser.Role,
      email: currentUser.Email,
      branchId: scope.branchId,
      isAdmin: scope.isAdmin,
      companyId: scope.companyId,
    };

    const accessScope: AccessScope = { userId: currentUser.UserId, ...scope };
    await enforceRequestScope(request, accessScope);
    // Everything downstream (route handlers, services, pool queries) runs inside this scope.
    runWithScope(accessScope, () => next());
  }
);

/*
 * This function is used to define the requireRoles type.
*/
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

/*
 * This function is used to define the requireBranchAccess type.
*/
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
