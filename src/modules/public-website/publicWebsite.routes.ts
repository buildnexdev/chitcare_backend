/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 26/12/2026
 * @description Public website groups and Join Now enquiries (no staff token).
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { asyncHandler } from '../../middlewares/errorHandler';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();

const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

const num = (value: unknown) => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

router.get(
  '/chit-groups',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id, g.group_code, g.group_name, g.number_of_members,
         g.group_start_date, g.group_end_date, g.group_status, g.chit_type,
         b.branchName AS branch_name, b.branchCity AS branch_city,
         f.total_chit_value, f.monthly_subscription_amount, f.chit_duration_months,
         (
           SELECT COUNT(*)
           FROM tblChitGroupMember gm
           WHERE gm.group_id = g.group_id
             AND LOWER(COALESCE(gm.member_status, '')) NOT IN ('withdrawn', 'removed', 'cancelled')
         ) AS enrolled_members
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
       WHERE COALESCE(g.show_on_website, 0) = 1
         AND COALESCE(g.isPublish, 1) = 1
         AND COALESCE(g.isActive, 1) = 1
       ORDER BY f.total_chit_value ASC, g.group_name ASC`
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        groupId: Number(row.group_id),
        groupCode: row.group_code ?? '',
        groupName: row.group_name ?? '',
        branchName: row.branch_name ?? null,
        location: row.branch_city || row.branch_name || null,
        chitType: row.chit_type ?? null,
        numberOfMembers: num(row.number_of_members),
        enrolledMembers: num(row.enrolled_members),
        totalChitValue: num(row.total_chit_value),
        monthlySubscriptionAmount: num(row.monthly_subscription_amount),
        chitDurationMonths: num(row.chit_duration_months),
        groupStatus: row.group_status ?? null,
        startDate: row.group_start_date ? String(row.group_start_date).slice(0, 10) : null,
        endDate: row.group_end_date ? String(row.group_end_date).slice(0, 10) : null,
      }))
    );
  })
);

router.post(
  '/enquiries',
  asyncHandler(async (request, response) => {
    const memberName = emptyToNull(request.body?.memberName ?? request.body?.name);
    const mobileNumber = String(emptyToNull(request.body?.mobileNumber ?? request.body?.phone) ?? '').replace(
      /\D/g,
      ''
    );
    const location = emptyToNull(request.body?.location);
    const groupName = emptyToNull(request.body?.groupName);
    const groupId = Number(request.body?.groupId ?? 0);
    const chitAmount = Number(request.body?.chitAmount ?? 0);

    if (!memberName) throw AppError.validation('Name is required.');
    if (!/^\d{10}$/.test(mobileNumber)) {
      throw AppError.validation('Enter a valid 10-digit mobile number.');
    }
    if (!location) throw AppError.validation('Location is required.');
    if (!groupName && !(Number.isInteger(groupId) && groupId > 0)) {
      throw AppError.validation('Select a chit group.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblWebsiteEnquiry (
         member_name, mobile_number, location, chit_amount, group_id, group_name, status
       ) VALUES (?, ?, ?, ?, ?, ?, 'New')`,
      [
        memberName,
        mobileNumber,
        location,
        Number.isFinite(chitAmount) ? chitAmount : null,
        Number.isInteger(groupId) && groupId > 0 ? groupId : null,
        groupName,
      ]
    );

    sendSuccess(response, { enquiryId: Number(result.insertId) }, 'Enquiry submitted');
  })
);

export default router;
