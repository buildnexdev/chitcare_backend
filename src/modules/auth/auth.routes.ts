/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the auth routes.
 */
import { Router } from 'express';
import crypto from 'node:crypto';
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
import { revokedSessionMessage } from '../../middlewares/sessionConflict';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';
import { jwtConfig } from '../../config/jwt';
import {
  assertClientData,
  b64url,
  fromB64url,
  parseRegistration,
  randomChallenge,
  rememberChallenge,
  rpFromOrigin,
  takeChallenge,
  verifyAssertion,
  type StoredPublicKey,
} from './webauthn';

const router = Router();

type SessionUser = {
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
};

const clientMeta = (request: { headers: Record<string, unknown>; socket: { remoteAddress?: string } }) => {
  const userAgent = String(request.headers['user-agent'] ?? '');
  const ipAddress =
    (typeof request.headers['x-forwarded-for'] === 'string'
      ? request.headers['x-forwarded-for'].split(',')[0]?.trim()
      : null) ||
    request.socket.remoteAddress ||
    null;
  return {
    ipAddress,
    browser: userAgent.slice(0, 120) || null,
    device: /Mobile|Android|iPhone/i.test(userAgent) ? 'Mobile' : 'Desktop',
  };
};

async function loadSessionUser(userId: number): Promise<SessionUser | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       u.UserId, u.UserName, u.Email, u.FullName, u.PhoneNumber, u.Role, u.IsActive,
       u.branchID, u.employeeCode, u.employeePhoto, u.companyId, u.isAdmin,
       b.companyId AS branchCompanyId,
       cs.company_setting_id AS companyFound
     FROM tblUser u
     LEFT JOIN tblBranch b ON b.branchID = u.branchID
     LEFT JOIN tblCompanySettings cs ON cs.company_setting_id = u.companyId
     WHERE u.UserId = ?
     LIMIT 1`,
    [userId]
  );
  return (rows[0] as SessionUser | undefined) ?? null;
}

async function issueSession(
  request: { headers: Record<string, unknown>; socket: { remoteAddress?: string } },
  user: SessionUser,
  deviceLabel?: string
) {
  if (!user.IsActive) throw AppError.forbidden('User account is inactive. Contact your administrator.');

  const scope = resolveAccessScope(user);
  const scopeProblem =
    checkScopeAssignment({ ...scope, companyFound: user.companyFound != null }) ??
    (!scope.isAdmin && Number(user.branchCompanyId ?? 0) !== scope.companyId
      ? 'Login not allowed: the assigned branch does not belong to the assigned company.'
      : null);
  if (scopeProblem) throw AppError.forbidden(scopeProblem);

  const { ipAddress, browser, device } = clientMeta(request);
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

  await pool.query(`UPDATE tblToken SET IsRevoked = 1 WHERE UserId = ? AND IsRevoked = 0`, [user.UserId]);
  await pool.query(`INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`, [
    user.UserId,
    token,
    expiresAt,
  ]);
  await pool.query(`INSERT INTO tblToken (UserId, Token, ExpiresAt, IsRevoked) VALUES (?, ?, ?, 0)`, [
    user.UserId,
    refreshToken,
    refreshExpiresAt,
  ]);

  await runWithScope({ userId: user.UserId, ...scope }, async () => {
    await pool.query(
      `INSERT INTO tblLoginHistory
         (user_id, user_name, employee_code, branch_id, login_status, ip_address, browser, device)
       VALUES (?, ?, ?, ?, 'Success', ?, ?, ?)`,
      [user.UserId, user.UserName, user.employeeCode, branchId, ipAddress, browser, deviceLabel ?? device]
    );
  });

  return {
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
  };
}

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

    if (!stored || new Date(stored.ExpiresAt) <= new Date()) {
      throw AppError.unauthorized('Refresh token expired. Please sign in again.');
    }
    if (Boolean(stored.IsRevoked)) {
      throw AppError.unauthorized(await revokedSessionMessage(decoded.userId, stored.TokenId));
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

const formatSetupDate = (value: unknown) => {
  const raw = value ? String(value).slice(0, 10) : '';
  const [year, month, day] = raw.split('-');
  if (!year || !month || !day) return '';
  return `${day}/${month}/${year}`;
};

const displayIp = (value: string | null) => {
  if (!value) return '—';
  if (value === '::1') return '127.0.0.1';
  return value.replace(/^::ffff:/i, '');
};

/* Company and financial year choices shown immediately after sign-in. */
router.get(
  '/session-setup',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    const userId = request.user?.userId;
    const companyId = Number(request.user?.companyId ?? 0);
    if (!userId) throw AppError.unauthorized('Please sign in again.');

    const [companies] = await pool.query<RowDataPacket[]>(
      `SELECT company_setting_id, company_name
       FROM tblCompanySettings
       WHERE company_setting_id = ?
       ORDER BY company_name ASC`,
      [companyId]
    );

    const [years] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, start_date, end_date, status
       FROM tblFinancialYear
       WHERE status = 'Active'
       ORDER BY start_date DESC, financial_year_id DESC`
    );

    const [logins] = await pool.query<RowDataPacket[]>(
      `SELECT DATE_FORMAT(login_at, '%d/%m/%Y %H:%i') AS loginAt
       FROM tblLoginHistory
       WHERE user_id = ? AND login_status = 'Success'
       ORDER BY login_history_id DESC
       LIMIT 2`,
      [userId]
    );

    const { ipAddress } = clientMeta(request);
    const previousLogin = logins[1]?.loginAt ?? null;

    sendSuccess(response, {
      companies: companies.map((row) => ({
        companyId: Number(row.company_setting_id),
        companyName: String(row.company_name ?? ''),
      })),
      financialYears: years.map((row) => {
        const start = formatSetupDate(row.start_date);
        const end = formatSetupDate(row.end_date);
        return {
          financialYearId: Number(row.financial_year_id),
          yearCode: row.year_code ?? '',
          yearName: row.year_name ?? '',
          label: start && end ? `${start} - ${end}` : String(row.year_name || row.year_code || 'Financial Year'),
        };
      }),
      ipAddress: displayIp(ipAddress),
      lastLoginTime: previousLogin ? String(previousLogin) : null,
    });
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

