/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 25/12/2026
 * @description Resolves the signed-in user's effective page permissions.
*/
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { permissionPathIndex } from './permissionCatalog';

/**
 * @description Effective permission type
*/
export type EffectivePermission = {
  permissionId: number;
  moduleKey: string;
  pageKey: string;
  pageName: string;
  path: string;
  actionKey: string;
};

/**
 * @description Effective access type
*/
export type EffectiveAccess = {
  unrestricted: boolean;
  roleId: number | null;
  roleName: string | null;
  permissions: EffectivePermission[];
};

/**
 * @description Today's date
 */
const today = () => new Date().toISOString().slice(0, 10);

/**
 * @description Resolve role
 */
const resolveRole = async (userId: number, roleName: string) => {
  const [assignments] = await pool.query<RowDataPacket[]>(
    `SELECT a.role_id, r.roleName
     FROM tblUserRoleAssignment a
     INNER JOIN tblRole r ON r.roleID = a.role_id
     WHERE a.user_id = ?
       AND a.status = 'Active'
       AND r.isActive = 1
       AND (a.effective_from IS NULL OR a.effective_from <= ?)
       AND (a.effective_to IS NULL OR a.effective_to >= ?)
     ORDER BY a.updated_at DESC, a.assignment_id DESC
     LIMIT 1`,
    [userId, today(), today()]
  );
  if (assignments[0]) {
    return {
      roleId: Number(assignments[0].role_id),
      roleName: String(assignments[0].roleName ?? ''),
      assignmentId: null as number | null,
    };
  }

  const [roles] = await pool.query<RowDataPacket[]>(
    `SELECT roleID, roleName
     FROM tblRole
     WHERE isActive = 1 AND (LOWER(roleName) = LOWER(?) OR LOWER(roleCode) = LOWER(?))
     LIMIT 1`,
    [roleName, roleName]
  );
  if (!roles[0]) return { roleId: null, roleName: roleName || null, assignmentId: null };
  return {
    roleId: Number(roles[0].roleID),
    roleName: String(roles[0].roleName ?? roleName),
    assignmentId: null,
  };
};

/**
 * @description Active assignment ID
 */
const activeAssignmentId = async (userId: number, roleId: number | null) => {
  if (!roleId) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT assignment_id
     FROM tblUserRoleAssignment
     WHERE user_id = ? AND role_id = ? AND status = 'Active'
       AND (effective_from IS NULL OR effective_from <= ?)
       AND (effective_to IS NULL OR effective_to >= ?)
     ORDER BY updated_at DESC, assignment_id DESC
     LIMIT 1`,
    [userId, roleId, today(), today()]
  );
  return rows[0] ? Number(rows[0].assignment_id) : null;
};

/**
 * @description Load effective access
 */
export const loadEffectiveAccess = async (user: {
  userId: number;
  role: string;
  isAdmin?: boolean;
}): Promise<EffectiveAccess> => {
  const admin =
    Boolean(user.isAdmin) || String(user.role ?? '').trim().toLowerCase() === 'admin';
  const role = await resolveRole(user.userId, user.role);
  if (admin) {
    return {
      unrestricted: true,
      roleId: role.roleId,
      roleName: role.roleName ?? 'Admin',
      permissions: [],
    };
  }

  const allowed = new Set<number>();
  if (role.roleId) {
    const [roleRows] = await pool.query<RowDataPacket[]>(
      `SELECT permission_id FROM tblRolePermission WHERE role_id = ? AND is_allowed = 1`,
      [role.roleId]
    );
    for (const row of roleRows) allowed.add(Number(row.permission_id));
  }

  const assignmentId = await activeAssignmentId(user.userId, role.roleId);
  if (assignmentId) {
    const [overrides] = await pool.query<RowDataPacket[]>(
      `SELECT permission_id, override_type
       FROM tblUserPermissionOverride
       WHERE assignment_id = ?`,
      [assignmentId]
    );
    for (const row of overrides) {
      const id = Number(row.permission_id);
      if (row.override_type === 'Allow') allowed.add(id);
      if (row.override_type === 'Deny') allowed.delete(id);
    }
  }

  if (allowed.size === 0) {
    return {
      unrestricted: false,
      roleId: role.roleId,
      roleName: role.roleName,
      permissions: [],
    };
  }

  const ids = Array.from(allowed);
  const placeholders = ids.map(() => '?').join(',');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT permission_id, module_key, page_key, page_name, action_key
     FROM tblPermission
     WHERE status = 'Active' AND permission_id IN (${placeholders})`,
    ids
  );
  const paths = permissionPathIndex();
  return {
    unrestricted: false,
    roleId: role.roleId,
    roleName: role.roleName,
    permissions: rows.map((row) => ({
      permissionId: Number(row.permission_id),
      moduleKey: String(row.module_key),
      pageKey: String(row.page_key),
      pageName: String(row.page_name),
      path: paths.get(`${row.module_key}|${row.page_key}`) ?? '',
      actionKey: String(row.action_key),
    })),
  };
};

/**
 * @description User has permission
 */
export const userHasPermission = async (
  user: { userId: number; role: string; isAdmin?: boolean },
  path: string,
  actionKey: string
) => {
  const access = await loadEffectiveAccess(user);
  if (access.unrestricted) return true;
  return access.permissions.some(
    (item) => item.path === path && item.actionKey === actionKey
  );
};
