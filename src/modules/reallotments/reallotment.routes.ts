/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the reallotment routes for the reallotments.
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
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  reallotmentId: Number(row.reallotment_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  subscriberName: row.subscriber_name ?? '',
  reallotmentDate: row.reallotment_date ? String(row.reallotment_date).slice(0, 10) : null,
  authorizedBy: row.authorized_by ?? null,
  remarks: row.remarks ?? null,
  enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
  removedDate: row.removed_date ? String(row.removed_date).slice(0, 10) : null,
  runningInstallment: row.running_installment ?? null,
  subPayable: Number(row.sub_payable ?? 0),
  paidAmount: Number(row.paid_amount ?? 0),
  balancePayable: Number(row.balance_payable ?? 0),
  prevOtherCharges: Number(row.prev_other_charges ?? 0),
  netPayable: Number(row.net_payable ?? 0),
  removalId: row.removal_id != null ? Number(row.removal_id) : null,
  memberAddress: row.member_address ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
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
  FROM tblReallotment r
  LEFT JOIN tblBranch b ON b.branchID = r.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
`;

/*
 * This function is used to define the sumReceipts type.
*/
async function sumReceipts(groupMemberId: number) {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT COALESCE(SUM(receipt_amount), 0) AS total_paid
       FROM tblReceipt
       WHERE status = 'Active' AND group_member_id = ?`,
      [groupMemberId]
    );
    return Number(rows[0]?.total_paid ?? 0);
  } catch {
    return 0;
  }
}

