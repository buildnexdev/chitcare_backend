/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the subscription refund routes for the subscription refunds.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';

const router = Router();

/*
 * This function is used to define the memberNameExpr type.
*/
const memberNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.member_name), ''), CONCAT('Member #', ${alias}.member_id))`;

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
 * This function is used to define the numOrZero type.
*/
const numOrZero = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/*
 * This function is used to define the bool01 type.
*/
const bool01 = (value: unknown) => {
  if (value === true || value === 1 || value === '1' || value === 'true') return 1;
  return 0;
};

/*
 * This function is used to define the mapRefund type.
*/
const mapRefund = (row: RowDataPacket) => ({
  refundId: Number(row.refund_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  subscriberName: row.subscriber_name ?? '',
  refundDate: row.refund_date ? String(row.refund_date).slice(0, 10) : null,
  makePayment: Boolean(row.make_payment),
  authorizedBy: row.authorized_by ?? null,
  reasons: row.reasons ?? null,
  enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
  paidUpTo: row.paid_up_to ?? null,
  subscriptionAmount: Number(row.subscription_amount ?? 0),
  charges: Number(row.charges ?? 0),
  netPayable: Number(row.net_payable ?? 0),
  memberAddress: row.member_address ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const REFUND_SELECT = `
  SELECT r.*,
         b.branchName AS branch_name,
         g.group_code,
         g.group_name,
         (
           SELECT CONCAT_WS(', ',
             NULLIF(TRIM(ma.address_line1), ''),
             NULLIF(TRIM(ma.address_line2), ''),
             NULLIF(TRIM(ma.city), ''),
             NULLIF(TRIM(ma.district), ''),
             NULLIF(TRIM(ma.state), ''),
             NULLIF(TRIM(ma.pincode), '')
           )
           FROM tblMemberAddress ma
           INNER JOIN tblChitGroupMember gm2 ON gm2.member_id = ma.member_id
           WHERE gm2.group_member_id = r.group_member_id
           ORDER BY CASE
             WHEN LOWER(ma.address_type) = 'current' THEN 1
             WHEN LOWER(ma.address_type) = 'residential' THEN 2
             ELSE 3
           END, ma.address_id ASC
           LIMIT 1
         ) AS member_address
  FROM tblSubscriptionRefund r
  LEFT JOIN tblBranch b ON b.branchID = r.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
