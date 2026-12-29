/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 26/12/2026
 * @description Staff list of Join Now enquiries from the public website.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();
router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];
    if (search) {
      filters.push(
        `(e.member_name LIKE ? OR e.mobile_number LIKE ? OR e.group_name LIKE ? OR e.location LIKE ? OR e.branch_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    const where = filters.join(' AND ');

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblWebsiteEnquiry e WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         e.enquiry_id, e.member_name, e.father_name, e.mobile_number, e.location,
         e.address, e.email, e.chit_amount, e.group_id, e.group_name,
         e.branch_id, e.branch_name, e.status, e.created_at
       FROM tblWebsiteEnquiry e
       WHERE ${where}
       ORDER BY e.created_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => ({
        enquiryId: Number(row.enquiry_id),
        memberName: row.member_name ?? '',
        fatherName: row.father_name ?? '',
        mobileNumber: row.mobile_number ?? '',
        location: row.location ?? '',
        address: row.address ?? '',
        email: row.email ?? '',
        chitAmount: Number(row.chit_amount ?? 0),
        groupId: row.group_id ? Number(row.group_id) : null,
        groupName: row.group_name ?? '',
        branchId: row.branch_id ? Number(row.branch_id) : null,
        branchName: row.branch_name ?? '',
        status: row.status ?? 'New',
        createdAt: row.created_at ?? null,
      })),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No enquiries found');
      return;
    }
    sendSuccess(response, data);
  })
);

export default router;
