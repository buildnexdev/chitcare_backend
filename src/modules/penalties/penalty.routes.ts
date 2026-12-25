/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the penalty routes for the penalties.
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
 * This function is used to define the chargeTotal type.
*/
const chargeTotal = (row: {
  bankCharge: number;
  prlAmount: number;
  othersAmount: number;
  ucplAmount: number;
  mrclAmount: number;
}) =>
  row.bankCharge + row.prlAmount + row.othersAmount + row.ucplAmount + row.mrclAmount;

/*
 * This function is used to define the deriveTransactionType type.
*/
const deriveTransactionType = (input: {
  noticeType: string | null;
  bankCharge: number;
  prlAmount: number;
  othersAmount: number;
  ucplAmount: number;
  mrclAmount: number;
}) => {
  const tiers = [
    ['Bank Charge', input.bankCharge],
    ['PRL', input.prlAmount],
    ['Others', input.othersAmount],
    ['UCPL', input.ucplAmount],
    ['MRCL', input.mrclAmount],
  ] as const;
  const primary = tiers.find(([, amount]) => Number(amount) > 0);
  if (primary) return primary[0];
  return input.noticeType?.trim() || 'Penalty';
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => {
  const bankCharge = Number(row.bank_charge ?? 0);
  const prlAmount = Number(row.prl_amount ?? 0);
  const othersAmount = Number(row.others_amount ?? 0);
  const ucplAmount = Number(row.ucpl_amount ?? 0);
  const mrclAmount = Number(row.mrcl_amount ?? 0);
  const noticeType = row.notice_type ?? null;
  const totalAmount = Number(row.total_amount ?? chargeTotal({
    bankCharge,
    prlAmount,
    othersAmount,
    ucplAmount,
    mrclAmount,
  }));

  return {
    penaltyId: Number(row.penalty_id),
    branchId: Number(row.branch_id),
    branchName: row.branch_name ?? null,
    groupId: row.group_id != null ? Number(row.group_id) : null,
    groupCode: row.group_code ?? null,
    groupName: row.group_name ?? null,
    groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
    ticketNumber: row.ticket_number ?? null,
    memberName: row.member_name ?? '',
    transactionDate: row.transaction_date ? String(row.transaction_date).slice(0, 10) : null,
    paymentSeries: row.payment_series ?? 'PNLT',
    paymentNo: Number(row.payment_no ?? 0),
    noticeType,
    noticeDate: row.notice_date ? String(row.notice_date).slice(0, 10) : null,
    bankCharge,
    prlAmount,
    othersAmount,
    ucplAmount,
    mrclAmount,
    totalAmount,
    previousCharges: Number(row.previous_charges ?? 0),
    memberAddress: row.member_address ?? null,
    enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
    status: (row.status as 'Active' | 'Cancelled') || 'Active',
    transactionType: deriveTransactionType({
      noticeType,
      bankCharge,
      prlAmount,
      othersAmount,
      ucplAmount,
      mrclAmount,
    }),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
};

const SELECT_SQL = `
  SELECT p.*,
         b.branchName AS branch_name,
         g.group_code,
         g.group_name
  FROM tblPenalty p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblPenalty WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the sumPreviousCharges type.
*/
async function sumPreviousCharges(
  branchId: number,
  groupId: number,
  ticketNumber: string,
  excludePenaltyId?: number
) {
  const filters = [
    `status = 'Active'`,
    `branch_id = ?`,
    `group_id = ?`,
    `ticket_number = ?`,
  ];
  const params: Array<string | number> = [branchId, groupId, ticketNumber];
  if (excludePenaltyId) {
    filters.push('penalty_id <> ?');
    params.push(excludePenaltyId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(total_amount), 0) AS total
     FROM tblPenalty WHERE ${filters.join(' AND ')}`,
    params
  );
  return Number(rows[0]?.total ?? 0);
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.group_member_id, gm.ticket_number, gm.enrollment_date,
            ${memberNameExpr('m')} AS member_name,
            g.group_code, g.group_name,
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
     WHERE g.branch_id = ? AND gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const member = memberRows[0];
  if (!member) return null;

  const previousCharges = await sumPreviousCharges(branchId, groupId, ticketNumber);

  return {
    groupMemberId: Number(member.group_member_id),
    ticketNumber: member.ticket_number ?? ticketNumber,
    memberName: member.member_name ?? '',
    memberAddress: member.member_address ?? null,
    enrollmentDate: member.enrollment_date
      ? String(member.enrollment_date).slice(0, 10)
      : null,
    groupCode: member.group_code ?? null,
    groupName: member.group_name ?? null,
    previousCharges,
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
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'PNLT';
    if (!branchId) throw AppError.validation('branchId is required.');
    sendSuccess(response, {
      paymentSeries: series,
      paymentNo: await nextPaymentNo(branchId, series),
    });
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
    const filters: string[] = [`p.status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('p.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('p.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('p.transaction_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('p.transaction_date <= ?');
      params.push(dateTo);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPenalty p ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY p.transaction_date DESC, p.penalty_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No penalties found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid penalty id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE p.penalty_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Penalty not found.');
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
    const transactionDate = emptyToNull(body.transactionDate);
    const series = emptyToNull(body.paymentSeries) || 'PNLT';
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!transactionDate) throw AppError.validation('Transaction date is required.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    let paymentNo = intOrNull(body.paymentNo);
    if (!paymentNo || paymentNo < 1) paymentNo = await nextPaymentNo(branchId, series);

    const bankCharge = numOrZero(body.bankCharge);
    const prlAmount = numOrZero(body.prlAmount);
    const othersAmount = numOrZero(body.othersAmount);
    const ucplAmount = numOrZero(body.ucplAmount);
    const mrclAmount = numOrZero(body.mrclAmount);
    const totalAmount =
      body.totalAmount !== undefined
        ? numOrZero(body.totalAmount)
        : chargeTotal({ bankCharge, prlAmount, othersAmount, ucplAmount, mrclAmount });
    if (totalAmount <= 0) {
      throw AppError.validation('Total amount must be greater than zero.');
    }

    const previousCharges =
      body.previousCharges !== undefined
        ? numOrZero(body.previousCharges)
        : (preview?.previousCharges ?? 0);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblPenalty (
         branch_id, group_id, group_member_id, ticket_number, member_name,
         transaction_date, payment_series, payment_no, notice_type, notice_date,
         bank_charge, prl_amount, others_amount, ucpl_amount, mrcl_amount, total_amount,
         previous_charges, member_address, enrollment_date, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        groupId,
        preview?.groupMemberId ?? intOrNull(body.groupMemberId),
        ticketNumber,
        emptyToNull(body.memberName) || preview?.memberName || null,
        transactionDate,
        series,
        paymentNo,
        emptyToNull(body.noticeType),
        emptyToNull(body.noticeDate),
        bankCharge,
        prlAmount,
        othersAmount,
        ucplAmount,
        mrclAmount,
        totalAmount,
        previousCharges,
        emptyToNull(body.memberAddress) || preview?.memberAddress || null,
        emptyToNull(body.enrollmentDate) || preview?.enrollmentDate || null,
        intOrNull(body.createdBy),
      ]
    );
    await stampUniqueCode('penalty', Number(result.insertId));
    sendSuccess(
      response,
      { penaltyId: result.insertId },
      'Member penalties are inserted successfully'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid penalty id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPenalty WHERE penalty_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Penalty not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled penalty cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const bankCharge =
      body.bankCharge !== undefined ? numOrZero(body.bankCharge) : Number(existing.bank_charge ?? 0);
    const prlAmount =
      body.prlAmount !== undefined ? numOrZero(body.prlAmount) : Number(existing.prl_amount ?? 0);
    const othersAmount =
      body.othersAmount !== undefined
        ? numOrZero(body.othersAmount)
        : Number(existing.others_amount ?? 0);
    const ucplAmount =
      body.ucplAmount !== undefined ? numOrZero(body.ucplAmount) : Number(existing.ucpl_amount ?? 0);
    const mrclAmount =
      body.mrclAmount !== undefined ? numOrZero(body.mrclAmount) : Number(existing.mrcl_amount ?? 0);
    const totalAmount =
      body.totalAmount !== undefined
        ? numOrZero(body.totalAmount)
        : chargeTotal({ bankCharge, prlAmount, othersAmount, ucplAmount, mrclAmount });
    if (totalAmount <= 0) {
      throw AppError.validation('Total amount must be greater than zero.');
    }

    await pool.query(
      `UPDATE tblPenalty SET
         transaction_date = ?, notice_type = ?, notice_date = ?,
         bank_charge = ?, prl_amount = ?, others_amount = ?, ucpl_amount = ?, mrcl_amount = ?,
         total_amount = ?, previous_charges = ?,
         member_name = COALESCE(?, member_name),
         member_address = COALESCE(?, member_address),
         enrollment_date = COALESCE(?, enrollment_date)
       WHERE penalty_id = ?`,
      [
        emptyToNull(body.transactionDate) || String(existing.transaction_date).slice(0, 10),
        emptyToNull(body.noticeType),
        emptyToNull(body.noticeDate),
        bankCharge,
        prlAmount,
        othersAmount,
        ucplAmount,
        mrclAmount,
        totalAmount,
        body.previousCharges !== undefined
          ? numOrZero(body.previousCharges)
          : Number(existing.previous_charges ?? 0),
        emptyToNull(body.memberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.enrollmentDate),
        id,
      ]
    );
    sendSuccess(response, { penaltyId: id }, 'Penalty updated successfully');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid penalty id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPenalty SET status = 'Cancelled' WHERE penalty_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Penalty not found.');
    sendSuccess(response, { penaltyId: id, status: 'Cancelled' });
  })
);

export default router;