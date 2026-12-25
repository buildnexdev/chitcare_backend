/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the access control routes.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { permissionPathIndex } from './permissionCatalog';
import { loadEffectiveAccess, userHasPermission } from './permissionAccess';

const router = Router();

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the buildPermissionTree type.
*/
const buildPermissionTree = (
  permissions: RowDataPacket[],
  allowedIds: Set<number>
) => {
  type ActionNode = {
    permissionId: number;
    actionKey: string;
    actionName: string;
    allowed: boolean;
  };
  type PageNode = {
    pageKey: string;
    pageName: string;
    path: string;
    actions: ActionNode[];
  };
  type SubModuleNode = {
    subModuleKey: string;
    subModuleName: string;
    pages: Map<string, PageNode>;
  };
  type ModuleNode = {
    moduleKey: string;
    moduleName: string;
    subModules: Map<string, SubModuleNode>;
  };

  const modules = new Map<string, ModuleNode>();
  const moduleOrder = [
    'dashboard',
    'masters',
    'transactions',
    'utilities',
    'reports',
    'consolidation',
    'security',
    'hr',
  ];
  const paths = permissionPathIndex();

  for (const row of permissions) {
    const moduleKey = String(row.module_key);
    if (!modules.has(moduleKey)) {
      modules.set(moduleKey, {
        moduleKey,
        moduleName: String(row.module_name),
        subModules: new Map(),
      });
    }
    const module = modules.get(moduleKey)!;
    const subModuleKey = String(row.sub_module_key || 'general');
    const subModuleName = String(row.sub_module_name || 'General');
    if (!module.subModules.has(subModuleKey)) {
      module.subModules.set(subModuleKey, {
        subModuleKey,
        subModuleName,
        pages: new Map(),
      });
    }
    const subModule = module.subModules.get(subModuleKey)!;
    const pageKey = String(row.page_key);
    if (!subModule.pages.has(pageKey)) {
      subModule.pages.set(pageKey, {
        pageKey,
        pageName: String(row.page_name),
        path: paths.get(`${moduleKey}|${pageKey}`) ?? '',
        actions: [],
      });
    }
    subModule.pages.get(pageKey)!.actions.push({
      permissionId: Number(row.permission_id),
      actionKey: String(row.action_key),
      actionName: String(row.action_name),
      allowed: allowedIds.has(Number(row.permission_id)),
    });
  }

  const sortedModules = Array.from(modules.values()).sort((a, b) => {
    const ai = moduleOrder.indexOf(a.moduleKey);
    const bi = moduleOrder.indexOf(b.moduleKey);
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });

  return sortedModules.map((module) => ({
    moduleKey: module.moduleKey,
    moduleName: module.moduleName,
    subModules: Array.from(module.subModules.values()).map((subModule) => ({
      subModuleKey: subModule.subModuleKey,
      subModuleName: subModule.subModuleName,
      pageCount: subModule.pages.size,
      pages: Array.from(subModule.pages.values()),
    })),
  }));
};

router.use(requireAuthentication);

router.get(
  '/me',
  asyncHandler(async (request, response) => {
    if (!request.user) throw AppError.unauthorized('A valid Bearer JWT token is required.');
    const access = await loadEffectiveAccess(request.user);
    sendSuccess(response, access, 'Permissions loaded.');
  })
);

const PERMISSION_PAGE = '/user-access/user-access-control';

const assertPermissionPage = async (
  request: { user?: { userId: number; role: string; isAdmin?: boolean } },
  actionKey: 'view' | 'edit'
) => {
  if (!request.user) throw AppError.unauthorized('A valid Bearer JWT token is required.');
  const allowed = await userHasPermission(request.user, PERMISSION_PAGE, actionKey);
  if (!allowed) {
    throw AppError.forbidden('You do not have permission to manage role permissions.');
  }
};

router.get(
  '/matrix',
  asyncHandler(async (request, response) => {
    await assertPermissionPage(request, 'view');
    const roleId = intOrNull(request.query.roleId);
    const [permissions] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPermission WHERE status = 'Active' ORDER BY sort_order ASC, permission_id ASC`
    );
    const allowedIds = new Set<number>();
    if (roleId) {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT permission_id FROM tblRolePermission WHERE role_id = ? AND is_allowed = 1`,
        [roleId]
      );
      for (const row of rows) allowedIds.add(Number(row.permission_id));
    }

    const [roles] = await pool.query<RowDataPacket[]>(
      `SELECT roleID, roleCode, roleName, isActive FROM tblRole ORDER BY roleName ASC`
    );

    sendSuccess(response, {
      roles: roles.map((row) => ({
        roleId: Number(row.roleID),
        roleCode: row.roleCode,
        roleName: row.roleName,
        isActive: Boolean(row.isActive),
      })),
      tree: buildPermissionTree(permissions, allowedIds),
      selectedRoleId: roleId,
    });
  })
);

