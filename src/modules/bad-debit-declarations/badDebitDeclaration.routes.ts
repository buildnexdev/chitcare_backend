/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the bad debit declaration routes for the bad debit declarations.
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
const bool01 = (value: unknown) =>
  value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  declarationId: Number(row.declaration_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  subscriberName: row.subscriber_name ?? '',
  declareDate: row.declare_date ? String(row.declare_date).slice(0, 10) : null,
  makePayment: Boolean(row.make_payment),
  authorizedBy: row.authorized_by ?? null,
  reasons: row.reasons ?? null,
  enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
  paidUpTo: row.paid_up_to ?? null,
  subscriptionAmount: Number(row.subscription_amount ?? 0),
  charges: Number(row.charges ?? 0),
  boc: Number(row.boc ?? 0),
  fortified: Number(row.fortified ?? 0),
  netPayable: Number(row.net_payable ?? 0),
  ucpl: row.ucpl ?? null,
  mrcl: row.mrcl ?? null,
  memberAddress: row.member_address ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT d.*,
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
           WHERE gm2.group_member_id = d.group_member_id
           ORDER BY CASE
             WHEN LOWER(ma.address_type) = 'current' THEN 1
             WHEN LOWER(ma.address_type) = 'residential' THEN 2
             ELSE 3
           END, ma.address_id ASC
           LIMIT 1
         ) AS member_address
  FROM tblBadDebitDeclaration d
  LEFT JOIN tblBranch b ON b.branchID = d.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = d.group_id
`;

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.group_member_id, gm.group_id, gm.ticket_number, gm.enrollment_date,
            gm.subscription_amount, ${memberNameExpr('m')} AS subscriber_name,
            g.branch_id, f.monthly_subscription_amount, f.late_payment_penalty,
            (
              SELECT CONCAT_WS(', ',
                NULLIF(TRIM(ma.address_line1), ''),
                NULLIF(TRIM(ma.address_line2), ''),
                NULLIF(TRIM(ma.city), ''),
                NULLIF(TRIM(ma.district), ''),
                NULLIF(TRIM(ma.state), ''),
                NULLIF(TRIM(ma.pincode), '')
              )
              FROM tblMemberAddress ma WHERE ma.member_id = m.member_id
              ORDER BY CASE
                WHEN LOWER(ma.address_type) = 'current' THEN 1
                WHEN LOWER(ma.address_type) = 'residential' THEN 2
                ELSE 3
              END, ma.address_id ASC LIMIT 1
            ) AS member_address
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [groupId, ticketNumber]
  );
  const row = rows[0];
  if (!row) return null;
  const subscription = Number(row.subscription_amount ?? row.monthly_subscription_amount ?? 0);
  const charges = Number(row.late_payment_penalty ?? 0);
  const fortified = subscription;
  return {
    branchId: Number(row.branch_id),
    groupMemberId: Number(row.group_member_id),
    ticketNumber: row.ticket_number ?? ticketNumber,
    subscriberName: row.subscriber_name ?? '',
    enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
    memberAddress: row.member_address ?? null,
    paidUpTo: null,
    subscriptionAmount: subscription,
    charges,
    boc: 0,
    fortified,
    netPayable: Math.max(subscription + charges - fortified, 0),
    ucpl: null,
    mrcl: null,
  };
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!groupId || !ticketNumber) throw AppError.validation('groupId and ticketNumber are required.');
    const preview = await buildPreview(groupId, ticketNumber);
    if (!preview) throw AppError.notFound('Subscriber not found.');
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
    const filters: string[] = [`d.status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('d.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('d.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('d.declare_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('d.declare_date <= ?');
      params.push(dateTo);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblBadDebitDeclaration d ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY d.declare_date DESC, d.declaration_id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No bad debit declarations found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid declaration id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE d.declaration_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Bad debit declaration not found.');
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
    const declareDate = emptyToNull(body.declareDate);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket is required.');
    if (!declareDate) throw AppError.validation('Declare date is required.');

    const preview = await buildPreview(groupId, ticketNumber);
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblBadDebitDeclaration (
         branch_id, group_id, group_member_id, ticket_number, subscriber_name,
         declare_date, make_payment, authorized_by, reasons, enrollment_date,
         paid_up_to, subscription_amount, charges, boc, fortified, net_payable,
         ucpl, mrcl, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        groupId,
        preview?.groupMemberId ?? intOrNull(body.groupMemberId),
        ticketNumber,
        emptyToNull(body.subscriberName) || preview?.subscriberName || null,
        declareDate,
        bool01(body.makePayment),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.reasons),
        emptyToNull(body.enrollmentDate) || preview?.enrollmentDate || null,
        emptyToNull(body.paidUpTo) || preview?.paidUpTo || null,
        numOrZero(body.subscriptionAmount ?? preview?.subscriptionAmount),
        numOrZero(body.charges ?? preview?.charges),
        numOrZero(body.boc ?? preview?.boc),
        numOrZero(body.fortified ?? preview?.fortified),
        numOrZero(body.netPayable ?? preview?.netPayable),
        emptyToNull(body.ucpl) || preview?.ucpl || null,
        emptyToNull(body.mrcl) || preview?.mrcl || null,
        intOrNull(body.createdBy),
      ]
    );
    await stampUniqueCode('badDebit', Number(result.insertId));
    sendSuccess(
      response,
      { declarationId: result.insertId },
      'Bad debit & credit details are inserted successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid declaration id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblBadDebitDeclaration WHERE declaration_id = ? LIMIT 1`,
      [id]
    );
    if (!existingRows[0]) throw AppError.notFound('Bad debit declaration not found.');
    if (existingRows[0].status === 'Cancelled') {
      throw AppError.validation('Cancelled declaration cannot be edited.');
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    await pool.query(
      `UPDATE tblBadDebitDeclaration SET
         declare_date = ?, make_payment = ?, authorized_by = ?, reasons = ?,
         paid_up_to = ?, subscription_amount = ?, charges = ?, boc = ?,
         fortified = ?, net_payable = ?, ucpl = ?, mrcl = ?
       WHERE declaration_id = ?`,
      [
        emptyToNull(body.declareDate) || String(existingRows[0].declare_date).slice(0, 10),
        body.makePayment !== undefined ? bool01(body.makePayment) : existingRows[0].make_payment,
        emptyToNull(body.authorizedBy),
        emptyToNull(body.reasons),
        emptyToNull(body.paidUpTo),
        body.subscriptionAmount !== undefined
          ? numOrZero(body.subscriptionAmount)
          : Number(existingRows[0].subscription_amount ?? 0),
        body.charges !== undefined ? numOrZero(body.charges) : Number(existingRows[0].charges ?? 0),
        body.boc !== undefined ? numOrZero(body.boc) : Number(existingRows[0].boc ?? 0),
        body.fortified !== undefined
          ? numOrZero(body.fortified)
          : Number(existingRows[0].fortified ?? 0),
        body.netPayable !== undefined
          ? numOrZero(body.netPayable)
          : Number(existingRows[0].net_payable ?? 0),
        emptyToNull(body.ucpl),
        emptyToNull(body.mrcl),
        id,
      ]
    );
    sendSuccess(response, { declarationId: id }, 'Bad debit declaration updated successfully.');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid declaration id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblBadDebitDeclaration SET status = 'Cancelled' WHERE declaration_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Bad debit declaration not found.');
    sendSuccess(response, { declarationId: id, status: 'Cancelled' });
  })
);

export default router;