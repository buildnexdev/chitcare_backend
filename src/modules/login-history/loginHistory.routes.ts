/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the login history routes.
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
      `SELECT UserId, FullName, UserName FROM tblUser ORDER BY FullName ASC LIMIT 500`
    );
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchName FROM tblBranch WHERE isActive = 1 ORDER BY branchName`
    );
    sendSuccess(response, {
      users: users.map((row) => ({
        userId: Number(row.UserId),
        name: row.FullName || row.UserName,
      })),
      branches: branches.map((row) => ({
        branchId: Number(row.branchID),
        branchName: row.branchName,
      })),
      statuses: ['Success', 'Failed'],
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const userId = Number(request.query.userId);
    const branchId = Number(request.query.branchId);
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const dateFrom = typeof request.query.dateFrom === 'string' ? request.query.dateFrom : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];
    if (search) {
      filters.push(`(h.user_name LIKE ? OR h.employee_code LIKE ? OR h.ip_address LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (Number.isInteger(userId) && userId > 0) {
      filters.push('h.user_id = ?');
      params.push(userId);
    }
    if (Number.isInteger(branchId) && branchId > 0) {
      filters.push('h.branch_id = ?');
      params.push(branchId);
    }
    if (status === 'Success' || status === 'Failed') {
      filters.push('h.login_status = ?');
      params.push(status);
    }
    if (dateFrom) {
      filters.push('DATE(h.login_at) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('DATE(h.login_at) <= ?');
      params.push(dateTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblLoginHistory h WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT h.*, b.branchName
       FROM tblLoginHistory h
       LEFT JOIN tblBranch b ON b.branchID = h.branch_id
       WHERE ${where}
       ORDER BY h.login_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => ({
        loginHistoryId: Number(row.login_history_id),
        userId: row.user_id ? Number(row.user_id) : null,
        userName: row.user_name ?? '',
        employeeId: row.employee_code ?? '',
        branchName: row.branchName ?? null,
        loginDate: row.login_at ? String(row.login_at).slice(0, 10) : null,
        loginTime: row.login_at ? String(row.login_at).slice(11, 19) : null,
        logoutTime: row.logout_at ? String(row.logout_at).slice(11, 19) : null,
        ipAddress: row.ip_address ?? '',
        browser: row.browser ?? '',
        device: row.device ?? '',
        loginStatus: row.login_status,
        failureReason: row.failure_reason ?? '',
        loginAt: row.login_at,
        logoutAt: row.logout_at,
      })),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No login history found');
      return;
    }
    sendSuccess(response, data);
  })
);

export default router;