router.put(
  '/matrix/:roleId',
  asyncHandler(async (request, response) => {
    await assertPermissionPage(request, 'edit');
    const roleId = Number(request.params.roleId);
    if (!Number.isInteger(roleId) || roleId < 1) throw AppError.invalid('Invalid roleId.');
    const permissionIds = Array.isArray(request.body?.permissionIds)
      ? request.body.permissionIds
          .map((value: unknown) => Number(value))
          .filter((value: number) => Number.isInteger(value) && value > 0)
      : [];

    const [roleRows] = await pool.query<RowDataPacket[]>(
      `SELECT roleID FROM tblRole WHERE roleID = ? LIMIT 1`,
      [roleId]
    );
    if (!roleRows[0]) throw AppError.notFound('Role not found.');

    if (permissionIds.length > 0) {
      const placeholders = permissionIds.map(() => '?').join(',');
      const [validRows] = await pool.query<RowDataPacket[]>(
        `SELECT permission_id FROM tblPermission
         WHERE status = 'Active' AND permission_id IN (${placeholders})`,
        permissionIds
      );
      const validIds = new Set(validRows.map((row) => Number(row.permission_id)));
      const invalid = permissionIds.filter((id: number) => !validIds.has(id));
      if (invalid.length > 0) {
        throw AppError.validation('One or more permission IDs are invalid.');
      }
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`DELETE FROM tblRolePermission WHERE role_id = ?`, [roleId]);
      if (permissionIds.length > 0) {
        const values = permissionIds.map((permissionId: number) => [roleId, permissionId, 1]);
        await connection.query(
          `INSERT INTO tblRolePermission (role_id, permission_id, is_allowed) VALUES ?`,
          [values]
        );
      }
      await connection.commit();
      sendSuccess(response, { roleId, permissionCount: permissionIds.length }, 'Permissions saved.');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.get(
  '/assignments',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;
    const filters = ['1=1'];
    const params: Array<string | number> = [];
    if (search) {
      filters.push(`(u.FullName LIKE ? OR u.UserName LIKE ? OR r.roleName LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblUserRoleAssignment a
       LEFT JOIN tblUser u ON u.UserId = a.user_id
       LEFT JOIN tblRole r ON r.roleID = a.role_id
       WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT a.*, u.FullName AS employee_name, u.UserName AS username, u.employeeCode,
              r.roleName, r.roleCode, b.branchName
       FROM tblUserRoleAssignment a
       LEFT JOIN tblUser u ON u.UserId = a.user_id
       LEFT JOIN tblRole r ON r.roleID = a.role_id
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       WHERE ${where}
       ORDER BY a.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = {
      data: rows.map((row) => ({
        assignmentId: Number(row.assignment_id),
        userId: Number(row.user_id),
        employeeName: row.employee_name ?? '',
        username: row.username ?? '',
        employeeCode: row.employeeCode ?? '',
        roleId: Number(row.role_id),
        roleName: row.roleName ?? '',
        roleCode: row.roleCode ?? '',
        branchId: row.branch_id ? Number(row.branch_id) : null,
        branchName: row.branchName ?? null,
        effectiveFrom: row.effective_from ? String(row.effective_from).slice(0, 10) : null,
        effectiveTo: row.effective_to ? String(row.effective_to).slice(0, 10) : null,
        remarks: row.remarks ?? '',
        status: row.status,
      })),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No assignments found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/assignments/lookups',
  asyncHandler(async (_request, response) => {
    const [users] = await pool.query<RowDataPacket[]>(
      `SELECT UserId, FullName, UserName, employeeCode, branchID
       FROM tblUser WHERE IsActive = 1 ORDER BY FullName ASC LIMIT 500`
    );
    const [roles] = await pool.query<RowDataPacket[]>(
      `SELECT roleID, roleCode, roleName FROM tblRole WHERE isActive = 1 ORDER BY roleName`
    );
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchCode, branchName FROM tblBranch WHERE isActive = 1 ORDER BY branchName`
    );
    sendSuccess(response, {
      users: users.map((row) => ({
        userId: Number(row.UserId),
        employeeName: row.FullName ?? row.UserName,
        username: row.UserName,
        employeeCode: row.employeeCode ?? '',
        branchId: row.branchID ? Number(row.branchID) : null,
      })),
      roles: roles.map((row) => ({
        roleId: Number(row.roleID),
        roleCode: row.roleCode,
        roleName: row.roleName,
      })),
      branches: branches.map((row) => ({
        branchId: Number(row.branchID),
        branchCode: row.branchCode,
        branchName: row.branchName,
      })),
    });
  })
);

router.get(
  '/assignments/:assignmentId',
  asyncHandler(async (request, response) => {
    const assignmentId = Number(request.params.assignmentId);
    if (!Number.isInteger(assignmentId) || assignmentId < 1) {
      throw AppError.invalid('Invalid assignmentId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT a.*, u.FullName AS employee_name, u.UserName AS username, u.employeeCode,
              r.roleName, r.roleCode, b.branchName
       FROM tblUserRoleAssignment a
       LEFT JOIN tblUser u ON u.UserId = a.user_id
       LEFT JOIN tblRole r ON r.roleID = a.role_id
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       WHERE a.assignment_id = ?
       LIMIT 1`,
      [assignmentId]
    );
    if (!rows[0]) throw AppError.notFound('Assignment not found.');

    const [permissions] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPermission WHERE status = 'Active' ORDER BY sort_order ASC`
    );
    const [rolePerms] = await pool.query<RowDataPacket[]>(
      `SELECT permission_id FROM tblRolePermission WHERE role_id = ? AND is_allowed = 1`,
      [rows[0].role_id]
    );
    const [overrides] = await pool.query<RowDataPacket[]>(
      `SELECT permission_id, override_type FROM tblUserPermissionOverride WHERE assignment_id = ?`,
      [assignmentId]
    );
    const roleAllowed = new Set(rolePerms.map((row) => Number(row.permission_id)));
    const additional = overrides
      .filter((row) => row.override_type === 'Allow')
      .map((row) => Number(row.permission_id));
    const restricted = overrides
      .filter((row) => row.override_type === 'Deny')
      .map((row) => Number(row.permission_id));

    const [history] = await pool.query<RowDataPacket[]>(
      `SELECT a.assignment_id, a.status, a.effective_from, a.effective_to, a.updated_at,
              r.roleName, b.branchName
       FROM tblUserRoleAssignment a
       LEFT JOIN tblRole r ON r.roleID = a.role_id
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       WHERE a.user_id = ?
       ORDER BY a.updated_at DESC
       LIMIT 20`,
      [rows[0].user_id]
    );

    sendSuccess(response, {
      assignment: {
        assignmentId: Number(rows[0].assignment_id),
        userId: Number(rows[0].user_id),
        employeeName: rows[0].employee_name ?? '',
        username: rows[0].username ?? '',
        employeeCode: rows[0].employeeCode ?? '',
        roleId: Number(rows[0].role_id),
        roleName: rows[0].roleName ?? '',
        roleCode: rows[0].roleCode ?? '',
        branchId: rows[0].branch_id ? Number(rows[0].branch_id) : null,
        branchName: rows[0].branchName ?? null,
        effectiveFrom: rows[0].effective_from
          ? String(rows[0].effective_from).slice(0, 10)
          : null,
        effectiveTo: rows[0].effective_to ? String(rows[0].effective_to).slice(0, 10) : null,
        remarks: rows[0].remarks ?? '',
        status: rows[0].status,
      },
      rolePermissions: buildPermissionTree(permissions, roleAllowed),
      additionalPermissionIds: additional,
      restrictedPermissionIds: restricted,
      permissionCatalog: permissions.map((row) => ({
        permissionId: Number(row.permission_id),
        moduleName: row.module_name,
        pageName: row.page_name,
        actionName: row.action_name,
      })),
      history: history.map((row) => ({
        assignmentId: Number(row.assignment_id),
        roleName: row.roleName,
        branchName: row.branchName,
        status: row.status,
        effectiveFrom: row.effective_from ? String(row.effective_from).slice(0, 10) : null,
        effectiveTo: row.effective_to ? String(row.effective_to).slice(0, 10) : null,
        updatedAt: row.updated_at,
      })),
    });
  })
);

router.post(
  '/assignments',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const userId = intOrNull(body.userId);
    const roleId = intOrNull(body.roleId);
    const branchId = intOrNull(body.branchId);
    const effectiveFrom = emptyToNull(body.effectiveFrom);
    const effectiveTo = emptyToNull(body.effectiveTo);
    const remarks = emptyToNull(body.remarks);
    const status = emptyToNull(body.status) === 'Inactive' ? 'Inactive' : 'Active';
    const additionalPermissionIds = Array.isArray(body.additionalPermissionIds)
      ? body.additionalPermissionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const restrictedPermissionIds = Array.isArray(body.restrictedPermissionIds)
      ? body.restrictedPermissionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    if (!userId || !roleId) throw AppError.validation('User and role are required.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblUserRoleAssignment
           (user_id, role_id, branch_id, effective_from, effective_to, remarks, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          userId,
          roleId,
          branchId,
          effectiveFrom,
          effectiveTo,
          remarks,
          status,
          request.user?.userId ?? null,
        ]
      );
      const assignmentId = Number(result.insertId);
      for (const permissionId of additionalPermissionIds) {
        await connection.query(
          `INSERT INTO tblUserPermissionOverride (assignment_id, user_id, permission_id, override_type)
           VALUES (?, ?, ?, 'Allow')`,
          [assignmentId, userId, permissionId]
        );
      }
      for (const permissionId of restrictedPermissionIds) {
        await connection.query(
          `INSERT INTO tblUserPermissionOverride (assignment_id, user_id, permission_id, override_type)
           VALUES (?, ?, ?, 'Deny')`,
          [assignmentId, userId, permissionId]
        );
      }
      const [roleRow] = await connection.query<RowDataPacket[]>(
        `SELECT roleName FROM tblRole WHERE roleID = ? LIMIT 1`,
        [roleId]
      );
      if (roleRow[0]?.roleName) {
        await connection.query(`UPDATE tblUser SET Role = ? WHERE UserId = ?`, [
          roleRow[0].roleName,
          userId,
        ]);
      }
      if (branchId) {
        await connection.query(`UPDATE tblUser SET branchID = ? WHERE UserId = ?`, [
          branchId,
          userId,
        ]);
      }
      await connection.commit();
      sendSuccess(response, { assignmentId }, 'User rights assigned.');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/assignments/:assignmentId',
  asyncHandler(async (request, response) => {
    const assignmentId = Number(request.params.assignmentId);
    if (!Number.isInteger(assignmentId) || assignmentId < 1) {
      throw AppError.invalid('Invalid assignmentId.');
    }
    const body = request.body ?? {};
    const roleId = intOrNull(body.roleId);
    const branchId = intOrNull(body.branchId);
    const effectiveFrom = emptyToNull(body.effectiveFrom);
    const effectiveTo = emptyToNull(body.effectiveTo);
    const remarks = emptyToNull(body.remarks);
    const status = emptyToNull(body.status) === 'Inactive' ? 'Inactive' : 'Active';
    const additionalPermissionIds = Array.isArray(body.additionalPermissionIds)
      ? body.additionalPermissionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];
    const restrictedPermissionIds = Array.isArray(body.restrictedPermissionIds)
      ? body.restrictedPermissionIds.map(Number).filter((n: number) => Number.isInteger(n) && n > 0)
      : [];

    if (!roleId) throw AppError.validation('Role is required.');

    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblUserRoleAssignment WHERE assignment_id = ? LIMIT 1`,
      [assignmentId]
    );
    if (!existing[0]) throw AppError.notFound('Assignment not found.');
    const userId = Number(existing[0].user_id);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblUserRoleAssignment
         SET role_id = ?, branch_id = ?, effective_from = ?, effective_to = ?, remarks = ?, status = ?
         WHERE assignment_id = ?`,
        [roleId, branchId, effectiveFrom, effectiveTo, remarks, status, assignmentId]
      );
      await connection.query(`DELETE FROM tblUserPermissionOverride WHERE assignment_id = ?`, [
        assignmentId,
      ]);
      for (const permissionId of additionalPermissionIds) {
        await connection.query(
          `INSERT INTO tblUserPermissionOverride (assignment_id, user_id, permission_id, override_type)
           VALUES (?, ?, ?, 'Allow')`,
          [assignmentId, userId, permissionId]
        );
      }
      for (const permissionId of restrictedPermissionIds) {
        await connection.query(
          `INSERT INTO tblUserPermissionOverride (assignment_id, user_id, permission_id, override_type)
           VALUES (?, ?, ?, 'Deny')`,
          [assignmentId, userId, permissionId]
        );
      }
      const [roleRow] = await connection.query<RowDataPacket[]>(
        `SELECT roleName FROM tblRole WHERE roleID = ? LIMIT 1`,
        [roleId]
      );
      if (roleRow[0]?.roleName) {
        await connection.query(`UPDATE tblUser SET Role = ? WHERE UserId = ?`, [
          roleRow[0].roleName,
          userId,
        ]);
      }
      if (branchId) {
        await connection.query(`UPDATE tblUser SET branchID = ? WHERE UserId = ?`, [
          branchId,
          userId,
        ]);
      }
      await connection.commit();
      sendSuccess(response, { assignmentId }, 'Assignment updated.');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.post(
  '/assignments/copy-from-role',
  asyncHandler(async (request, response) => {
    const roleId = intOrNull(request.body?.roleId);
    if (!roleId) throw AppError.validation('Role is required.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT permission_id FROM tblRolePermission WHERE role_id = ? AND is_allowed = 1`,
      [roleId]
    );
    sendSuccess(
      response,
      { permissionIds: rows.map((row) => Number(row.permission_id)) },
      'Role permissions loaded.'
    );
  })
);

export default router;