`;

/*
 * This function is used to define the buildMemberPreview type.
*/
async function buildMemberPreview(groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number, gm.enrollment_date,
       gm.subscription_amount, gm.member_status,
       ${memberNameExpr('m')} AS subscriber_name,
       m.father_husband_name,
       g.branch_id, g.group_code, g.group_name,
       f.monthly_subscription_amount, f.late_payment_penalty,
       (
         SELECT CONCAT_WS(', ',
           NULLIF(TRIM(ma.address_line1), ''),
           NULLIF(TRIM(ma.address_line2), ''),
           NULLIF(TRIM(ma.city), ''),
           NULLIF(TRIM(ma.district), ''),
           NULLIF(TRIM(ma.state), ''),
           NULLIF(TRIM(ma.pincode), '')
         )
         FROM tblMemberAddress ma
         WHERE ma.member_id = m.member_id
         ORDER BY CASE
           WHEN LOWER(ma.address_type) = 'current' THEN 1
           WHEN LOWER(ma.address_type) = 'residential' THEN 2
           ELSE 3
         END, ma.address_id ASC
         LIMIT 1
       ) AS member_address
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [groupId, ticketNumber]
  );
  if (!rows[0]) return null;
  const row = rows[0];
  const subscription = Number(row.subscription_amount ?? row.monthly_subscription_amount ?? 0);
  const charges = Number(row.late_payment_penalty ?? 0);
  return {
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    branchId: Number(row.branch_id),
    ticketNumber: row.ticket_number ?? null,
    subscriberName: String(row.subscriber_name || ''),
    fatherHusbandName: row.father_husband_name ? String(row.father_husband_name) : null,
    enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
    paidUpTo: null as string | null,
    subscriptionAmount: subscription,
    charges,
    netPayable: subscription + charges,
    memberAddress: row.member_address ? String(row.member_address) : null,
    groupCode: row.group_code ?? null,
    groupName: row.group_name ?? null,
  };
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!groupId || !ticketNumber) {
      throw AppError.validation('groupId and ticketNumber are required.');
    }
    const preview = await buildMemberPreview(groupId, ticketNumber);
    if (!preview) throw AppError.notFound('Subscriber not found for group/ticket.');
    sendSuccess(response, preview);
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const search = emptyToNull(request.query.search);

    const filters: string[] = [];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('r.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('r.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('r.refund_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('r.refund_date <= ?');
      params.push(dateTo);
    }
    if (search) {
      filters.push('(r.subscriber_name LIKE ? OR r.ticket_number LIKE ? OR r.authorized_by LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like);
    }

    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSubscriptionRefund r ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `${REFUND_SELECT}
       ${where}
       ORDER BY r.refund_date DESC, r.refund_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map(mapRefund);
    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No subscription refunds found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const refundId = Number(request.params.id);
    if (!Number.isInteger(refundId) || refundId < 1) throw AppError.invalid('Invalid refund id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${REFUND_SELECT} WHERE r.refund_id = ? LIMIT 1`,
      [refundId]
    );
    if (!rows[0]) throw AppError.notFound('Subscription refund not found.');
    sendSuccess(response, mapRefund(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const refundDate = emptyToNull(body.refundDate);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!refundDate) throw AppError.validation('Refund date is required.');

    const preview =
      (await buildMemberPreview(groupId, ticketNumber)) ??
      ({
        groupMemberId: intOrNull(body.groupMemberId),
        subscriberName: emptyToNull(body.subscriberName) || 'Subscriber',
        enrollmentDate: emptyToNull(body.enrollmentDate),
        paidUpTo: emptyToNull(body.paidUpTo),
        subscriptionAmount: numOrZero(body.subscriptionAmount),
        charges: numOrZero(body.charges),
        netPayable: numOrZero(body.netPayable),
      } as const);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSubscriptionRefund (
         branch_id, group_id, group_member_id, ticket_number, subscriber_name,
         refund_date, make_payment, authorized_by, reasons, enrollment_date,
         paid_up_to, subscription_amount, charges, net_payable, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active')`,
      [
        branchId,
        groupId,
        preview.groupMemberId ?? intOrNull(body.groupMemberId),
        ticketNumber,
        emptyToNull(body.subscriberName) ?? preview.subscriberName,
        refundDate,
        bool01(body.makePayment ?? true),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.reasons),
        emptyToNull(body.enrollmentDate) ?? preview.enrollmentDate,
        emptyToNull(body.paidUpTo) ?? preview.paidUpTo,
        body.subscriptionAmount !== undefined
          ? numOrZero(body.subscriptionAmount)
          : preview.subscriptionAmount,
        body.charges !== undefined ? numOrZero(body.charges) : preview.charges,
        body.netPayable !== undefined ? numOrZero(body.netPayable) : preview.netPayable,
      ]
    );

    await stampUniqueCode('subscriptionRefund', Number(result.insertId));
    sendSuccess(
      response,
      { refundId: result.insertId },
      'subscription refund entry is inserted successfully.',
      201
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const refundId = Number(request.params.id);
    if (!Number.isInteger(refundId) || refundId < 1) throw AppError.invalid('Invalid refund id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSubscriptionRefund WHERE refund_id = ? LIMIT 1`,
      [refundId]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Subscription refund not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled refunds cannot be updated.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    const ticketNumber = emptyToNull(body.ticketNumber) ?? existing.ticket_number;
    const refundDate = emptyToNull(body.refundDate) ?? String(existing.refund_date).slice(0, 10);

    if (!branchId || !groupId || !ticketNumber || !refundDate) {
      throw AppError.validation('Branch, Group, Ticket and Refund Date are required.');
    }

    await pool.query(
      `UPDATE tblSubscriptionRefund SET
         branch_id = ?, group_id = ?, group_member_id = ?, ticket_number = ?,
         subscriber_name = ?, refund_date = ?, make_payment = ?, authorized_by = ?,
         reasons = ?, enrollment_date = ?, paid_up_to = ?, subscription_amount = ?,
         charges = ?, net_payable = ?
       WHERE refund_id = ?`,
      [
        branchId,
        groupId,
        intOrNull(body.groupMemberId) ?? existing.group_member_id,
        ticketNumber,
        emptyToNull(body.subscriberName) ?? existing.subscriber_name,
        refundDate,
        body.makePayment !== undefined ? bool01(body.makePayment) : existing.make_payment,
        emptyToNull(body.authorizedBy) ?? existing.authorized_by,
        emptyToNull(body.reasons) ?? existing.reasons,
        emptyToNull(body.enrollmentDate) ?? existing.enrollment_date,
        emptyToNull(body.paidUpTo) ?? existing.paid_up_to,
        body.subscriptionAmount !== undefined
          ? numOrZero(body.subscriptionAmount)
          : existing.subscription_amount,
        body.charges !== undefined ? numOrZero(body.charges) : existing.charges,
        body.netPayable !== undefined ? numOrZero(body.netPayable) : existing.net_payable,
        refundId,
      ]
    );

    sendSuccess(response, { refundId }, 'subscription refund entry is updated successfully.');
  })
);

router.patch(
  '/:id/cancel',
  asyncHandler(async (request, response) => {
    const refundId = Number(request.params.id);
    if (!Number.isInteger(refundId) || refundId < 1) throw AppError.invalid('Invalid refund id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSubscriptionRefund SET status = 'Cancelled' WHERE refund_id = ? AND status = 'Active'`,
      [refundId]
    );
    if (!result.affectedRows) throw AppError.notFound('Active subscription refund not found.');
    sendSuccess(response, { refundId, status: 'Cancelled' }, 'Subscription refund cancelled.');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const refundId = Number(request.params.id);
    if (!Number.isInteger(refundId) || refundId < 1) throw AppError.invalid('Invalid refund id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSubscriptionRefund SET status = 'Cancelled' WHERE refund_id = ?`,
      [refundId]
    );
    if (!result.affectedRows) throw AppError.notFound('Subscription refund not found.');
    sendSuccess(response, { refundId, status: 'Cancelled' }, 'Subscription refund deleted.');
  })
);

export default router;