router.post(
  '/biometric/register/options',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    const userId = request.user?.userId;
    if (!userId) throw AppError.unauthorized('Please sign in again.');
    const user = await loadSessionUser(userId);
    if (!user?.IsActive) throw AppError.unauthorized('Your account is no longer active.');

    const { rpId } = rpFromOrigin(typeof request.headers.origin === 'string' ? request.headers.origin : undefined);
    const challenge = randomChallenge();
    const challengeId = rememberChallenge('register', challenge, userId);

    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT credential_id FROM tblUserBiometric WHERE user_id = ?`,
      [userId]
    );

    sendSuccess(
      response,
      {
        challengeId,
        challenge,
        rp: { name: 'Chit Solution', id: rpId },
        user: {
          id: b64url(Buffer.from(String(userId))),
          name: user.UserName,
          displayName: user.FullName || user.UserName,
        },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        timeout: 60_000,
        attestation: 'none',
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'required',
          requireResidentKey: true,
        },
        excludeCredentials: existing.map((row) => ({
          type: 'public-key',
          id: String(row.credential_id),
        })),
      },
      'Biometric registration ready'
    );
  })
);

router.post(
  '/biometric/register/verify',
  requireAuthentication,
  asyncHandler(async (request, response) => {
    const userId = request.user?.userId;
    if (!userId) throw AppError.unauthorized('Please sign in again.');

    const challengeId = typeof request.body?.challengeId === 'string' ? request.body.challengeId : '';
    const credentialId = typeof request.body?.id === 'string' ? request.body.id : '';
    const clientDataJSON = typeof request.body?.clientDataJSON === 'string' ? request.body.clientDataJSON : '';
    const attestationObject = typeof request.body?.attestationObject === 'string' ? request.body.attestationObject : '';
    const transports = Array.isArray(request.body?.transports)
      ? request.body.transports.map(String).join(',').slice(0, 120)
      : null;

    const saved = takeChallenge(challengeId, 'register');
    if (!saved || saved.userId !== userId) throw AppError.invalid('Biometric registration expired. Try again.');
    if (!credentialId || !clientDataJSON || !attestationObject) {
      throw AppError.invalid('Biometric registration payload is incomplete.');
    }

    try {
      const { origin, rpId } = rpFromOrigin(typeof request.headers.origin === 'string' ? request.headers.origin : undefined);
      const clientBuf = fromB64url(clientDataJSON);
      assertClientData(clientBuf, { type: 'webauthn.create', challenge: saved.challenge, origin });
      const parsed = parseRegistration(fromB64url(attestationObject));
      const rpHash = crypto.createHash('sha256').update(rpId).digest();
      if (!parsed.rpIdHash.equals(rpHash)) throw new Error('Relying party mismatch.');
      if (parsed.credentialId !== credentialId) throw new Error('Credential id mismatch.');

      await pool.query(
        `INSERT INTO tblUserBiometric (user_id, credential_id, public_key, sign_count, transports)
         VALUES (?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE user_id = VALUES(user_id), public_key = VALUES(public_key), sign_count = VALUES(sign_count), transports = VALUES(transports)`,
        [userId, parsed.credentialId, JSON.stringify(parsed.publicKey), parsed.signCount, transports]
      );
    } catch (error) {
      throw AppError.invalid(error instanceof Error ? error.message : 'Biometric registration failed.');
    }

    sendSuccess(response, { enabled: true }, 'Fingerprint sign-in enabled on this device');
  })
);

router.post(
  '/biometric/login/options',
  asyncHandler(async (request, response) => {
    const { rpId } = rpFromOrigin(typeof request.headers.origin === 'string' ? request.headers.origin : undefined);
    const challenge = randomChallenge();
    const challengeId = rememberChallenge('login', challenge, null);
    sendSuccess(
      response,
      {
        challengeId,
        challenge,
        rpId,
        timeout: 60_000,
        userVerification: 'required',
      },
      'Biometric sign-in ready'
    );
  })
);

router.post(
  '/biometric/login/verify',
  asyncHandler(async (request, response) => {
    const challengeId = typeof request.body?.challengeId === 'string' ? request.body.challengeId : '';
    const credentialId = typeof request.body?.id === 'string' ? request.body.id : '';
    const clientDataJSON = typeof request.body?.clientDataJSON === 'string' ? request.body.clientDataJSON : '';
    const authenticatorData = typeof request.body?.authenticatorData === 'string' ? request.body.authenticatorData : '';
    const signature = typeof request.body?.signature === 'string' ? request.body.signature : '';

    const saved = takeChallenge(challengeId, 'login');
    if (!saved) throw AppError.invalid('Biometric sign-in expired. Try again.');
    if (!credentialId || !clientDataJSON || !authenticatorData || !signature) {
      throw AppError.invalid('Biometric sign-in payload is incomplete.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT user_id, public_key, sign_count FROM tblUserBiometric WHERE credential_id = ? LIMIT 1`,
      [credentialId]
    );
    if (!rows[0]) throw AppError.unauthorized('No fingerprint is registered for this device. Sign in with your password first.');

    try {
      const { origin, rpId } = rpFromOrigin(typeof request.headers.origin === 'string' ? request.headers.origin : undefined);
      const clientBuf = fromB64url(clientDataJSON);
      assertClientData(clientBuf, { type: 'webauthn.get', challenge: saved.challenge, origin });
      const publicKey = JSON.parse(String(rows[0].public_key)) as StoredPublicKey;
      const signCount = verifyAssertion({
        authenticatorData: fromB64url(authenticatorData),
        clientDataJSON: clientBuf,
        signature: fromB64url(signature),
        publicKey,
        rpId,
        expectedSignCount: Number(rows[0].sign_count ?? 0),
      });
      await pool.query(`UPDATE tblUserBiometric SET sign_count = ? WHERE credential_id = ?`, [signCount, credentialId]);
    } catch (error) {
      throw AppError.unauthorized(error instanceof Error ? error.message : 'Biometric sign-in failed.');
    }

    const user = await loadSessionUser(Number(rows[0].user_id));
    if (!user) throw AppError.unauthorized('Account not found.');
    const session = await issueSession(request, user, 'Biometric');
    sendSuccess(response, session, 'Login successful');
  })
);

export default router;
