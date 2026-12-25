/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 25/12/2026
 * @description Detects when a revoked session was replaced by a sign-in on another device.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../database/db';

export const OTHER_DEVICE_MESSAGE = 'This account was signed in on another device.';
export const SESSION_EXPIRED_MESSAGE = 'Session expired. Please sign in again.';

export async function revokedSessionMessage(userId: number, tokenId: number): Promise<string> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT TokenId
     FROM tblToken
     WHERE UserId = ? AND IsRevoked = 0 AND ExpiresAt > NOW() AND TokenId > ?
     LIMIT 1`,
    [userId, tokenId]
  );
  return rows[0] ? OTHER_DEVICE_MESSAGE : SESSION_EXPIRED_MESSAGE;
}
