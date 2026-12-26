/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 26/12/2026
 * @description Read-only member mobile app login and account views.
 */
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { asyncHandler } from '../../middlewares/errorHandler';
import { createMemberAccessToken, requireMemberAuthentication } from '../../middlewares/memberAuth';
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

const dateText = (value: unknown) => {
  if (!value) return '';
  const text = String(value);
  return text.slice(0, 10);
};

const mapProfile = (row: RowDataPacket) => ({
  memberId: Number(row.member_id),
  memberCode: row.member_code ?? '',
  memberName: row.member_name ?? '',
  mobileNumber: row.mobile_number ?? '',
  email: row.email ?? null,
  branchName: row.branch_name ?? null,
  fatherHusbandName: row.father_husband_name ?? null,
  status: row.status ?? null,
  address: row.address_text ?? null,
});

const loadProfile = async (memberId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       m.member_id, m.member_code, m.member_name, m.mobile_number, m.email,
       m.father_husband_name, m.status,
       b.branchName AS branch_name,
       (
         SELECT TRIM(CONCAT_WS(', ',
           NULLIF(a.address_line1, ''),
           NULLIF(a.address_line2, ''),
           NULLIF(a.city, ''),
           NULLIF(a.district, ''),
           NULLIF(a.state, ''),
           NULLIF(a.pincode, '')
         ))
         FROM tblMemberAddress a
         WHERE a.member_id = m.member_id
         ORDER BY CASE WHEN a.address_type IN ('Current', 'Residence', 'Residential') THEN 0 ELSE 1 END
         LIMIT 1
       ) AS address_text
     FROM tblMember m
     LEFT JOIN tblBranch b ON b.branchID = m.branch_id
     WHERE m.member_id = ?
     LIMIT 1`,
    [memberId]
  );
  return rows[0] ? mapProfile(rows[0]) : null;
};

router.get(
  '/ping',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, { memberApp: true });
  })
);

router.post(
  '/login',
  asyncHandler(async (request, response) => {
    const mobileNumber = String(emptyToNull(request.body?.mobileNumber) ?? '').replace(/\D/g, '');
    const password = typeof request.body?.password === 'string' ? request.body.password : '';
    if (!/^\d{10}$/.test(mobileNumber) || !password) {
      throw AppError.validation('Enter a valid 10-digit mobile number and password.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT member_id, member_code, member_name, mobile_number, password_hash, status, isActive, isPublish
       FROM tblMember
       WHERE mobile_number = ?
       ORDER BY member_id DESC
       LIMIT 1`,
      [mobileNumber]
    );
    const row = rows[0];
    if (!row || Number(row.isPublish) === 0 || Number(row.isActive) === 0) {
      throw AppError.unauthorized('Invalid mobile number or password.');
    }

    const hash = String(row.password_hash ?? '');
    if (!hash) {
      throw AppError.unauthorized(
        'This member has no app password yet. Set it in Member Entry, then try again.'
      );
    }

    const ok = hash.startsWith('$2') ? await bcrypt.compare(password, hash) : password === hash;
    if (!ok) {
      throw AppError.unauthorized('Invalid mobile number or password.');
    }

    const memberId = Number(row.member_id);
    const member = await loadProfile(memberId);
    if (!member) throw AppError.unauthorized('Invalid mobile number or password.');

    sendSuccess(response, { token: createMemberAccessToken(memberId), member }, 'Signed in');
  })
);

router.use(requireMemberAuthentication);

router.get(
  '/profile',
  asyncHandler(async (request, response) => {
    const member = await loadProfile(request.member!.memberId);
    if (!member) throw AppError.notFound('Member not found.');
    sendSuccess(response, member);
  })
);

router.get(
  '/groups',
  asyncHandler(async (request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id, g.group_code, g.group_name, g.group_status,
         g.group_start_date, g.group_end_date,
         gm.ticket_number,
         COALESCE(gm.subscription_amount, f.monthly_subscription_amount, 0) AS monthly_subscription,
         COALESCE(f.total_chit_value, 0) AS chit_value
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
       WHERE gm.member_id = ?
         AND COALESCE(g.isPublish, 1) = 1
       ORDER BY g.group_start_date DESC, g.group_id DESC`,
      [request.member!.memberId]
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        groupId: Number(row.group_id),
        groupCode: row.group_code ?? '',
        groupName: row.group_name ?? '',
        ticketNumber: row.ticket_number ?? null,
        monthlySubscription: num(row.monthly_subscription),
        chitValue: num(row.chit_value),
        status: row.group_status ?? 'Running',
        startDate: dateText(row.group_start_date) || null,
        endDate: dateText(row.group_end_date) || null,
      }))
    );
  })
);

router.get(
  '/collections',
  asyncHandler(async (request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_id, r.receipt_date, r.receipt_amount, r.mode, r.payment_mode,
         r.status, g.group_name
       FROM tblReceipt r
       INNER JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblChitGroup g ON g.group_id = COALESCE(r.group_id, gm.group_id)
       WHERE gm.member_id = ?
         AND COALESCE(r.status, 'Active') <> 'Cancelled'
       ORDER BY r.receipt_date DESC, r.receipt_id DESC
       LIMIT 200`,
      [request.member!.memberId]
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        id: String(row.receipt_id),
        date: dateText(row.receipt_date),
        groupName: row.group_name ?? '—',
        amount: num(row.receipt_amount),
        mode: row.mode || row.payment_mode || '—',
        status: row.status || 'Collected',
      }))
    );
  })
);

router.get(
  '/dues',
  asyncHandler(async (request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id,
         g.group_name,
         COALESCE(gm.subscription_amount, f.monthly_subscription_amount, 0) AS amount,
         COALESCE((
           SELECT SUM(r.receipt_amount)
           FROM tblReceipt r
           WHERE r.group_member_id = gm.group_member_id
             AND COALESCE(r.status, 'Active') <> 'Cancelled'
             AND DATE_FORMAT(r.receipt_date, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
         ), 0) AS paid
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
       WHERE gm.member_id = ?
         AND LOWER(COALESCE(g.group_status, '')) IN ('running', 'active')
       ORDER BY g.group_name`,
      [request.member!.memberId]
    );

    const today = new Date().toISOString().slice(0, 10);
    sendSuccess(
      response,
      rows.map((row) => {
        const amount = num(row.amount);
        const paid = num(row.paid);
        return {
          id: String(row.group_member_id),
          groupName: row.group_name ?? '—',
          installmentNo: Number(today.slice(5, 7)),
          dueDate: today,
          amount,
          paid,
          balance: Math.max(0, amount - paid),
        };
      })
    );
  })
);

router.get(
  '/receipts',
  asyncHandler(async (request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_id, r.receipt_number, r.receipt_no, r.receipt_date,
         r.receipt_amount, r.mode, r.payment_mode, g.group_name
       FROM tblReceipt r
       INNER JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblChitGroup g ON g.group_id = COALESCE(r.group_id, gm.group_id)
       WHERE gm.member_id = ?
         AND COALESCE(r.status, 'Active') <> 'Cancelled'
       ORDER BY r.receipt_date DESC, r.receipt_id DESC
       LIMIT 200`,
      [request.member!.memberId]
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        receiptId: Number(row.receipt_id),
        receiptNumber: row.receipt_number || row.receipt_no || `R-${row.receipt_id}`,
        date: dateText(row.receipt_date),
        groupName: row.group_name ?? '—',
        amount: num(row.receipt_amount),
        mode: row.mode || row.payment_mode || '—',
      }))
    );
  })
);

export default router;
