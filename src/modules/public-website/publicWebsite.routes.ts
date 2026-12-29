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

const mapGroup = (row: RowDataPacket) => ({
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? '',
  groupName: row.group_name ?? '',
  branchId: row.branch_id ? Number(row.branch_id) : null,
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
});

const GROUP_SELECT = `
  SELECT
    g.group_id, g.group_code, g.group_name, g.branch_id, g.number_of_members,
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
`;

router.get(
  '/branches',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchCode, branchName, branchCity
       FROM tblBranch
       WHERE COALESCE(isActive, 1) = 1
       ORDER BY branchName ASC`
    );
    sendSuccess(
      response,
      rows.map((row) => ({
        branchId: Number(row.branchID),
        branchCode: row.branchCode ?? '',
        branchName: row.branchName ?? '',
        city: row.branchCity ?? null,
      }))
    );
  })
);

router.get(
  '/chit-groups',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `${GROUP_SELECT}
       WHERE COALESCE(g.show_on_website, 0) = 1
       ORDER BY f.total_chit_value ASC, g.group_name ASC`
    );
    sendSuccess(response, rows.map(mapGroup));
  })
);

router.get(
  '/chit-groups/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `${GROUP_SELECT}
       WHERE g.group_id = ? AND COALESCE(g.show_on_website, 0) = 1
       LIMIT 1`,
      [groupId]
    );
    const group = rows[0];
    if (!group) throw AppError.notFound('Chit group not found.');

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.ticket_number, gm.member_status, gm.enrollment_date,
         COALESCE(NULLIF(TRIM(m.member_name), ''), CONCAT('Member #', gm.member_id)) AS member_name
       FROM tblChitGroupMember gm
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       WHERE gm.group_id = ?
         AND LOWER(COALESCE(gm.member_status, '')) NOT IN ('withdrawn', 'removed', 'cancelled')
       ORDER BY CAST(gm.ticket_number AS UNSIGNED), gm.ticket_number, gm.group_member_id`,
      [groupId]
    );

    sendSuccess(response, {
      ...mapGroup(group),
      members: memberRows.map((row) => ({
        ticketNumber: row.ticket_number ? String(row.ticket_number) : '—',
        memberName: row.member_name ?? 'Member',
        status: row.member_status ?? 'Active',
        enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
      })),
    });
  })
);

router.post(
  '/enquiries',
  asyncHandler(async (request, response) => {
    const memberName = emptyToNull(request.body?.memberName ?? request.body?.name);
    const fatherName = emptyToNull(request.body?.fatherName);
    const mobileNumber = String(emptyToNull(request.body?.mobileNumber ?? request.body?.phone) ?? '').replace(
      /\D/g,
      ''
    );
    const location = emptyToNull(request.body?.location);
    const address = emptyToNull(request.body?.address);
    const email = emptyToNull(request.body?.email);
    const groupName = emptyToNull(request.body?.groupName);
    const groupId = Number(request.body?.groupId ?? 0);
    const branchId = Number(request.body?.branchId ?? 0);
    const branchName = emptyToNull(request.body?.branchName);
    const chitAmount = Number(request.body?.chitAmount ?? 0);

    if (!memberName) throw AppError.validation('Name is required.');
    if (!/^\d{10}$/.test(mobileNumber)) {
      throw AppError.validation('Enter a valid 10-digit mobile number.');
    }
    if (!location) throw AppError.validation('Location is required.');
    if (!(Number.isInteger(branchId) && branchId > 0) && !branchName) {
      throw AppError.validation('Select a branch.');
    }
    if (!groupName && !(Number.isInteger(groupId) && groupId > 0)) {
      throw AppError.validation('Select a chit group.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblWebsiteEnquiry (
         member_name, father_name, mobile_number, location, address, email,
         chit_amount, group_id, group_name, branch_id, branch_name, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New')`,
      [
        memberName,
        fatherName,
        mobileNumber,
        location,
        address,
        email,
        Number.isFinite(chitAmount) ? chitAmount : null,
        Number.isInteger(groupId) && groupId > 0 ? groupId : null,
        groupName,
        Number.isInteger(branchId) && branchId > 0 ? branchId : null,
        branchName,
      ]
    );

    sendSuccess(response, { enquiryId: Number(result.insertId) }, 'Enquiry submitted');
  })
);

export default router;
