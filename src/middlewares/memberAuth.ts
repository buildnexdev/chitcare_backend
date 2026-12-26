/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 26/12/2026
 * @description JWT auth for the member mobile app (separate from staff tblUser sessions).
 */
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { RowDataPacket } from 'mysql2/promise';
import { jwtConfig } from '../config/jwt';
import { pool } from '../database/db';
import { AppError } from '../shared/AppError';
import { asyncHandler } from './errorHandler';

export type MemberAuth = {
  memberId: number;
  memberCode: string;
  memberName: string;
};

declare module 'express-serve-static-core' {
  interface Request {
    member?: MemberAuth;
  }
}

type MemberJwt = {
  memberId?: number;
  role?: string;
  typ?: string;
};

export const createMemberAccessToken = (memberId: number): string =>
  jwt.sign(
    {
      sub: `member:${memberId}`,
      memberId,
      role: 'Member',
      typ: 'member',
    },
    jwtConfig.secret,
    {
      algorithm: jwtConfig.algorithm,
      expiresIn: jwtConfig.accessExpiresIn as jwt.SignOptions['expiresIn'],
      issuer: jwtConfig.issuer,
      audience: jwtConfig.audience,
    }
  );

export const requireMemberAuthentication = asyncHandler(
  async (request: Request, _response: Response, next: NextFunction) => {
    const authorization = request.get('authorization');
    const token = authorization?.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    if (!token) {
      throw AppError.unauthorized('A valid Bearer JWT token is required.');
    }

    let claims: MemberJwt;
    try {
      claims = jwt.verify(token, jwtConfig.secret, {
        algorithms: [jwtConfig.algorithm],
        issuer: jwtConfig.issuer,
        audience: jwtConfig.audience,
      }) as MemberJwt;
    } catch {
      throw AppError.unauthorized('Invalid or expired token.');
    }

    const memberId = Number(claims.memberId);
    if (!memberId || claims.typ !== 'member') {
      throw AppError.unauthorized('Invalid member token.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT member_id, member_code, member_name, status, isActive, isPublish
       FROM tblMember
       WHERE member_id = ?
       LIMIT 1`,
      [memberId]
    );
    const row = rows[0];
    if (!row || Number(row.isPublish) === 0 || Number(row.isActive) === 0) {
      throw AppError.unauthorized('Your member account is no longer active.');
    }
    if (String(row.status ?? '').toLowerCase() === 'inactive') {
      throw AppError.unauthorized('Your member account is inactive.');
    }

    request.member = {
      memberId: Number(row.member_id),
      memberCode: String(row.member_code ?? ''),
      memberName: String(row.member_name ?? ''),
    };
    next();
  }
);
