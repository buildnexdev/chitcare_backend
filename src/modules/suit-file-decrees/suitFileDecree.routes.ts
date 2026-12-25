/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file decree routes for the suit file decrees.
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

const awardFeeFields = [
  'courtFee',
  'advocateFee',
  'processFee',
  'typingCharges',
  'stampsMisc',
  'advertisement',
] as const;

/*
 * This function is used to define the sumAwardFees type.
*/
const sumAwardFees = (body: Record<string, unknown>) => {
  let total = 0;
  for (const key of awardFeeFields) {
    total += numOrZero(body[key]);
  }
  return Math.round(total * 100) / 100;
};

/*
 * This function is used to define the daysBetween type.
*/
const daysBetween = (fromDate: string | null, toDate: string | null) => {
  if (!fromDate || !toDate) return 0;
  const from = new Date(fromDate);
  const to = new Date(toDate);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return 0;
  const diff = Math.round((to.getTime() - from.getTime()) / (1000 * 60 * 60 * 24));
  return diff >= 0 ? diff : 0;
};

/*
 * This function is used to define the computeDecreeFields type.
*/
const computeDecreeFields = (body: Record<string, unknown>) => {
  const decreeAmount = numOrZero(body.decreeAmount);
  const interestBefore = numOrZero(body.interestBefore);
  const interestAfter = numOrZero(body.interestAfter);
  const computedDecreeCost = sumAwardFees(body);
  const decreeCost =
    body.decreeCost !== undefined ? numOrZero(body.decreeCost) : computedDecreeCost;
  const interestAmount =
    body.interestAmount !== undefined
      ? numOrZero(body.interestAmount)
      : Math.round((interestBefore + interestAfter) * 100) / 100;
  const claimAmount =
    body.claimAmount !== undefined
      ? numOrZero(body.claimAmount)
      : Math.round((decreeAmount + decreeCost) * 100) / 100;
  const sfDate = emptyToNull(body.sfDate);
  const decreeDate = emptyToNull(body.decreeDate);
  const noOfDays =
    body.noOfDays !== undefined ? intOrNull(body.noOfDays) ?? 0 : daysBetween(sfDate, decreeDate);

  return { decreeCost, interestAmount, claimAmount, noOfDays };
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  decreeId: Number(row.decree_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  chitGroupId: row.chit_group_id != null ? Number(row.chit_group_id) : null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  principalAmount: Number(row.principal_amount ?? 0),
  decreeAmount: Number(row.decree_amount ?? 0),
  interestBefore: Number(row.interest_before ?? 0),
  interestAfter: Number(row.interest_after ?? 0),
  decreeDate: row.decree_date ? String(row.decree_date).slice(0, 10) : null,
  courtFee: Number(row.court_fee ?? 0),
  advocateFee: Number(row.advocate_fee ?? 0),
  processFee: Number(row.process_fee ?? 0),
  typingCharges: Number(row.typing_charges ?? 0),
  stampsMisc: Number(row.stamps_misc ?? 0),
  advertisement: Number(row.advertisement ?? 0),
  decreeCost: Number(row.decree_cost ?? 0),
  interestAmount: Number(row.interest_amount ?? 0),
  claimAmount: Number(row.claim_amount ?? 0),
  noOfDays: Number(row.no_of_days ?? 0),
  subscriberName: row.subscriber_name ?? null,
  memberAddress: row.member_address ?? null,
  chitReference: row.chit_reference ?? null,
  sfDate: row.sf_date ? String(row.sf_date).slice(0, 10) : null,
  sfAmount: Number(row.sf_amount ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT d.*, b.branchName AS branch_name, sf.chit_group_id
  FROM tblSuitFileDecree d
  LEFT JOIN tblBranch b ON b.branchID = d.branch_id
  LEFT JOIN tblSuitFile sf ON sf.suit_file_id = d.suit_file_id
`;

const memberAddressSubquery = `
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
    WHERE ma.member_id = sf.member_id
    ORDER BY CASE
      WHEN LOWER(ma.address_type) = 'current' THEN 1
      WHEN LOWER(ma.address_type) = 'residential' THEN 2
      ELSE 3
    END, ma.address_id ASC
    LIMIT 1
  )
`;

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const suitFileNo = emptyToNull(request.query.suitFileNo);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!suitFileNo) throw AppError.validation('suitFileNo is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT sf.suit_file_id, sf.suit_file_code, sf.subscriber_name, sf.suit_file_date,
              sf.claim_amount, sf.member_id, sf.chit_number,
              g.group_code,
              ${memberAddressSubquery} AS member_address
       FROM tblSuitFile sf
       LEFT JOIN tblChitGroup g ON g.group_id = sf.chit_group_id
       WHERE sf.branch_id = ? AND sf.status = 'Active'
         AND (sf.suit_file_code = ? OR sf.suit_number = ?)
       LIMIT 1`,
      [branchId, suitFileNo, suitFileNo]
    );
    if (!rows[0]) throw AppError.notFound('Suit file not found for this branch.');

    const row = rows[0];
    const group = row.group_code ? String(row.group_code) : '';
    const chit = row.chit_number ? String(row.chit_number) : '';
    const chitReference = group && chit ? `${group} - ${chit}` : group || chit || null;

    sendSuccess(response, {
      suitFileId: Number(row.suit_file_id),
      suitFileNo: row.suit_file_code ?? suitFileNo,
      subscriberName: row.subscriber_name ?? null,
      chitReference,
      memberAddress: row.member_address ? String(row.member_address) : null,
      sfDate: row.suit_file_date ? String(row.suit_file_date).slice(0, 10) : null,
      sfAmount: Number(row.claim_amount ?? 0),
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
    const chitGroupId = intOrNull(request.query.chitGroupId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`d.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('d.branch_id = ?');
      params.push(branchId);
    }
    if (chitGroupId) {
      filters.push('sf.chit_group_id = ?');
      params.push(chitGroupId);
    }
    if (dateFrom) {
      filters.push('d.decree_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('d.decree_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblSuitFileDecree d
       LEFT JOIN tblSuitFile sf ON sf.suit_file_id = d.suit_file_id
       ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY d.decree_date DESC, d.decree_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No suit file decrees found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid decree id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE d.decree_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Suit file decree not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const suitFileNo = emptyToNull(body.suitFileNo);
    const principalAmount = numOrZero(body.principalAmount);
    const decreeAmount = numOrZero(body.decreeAmount);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!suitFileNo) throw AppError.validation('Suit file number is required.');
    if (principalAmount <= 0) throw AppError.validation('Principal amount is required.');
    if (decreeAmount <= 0) throw AppError.validation('Decree amount is required.');

    const suitFileId = intOrNull(body.suitFileId);
    const { decreeCost, interestAmount, claimAmount, noOfDays } = computeDecreeFields(body);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileDecree (
         branch_id, suit_file_id, suit_file_no, principal_amount, decree_amount,
         interest_before, interest_after, decree_date,
         court_fee, advocate_fee, process_fee, typing_charges, stamps_misc, advertisement,
         decree_cost, interest_amount, claim_amount, no_of_days,
         subscriber_name, member_address, chit_reference, sf_date, sf_amount,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        suitFileId,
        suitFileNo,
        principalAmount,
        decreeAmount,
        numOrZero(body.interestBefore),
        numOrZero(body.interestAfter),
        emptyToNull(body.decreeDate),
        numOrZero(body.courtFee),
        numOrZero(body.advocateFee),
        numOrZero(body.processFee),
        numOrZero(body.typingCharges),
        numOrZero(body.stampsMisc),
        numOrZero(body.advertisement),
        decreeCost,
        interestAmount,
        claimAmount,
        noOfDays,
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitDecree', Number(result.insertId));
    sendSuccess(
      response,
      { decreeId: result.insertId },
      'Suit File Decree has been Inserted Successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid decree id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileDecree WHERE decree_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Suit file decree not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled decree cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const principalAmount =
      body.principalAmount !== undefined ? numOrZero(body.principalAmount) : Number(existing.principal_amount);
    const decreeAmount =
      body.decreeAmount !== undefined ? numOrZero(body.decreeAmount) : Number(existing.decree_amount);
    if (principalAmount <= 0) throw AppError.validation('Principal amount is required.');
    if (decreeAmount <= 0) throw AppError.validation('Decree amount is required.');

    const mergedBody = {
      ...body,
      principalAmount,
      decreeAmount,
      interestBefore:
        body.interestBefore !== undefined ? body.interestBefore : existing.interest_before,
      interestAfter: body.interestAfter !== undefined ? body.interestAfter : existing.interest_after,
      courtFee: body.courtFee !== undefined ? body.courtFee : existing.court_fee,
      advocateFee: body.advocateFee !== undefined ? body.advocateFee : existing.advocate_fee,
      processFee: body.processFee !== undefined ? body.processFee : existing.process_fee,
      typingCharges: body.typingCharges !== undefined ? body.typingCharges : existing.typing_charges,
      stampsMisc: body.stampsMisc !== undefined ? body.stampsMisc : existing.stamps_misc,
      advertisement: body.advertisement !== undefined ? body.advertisement : existing.advertisement,
      sfDate: body.sfDate !== undefined ? body.sfDate : existing.sf_date,
      decreeDate: body.decreeDate !== undefined ? body.decreeDate : existing.decree_date,
    };
    const { decreeCost, interestAmount, claimAmount, noOfDays } = computeDecreeFields(mergedBody);

    await pool.query(
      `UPDATE tblSuitFileDecree SET
         suit_file_id = ?, suit_file_no = ?, principal_amount = ?, decree_amount = ?,
         interest_before = ?, interest_after = ?, decree_date = ?,
         court_fee = ?, advocate_fee = ?, process_fee = ?, typing_charges = ?,
         stamps_misc = ?, advertisement = ?, decree_cost = ?, interest_amount = ?,
         claim_amount = ?, no_of_days = ?,
         subscriber_name = ?, member_address = ?, chit_reference = ?,
         sf_date = ?, sf_amount = ?
       WHERE decree_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        principalAmount,
        decreeAmount,
        numOrZero(body.interestBefore),
        numOrZero(body.interestAfter),
        emptyToNull(body.decreeDate),
        numOrZero(body.courtFee),
        numOrZero(body.advocateFee),
        numOrZero(body.processFee),
        numOrZero(body.typingCharges),
        numOrZero(body.stampsMisc),
        numOrZero(body.advertisement),
        decreeCost,
        interestAmount,
        claimAmount,
        noOfDays,
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        id,
      ]
    );

    sendSuccess(
      response,
      { decreeId: id },
      'Suit File Decree has been Inserted Successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid decree id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileDecree SET status = 'Cancelled' WHERE decree_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Suit file decree not found.');
    sendSuccess(response, { decreeId: id, status: 'Cancelled' });
  })
);

export default router;