/*
 * This function is used to define the findActiveRemoval type.
*/
async function findActiveRemoval(groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT *
     FROM tblMemberRemoval
     WHERE status = 'Active' AND group_id = ? AND ticket_number = ?
     ORDER BY removal_id DESC
     LIMIT 1`,
    [groupId, ticketNumber]
  );
  return rows[0] ?? null;
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.group_member_id, gm.ticket_number, gm.enrollment_date, gm.subscription_amount,
            gm.member_status,
            ${memberNameExpr('m')} AS subscriber_name,
            g.branch_id, g.group_code, g.group_name, g.group_start_date,
            f.monthly_subscription_amount, f.chit_duration_months, f.late_payment_penalty,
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
     WHERE g.branch_id = ? AND gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const member = memberRows[0];
  if (!member) return null;

  const removal = await findActiveRemoval(groupId, ticketNumber);
  const memberStatus = String(member.member_status ?? 'Active');
  const isRemoved =
    Boolean(removal) || memberStatus.toLowerCase() === 'removed';
  if (!isRemoved) {
    throw AppError.validation('Subscriber is not removed; re-allotment is not applicable.');
  }

  const groupMemberId = Number(member.group_member_id);
  const months = Number(member.chit_duration_months ?? 0) || 0;
  const monthly =
    Number(member.subscription_amount ?? 0) ||
    Number(member.monthly_subscription_amount ?? 0) ||
    0;
  const subPayable = months > 0 ? monthly * months : monthly;
  const paidAmount = await sumReceipts(groupMemberId);
  const prevOtherCharges = removal
    ? Number(removal.charges ?? 0) + Number(removal.boc ?? 0)
    : Number(member.late_payment_penalty ?? 0);
  const balancePayable = Math.max(0, subPayable - paidAmount);
  const netPayable = Math.max(0, balancePayable + prevOtherCharges);

  const paidInstallments = monthly > 0 ? Math.floor(paidAmount / monthly) : 0;
  const runningInstallment = Math.min(
    months || 12,
    Math.max(1, paidInstallments + 1)
  );
  const enrollment = member.enrollment_date
    ? String(member.enrollment_date).slice(0, 10)
    : null;
  const monthLabel = enrollment
    ? new Date(enrollment).toLocaleString('en-IN', { month: 'short', year: 'numeric' })
    : '';

  return {
    branchId: Number(member.branch_id),
    groupMemberId,
    ticketNumber: member.ticket_number ?? ticketNumber,
    subscriberName: member.subscriber_name ?? '',
    memberAddress: member.member_address ?? null,
    enrollmentDate: enrollment,
    removalId: removal ? Number(removal.removal_id) : null,
    removedDate: removal?.removal_date
      ? String(removal.removal_date).slice(0, 10)
      : null,
    removalAuthorizedBy: removal?.authorized_by ?? null,
    removalReasons: removal?.reasons ?? null,
    removalSubscriptionAmount: removal
      ? Number(removal.subscription_amount ?? 0)
      : monthly,
    removalCharges: removal ? Number(removal.charges ?? 0) : 0,
    removalBoc: removal ? Number(removal.boc ?? 0) : 0,
    removalNetPayable: removal ? Number(removal.net_payable ?? 0) : 0,
    runningInstallment:
      months > 0
        ? `${runningInstallment}${monthLabel ? ` (${monthLabel})` : ''}`
        : runningInstallment > 0
          ? String(runningInstallment)
          : null,
    subPayable,
    paidAmount,
    balancePayable,
    prevOtherCharges,
    netPayable,
    paidUpTo: paidInstallments > 0 ? String(paidInstallments) : null,
    memberStatus,
  };
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!branchId || !groupId || !ticketNumber) {
      throw AppError.validation('branchId, groupId and ticketNumber are required.');
    }
    const preview = await buildPreview(branchId, groupId, ticketNumber);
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
    const filters: string[] = [`r.status = 'Active'`];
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
      filters.push('r.reallotment_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('r.reallotment_date <= ?');
      params.push(dateTo);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblReallotment r ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY r.reallotment_date DESC, r.reallotment_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No re-allotments found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid reallotment id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE r.reallotment_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Re-allotment not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const reallotmentDate = emptyToNull(body.reallotmentDate);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket is required.');
    if (!reallotmentDate) throw AppError.validation('Reallotment date is required.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    const removalId =
      intOrNull(body.removalId) ?? preview?.removalId ?? null;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblReallotment (
           branch_id, group_id, group_member_id, ticket_number, subscriber_name,
           reallotment_date, authorized_by, remarks, enrollment_date, removed_date,
           running_installment, sub_payable, paid_amount, balance_payable,
           prev_other_charges, net_payable, removal_id, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
        [
          branchId,
          groupId,
          preview?.groupMemberId ?? intOrNull(body.groupMemberId),
          ticketNumber,
          emptyToNull(body.subscriberName) || preview?.subscriberName || null,
          reallotmentDate,
          emptyToNull(body.authorizedBy),
          emptyToNull(body.remarks),
          emptyToNull(body.enrollmentDate) || preview?.enrollmentDate || null,
          emptyToNull(body.removedDate) || preview?.removedDate || null,
          emptyToNull(body.runningInstallment) || preview?.runningInstallment || null,
          numOrZero(body.subPayable ?? preview?.subPayable),
          numOrZero(body.paidAmount ?? preview?.paidAmount),
          numOrZero(body.balancePayable ?? preview?.balancePayable),
          numOrZero(body.prevOtherCharges ?? preview?.prevOtherCharges),
          numOrZero(body.netPayable ?? preview?.netPayable),
          removalId,
          intOrNull(body.createdBy),
        ]
      );

      if (removalId) {
        await connection.query(
          `UPDATE tblMemberRemoval SET status = 'Cancelled' WHERE removal_id = ? AND status = 'Active'`,
          [removalId]
        );
      } else {
        await connection.query(
          `UPDATE tblMemberRemoval SET status = 'Cancelled'
           WHERE status = 'Active' AND group_id = ? AND ticket_number = ?`,
          [groupId, ticketNumber]
        );
      }

      if (preview?.groupMemberId) {
        await connection.query(
          `UPDATE tblChitGroupMember SET member_status = 'Active' WHERE group_member_id = ?`,
          [preview.groupMemberId]
        );
      }

      await stampUniqueCode('reallotment', Number(result.insertId), connection);
      await connection.commit();
      sendSuccess(
        response,
        { reallotmentId: result.insertId },
        'Subscriber is re-allotted successfully.'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid reallotment id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblReallotment WHERE reallotment_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Re-allotment not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled re-allotment cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    await pool.query(
      `UPDATE tblReallotment SET
         reallotment_date = ?, authorized_by = ?, remarks = ?
       WHERE reallotment_id = ?`,
      [
        emptyToNull(body.reallotmentDate) ||
          String(existing.reallotment_date).slice(0, 10),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.remarks),
        id,
      ]
    );
    sendSuccess(response, { reallotmentId: id }, 'Re-allotment updated successfully');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid reallotment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblReallotment SET status = 'Cancelled' WHERE reallotment_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Re-allotment not found.');
    sendSuccess(response, { reallotmentId: id, status: 'Cancelled' });
  })
);

export default router;