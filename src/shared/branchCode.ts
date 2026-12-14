/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the branch code for the shared.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../database/db';
import { AppError } from './AppError';

/*
 * This function is used to define the branchCodePrefix type.
*/
export const branchCodePrefix = (branchName: string) => {
  const words = branchName
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'XX';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return words
    .map((word) => word[0])
    .join('')
    .toUpperCase();
};

/** Next "<branch initials>-NNN" code for the given table/column, e.g. "TB-001". */
export const nextBranchScopedCode = async (
  branchId: number,
  table: 'tblGuarantor' | 'tblAgent',
  column: 'guarantor_code' | 'agent_code'
) => {
  const [branchRows] = await pool.query<RowDataPacket[]>(
    `SELECT branchName FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  if (!branchRows[0]) throw AppError.notFound('Branch not found.');

  const prefix = branchCodePrefix(String(branchRows[0].branchName ?? ''));
  const [codeRows] = await pool.query<RowDataPacket[]>(
    `SELECT ${column} AS code FROM ${table} WHERE ${column} LIKE ?`,
    [`${prefix}-%`]
  );
  const pattern = new RegExp(`^${prefix}-(\\d+)$`);
  const maxNo = codeRows.reduce((max, row) => {
    const match = pattern.exec(String(row.code ?? ''));
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);

  return { prefix, code: `${prefix}-${String(maxNo + 1).padStart(3, '0')}` };
};
