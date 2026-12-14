/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the scope context for the access scope.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

/*
  Access scope of the signed-in user (read from tblUser on every request, never from the client).
    Company admin : isAdmin = true,  companyId > 0           -> every branch of that company
    Branch user   : isAdmin = false, companyId > 0, branchId -> that branch of that company only
*/
export type AccessScope = {
  userId: number;
  isAdmin: boolean;
  companyId: number;
  branchId: number | null;
};

const storage = new AsyncLocalStorage<AccessScope>();

/*
 * This function is used to define the getAccessScope type.
*/
export const getAccessScope = (): AccessScope | undefined => storage.getStore();

export const runWithScope = <T>(scope: AccessScope, fn: () => T): T => storage.run(scope, fn);

/** Never throws; used to describe a user that is not allowed to sign in. */
export const checkScopeAssignment = (input: {
  isAdmin: boolean;
  companyId: number;
  branchId: number | null;
  /** false when no tblCompanySettings row exists for companyId (undefined = not checked) */
  companyFound?: boolean;
}): string | null => {
  if (!Number.isInteger(input.companyId) || input.companyId <= 0) {
    return input.isAdmin
      ? 'Login not allowed: no company is assigned to this administrator account. Contact your system owner.'
      : 'Login not allowed: no company is assigned to this user. Contact your administrator.';
  }
  if (input.companyFound === false) {
    return 'Login not allowed: the assigned company does not exist. Contact your system owner.';
  }
  if (!input.isAdmin && (input.branchId == null || !Number.isInteger(input.branchId) || input.branchId <= 0)) {
    return 'Login not allowed: no branch is assigned to this user. Contact your administrator.';
  }
  return null;
};
