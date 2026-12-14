/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the scope guard for the access scope.
 */
import type { Request } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { AppError } from '../AppError';
import type { AccessScope } from './scopeContext';

/*
  Guards request input (query string + body) that names a branch.
    Branch user : the only branch id they may send is their own.
    Company admin: any branch id must belong to their company.
  Values like "", 0, null, "all" mean "no specific branch" and are allowed - SQL scoping still applies.
*/

const BRANCH_KEY = /branch_?ids?$/i;
const MAX_DEPTH = 5;

const companyBranches = new Map<number, { at: number; ids: Set<number> }>();
const CACHE_MS = 15_000;

/*
 * This function is used to define the branchesOfCompany type.
*/
const branchesOfCompany = async (companyId: number): Promise<Set<number>> => {
  const hit = companyBranches.get(companyId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.ids;
  // Called outside any request scope, so the pool is not rewritten here.
  const [rows] = await pool.query<RowDataPacket[]>('SELECT branchID FROM tblBranch WHERE companyId = ?', [companyId]);
  const ids = new Set<number>(rows.map((row) => Number(row.branchID)));
  companyBranches.set(companyId, { at: Date.now(), ids });
  return ids;
};

/*
 * This function is used to define the forgetCompanyBranches type.
*/
export const forgetCompanyBranches = (companyId?: number): void => {
  if (companyId == null) companyBranches.clear();
  else companyBranches.delete(companyId);
};

/*
 * This function is used to define the numbersIn type.
*/
const numbersIn = (value: unknown): number[] => {
  if (value == null) return [];
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? [value] : [];
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((part) => part.trim())
      .filter((part) => /^\d+$/.test(part))
      .map(Number)
      .filter((n) => n > 0);
  }
  if (Array.isArray(value)) return value.flatMap(numbersIn);
  return [];
};

/*
 * This function is used to define the collectBranchIds type.
*/
const collectBranchIds = (input: unknown, depth = 0, out: number[] = []): number[] => {
  if (!input || typeof input !== 'object' || depth > MAX_DEPTH) return out;
  if (Array.isArray(input)) {
    for (const item of input) collectBranchIds(item, depth + 1, out);
    return out;
  }
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (BRANCH_KEY.test(key)) out.push(...numbersIn(value));
    else if (value && typeof value === 'object') collectBranchIds(value, depth + 1, out);
  }
  return out;
};

/*
 * This function is used to define the enforceRequestScope type.
*/
export const enforceRequestScope = async (request: Request, scope: AccessScope): Promise<void> => {
  const requested = [...collectBranchIds(request.query), ...collectBranchIds(request.body)];
  if (requested.length === 0) return;

  if (!scope.isAdmin) {
    if (requested.some((id) => id !== scope.branchId)) {
      throw AppError.forbidden('Access denied: you can only work with your own branch.');
    }
    return;
  }

  let allowed = await branchesOfCompany(scope.companyId);
  if (requested.some((id) => !allowed.has(id))) {
    // a branch may have been created moments ago - re-read before refusing
    forgetCompanyBranches(scope.companyId);
    allowed = await branchesOfCompany(scope.companyId);
  }
  if (requested.some((id) => !allowed.has(id))) {
    throw AppError.forbidden('Access denied: that branch does not belong to your company.');
  }
};
