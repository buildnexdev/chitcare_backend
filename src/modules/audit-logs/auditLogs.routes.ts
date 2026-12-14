/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the audit logs routes.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [users] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT user_id, user_name FROM tblAuditLog WHERE user_id IS NOT NULL ORDER BY user_name ASC LIMIT 300`
    );
    const [modules] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT module_name FROM tblAuditLog ORDER BY module_name ASC`
    );
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchName FROM tblBranch WHERE isActive = 1 ORDER BY branchName`
    );
    sendSuccess(response, {
      users: users.map((row) => ({
        userId: Number(row.user_id),
        name: row.user_name,
      })),
      modules: modules.map((row) => row.module_name),
      actions: ['Create', 'Update', 'Delete', 'Approve', 'Reject', 'Cancel', 'Login', 'Logout'],
      branches: branches.map((row) => ({
        branchId: Number(row.branchID),
        branchName: row.branchName,
      })),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const userId = Number(request.query.userId);
    const branchId = Number(request.query.branchId);
    const moduleName =
      typeof request.query.moduleName === 'string' ? request.query.moduleName.trim() : '';
    const action = typeof request.query.action === 'string' ? request.query.action.trim() : '';
    const dateFrom = typeof request.query.dateFrom === 'string' ? request.query.dateFrom : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];
    if (search) {
      filters.push(
        `(a.user_name LIKE ? OR a.module_name LIKE ? OR a.page_name LIKE ? OR a.record_id LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (Number.isInteger(userId) && userId > 0) {
      filters.push('a.user_id = ?');
      params.push(userId);
    }
    if (Number.isInteger(branchId) && branchId > 0) {
      filters.push('a.branch_id = ?');
      params.push(branchId);
    }
    if (moduleName) {
      filters.push('a.module_name = ?');
      params.push(moduleName);
    }
    if (action) {
      filters.push('a.action_name = ?');
      params.push(action);
    }
    if (dateFrom) {
      filters.push('DATE(a.created_at) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('DATE(a.created_at) <= ?');
      params.push(dateTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAuditLog a WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT a.*, b.branchName
       FROM tblAuditLog a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       WHERE ${where}
       ORDER BY a.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => ({
        auditLogId: Number(row.audit_log_id),
        userId: row.user_id ? Number(row.user_id) : null,
        userName: row.user_name ?? '',
        moduleName: row.module_name,
        pageName: row.page_name ?? '',
        action: row.action_name,
        recordId: row.record_id ?? '',
        oldValue: row.old_value ?? '',
        newValue: row.new_value ?? '',
        branchName: row.branchName ?? null,
        ipAddress: row.ip_address ?? '',
        dateTime: row.created_at,
      })),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No audit logs found');
      return;
    }
    sendSuccess(response, data);
  })
);

export default router;
