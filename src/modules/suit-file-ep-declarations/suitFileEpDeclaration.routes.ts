/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file ep declaration routes for the suit file ep declarations.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';
import {
  countActiveEpFilings,
  fetchLatestActiveDecree,
  resolveSuitFileByBranchAndNo,
} from '../suite-file/suitFilePreview.helper';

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

/*
 * This function is used to define the round2 type.
*/
const round2 = (n: number) => Math.round(n * 100) / 100;

const epAwardFeeKeys = ['courtFee', 'advocateFee', 'typingCharges', 'stampsMisc'] as const;

/*
 * This function is used to define the sumEpAwardFees type.
*/
const sumEpAwardFees = (body: Record<string, unknown>) => {
  let total = 0;
  for (const key of epAwardFeeKeys) {
    total += numOrZero(body[key]);
  }
  return round2(total);
};

/*
 * This function is used to define the computeEpAmounts type.
*/
const computeEpAmounts = (body: Record<string, unknown>) => {
  const decreeAmt = numOrZero(body.decreeAmt);
  const decreeCost = numOrZero(body.decreeCost);
  const interestAmt = numOrZero(body.interestAmt);
  const totalAmt =
    body.totalAmt !== undefined ? numOrZero(body.totalAmt) : round2(decreeAmt + decreeCost + interestAmt);
  const lessPayment = numOrZero(body.lessPayment);
  const lessInterest = numOrZero(body.lessInterest);
  const balance =
    body.balance !== undefined
      ? numOrZero(body.balance)
      : round2(totalAmt - lessPayment - lessInterest);
  const epCost = body.epCost !== undefined ? numOrZero(body.epCost) : sumEpAwardFees(body);
  const totalEpClaim =
    body.totalEpClaim !== undefined ? numOrZero(body.totalEpClaim) : round2(balance + epCost);
  return { totalAmt, balance, epCost, totalEpClaim };
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  epId: Number(row.ep_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  epNo: row.ep_no ?? null,
  epDate: row.ep_date ? String(row.ep_date).slice(0, 10) : null,
  decreeAmt: Number(row.decree_amt ?? 0),
  decreeCost: Number(row.decree_cost ?? 0),
  interestAmt: Number(row.interest_amt ?? 0),
  totalAmt: Number(row.total_amt ?? 0),
  lessPayment: Number(row.less_payment ?? 0),
  lessInterest: Number(row.less_interest ?? 0),
  balance: Number(row.balance ?? 0),
  courtFee: Number(row.court_fee ?? 0),
  advocateFee: Number(row.advocate_fee ?? 0),
  typingCharges: Number(row.typing_charges ?? 0),
  stampsMisc: Number(row.stamps_misc ?? 0),
  epCost: Number(row.ep_cost ?? 0),
  totalEpClaim: Number(row.total_ep_claim ?? 0),
  subscriberName: row.subscriber_name ?? null,
  memberAddress: row.member_address ?? null,
  chitReference: row.chit_reference ?? null,
  sfDate: row.sf_date ? String(row.sf_date).slice(0, 10) : null,
  sfAmount: Number(row.sf_amount ?? 0),
  epFiledCount: Number(row.ep_filed_count ?? 0),
  decreeDate: row.decree_date ? String(row.decree_date).slice(0, 10) : null,
  decreeAmountInfo: row.decree_amount_info ?? null,
  totalInterest: Number(row.total_interest ?? 0),
  noOfDays: Number(row.no_of_days ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT e.*, b.branchName AS branch_name
  FROM tblSuitFileEpDeclaration e
  LEFT JOIN tblBranch b ON b.branchID = e.branch_id
`;

/*
 * This function is used to define the nextEpNo type.
*/
async function nextEpNo(branchId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(CAST(ep_no AS UNSIGNED)), 0) + 1 AS next_no
     FROM tblSuitFileEpDeclaration
     WHERE branch_id = ? AND ep_no REGEXP '^[0-9]+$'`,
    [branchId]
  );
  const next = Number(rows[0]?.next_no ?? 1);
  return String(next);
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const suitFileNo = emptyToNull(request.query.suitFileNo);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!suitFileNo) throw AppError.validation('suitFileNo is required.');

    const suitFile = await resolveSuitFileByBranchAndNo(branchId, suitFileNo);
    if (!suitFile) throw AppError.notFound('Suit file not found for this branch.');

    const decree = await fetchLatestActiveDecree(suitFile.suitFileId);
    const epFiledCount = await countActiveEpFilings(suitFile.suitFileId);

    sendSuccess(response, {
      suitFileId: suitFile.suitFileId,
      suitFileNo: suitFile.suitFileNo,
      subscriberName: suitFile.subscriberName,
      chitReference: suitFile.chitReference,
      memberAddress: suitFile.memberAddress,
      sfDate: suitFile.sfDate,
      sfAmount: suitFile.sfAmount,
      epFiledCount,
      decreeDate: decree?.decreeDate ?? null,
      decreeAmt: decree?.decreeAmt ?? 0,
      decreeCost: decree?.decreeCost ?? 0,
      interestAmt: decree?.interestAmt ?? 0,
      decreeAmountInfo: decree?.decreeAmountInfo ?? null,
      totalInterest: decree?.totalInterest ?? 0,
      noOfDays: decree?.noOfDays ?? 0,
    });
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    if (!branchId) throw AppError.validation('branchId is required.');
    sendSuccess(response, { epNo: await nextEpNo(branchId) });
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

    const filters: string[] = [`e.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    const joinSuitFile = chitGroupId ? ' INNER JOIN tblSuitFile sf ON sf.suit_file_id = e.suit_file_id ' : '';

    if (branchId) {
      filters.push('e.branch_id = ?');
      params.push(branchId);
    }
    if (chitGroupId) {
      filters.push('sf.chit_group_id = ?');
      params.push(chitGroupId);
    }
    if (dateFrom) {
      filters.push('e.ep_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('e.ep_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileEpDeclaration e ${joinSuitFile} ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${joinSuitFile} ${where}
       ORDER BY e.ep_date DESC, e.ep_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No EP declarations found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP declaration id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE e.ep_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('EP declaration not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const epDate = emptyToNull(body.epDate);
    const suitFileNo = emptyToNull(body.suitFileNo);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!epDate) throw AppError.validation('EP date is required.');
    if (!suitFileNo) throw AppError.validation('Suit file number is required.');

    let epNo = emptyToNull(body.epNo);
    if (!epNo) epNo = await nextEpNo(branchId);

    const amounts = computeEpAmounts(body);
    const suitFileId = intOrNull(body.suitFileId);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileEpDeclaration (
         branch_id, suit_file_id, suit_file_no, ep_no, ep_date,
         decree_amt, decree_cost, interest_amt, total_amt, less_payment, less_interest, balance,
         court_fee, advocate_fee, typing_charges, stamps_misc, ep_cost, total_ep_claim,
         subscriber_name, member_address, chit_reference, sf_date, sf_amount, ep_filed_count,
         decree_date, decree_amount_info, total_interest, no_of_days,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        suitFileId,
        suitFileNo,
        epNo,
        epDate,
        numOrZero(body.decreeAmt),
        numOrZero(body.decreeCost),
        numOrZero(body.interestAmt),
        amounts.totalAmt,
        numOrZero(body.lessPayment),
        numOrZero(body.lessInterest),
        amounts.balance,
        numOrZero(body.courtFee),
        numOrZero(body.advocateFee),
        numOrZero(body.typingCharges),
        numOrZero(body.stampsMisc),
        amounts.epCost,
        amounts.totalEpClaim,
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        intOrNull(body.epFiledCount) ?? 0,
        emptyToNull(body.decreeDate),
        emptyToNull(body.decreeAmountInfo),
        numOrZero(body.totalInterest),
        intOrNull(body.noOfDays) ?? 0,
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitEpDeclaration', Number(result.insertId));
    sendSuccess(
      response,
      { epId: result.insertId },
      'Suit File EP has been Inserted Successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP declaration id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileEpDeclaration WHERE ep_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('EP declaration not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled EP declaration cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const amounts = computeEpAmounts(body);

    await pool.query(
      `UPDATE tblSuitFileEpDeclaration SET
         suit_file_id = ?, suit_file_no = ?, ep_no = ?, ep_date = ?,
         decree_amt = ?, decree_cost = ?, interest_amt = ?, total_amt = ?,
         less_payment = ?, less_interest = ?, balance = ?,
         court_fee = ?, advocate_fee = ?, typing_charges = ?, stamps_misc = ?,
         ep_cost = ?, total_ep_claim = ?,
         subscriber_name = ?, member_address = ?, chit_reference = ?,
         sf_date = ?, sf_amount = ?, ep_filed_count = ?,
         decree_date = ?, decree_amount_info = ?, total_interest = ?, no_of_days = ?
       WHERE ep_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        emptyToNull(body.epNo) || existing.ep_no,
        emptyToNull(body.epDate) || String(existing.ep_date).slice(0, 10),
        numOrZero(body.decreeAmt),
        numOrZero(body.decreeCost),
        numOrZero(body.interestAmt),
        amounts.totalAmt,
        numOrZero(body.lessPayment),
        numOrZero(body.lessInterest),
        amounts.balance,
        numOrZero(body.courtFee),
        numOrZero(body.advocateFee),
        numOrZero(body.typingCharges),
        numOrZero(body.stampsMisc),
        amounts.epCost,
        amounts.totalEpClaim,
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        intOrNull(body.epFiledCount) ?? existing.ep_filed_count,
        emptyToNull(body.decreeDate),
        emptyToNull(body.decreeAmountInfo),
        numOrZero(body.totalInterest),
        intOrNull(body.noOfDays) ?? existing.no_of_days,
        id,
      ]
    );

    sendSuccess(
      response,
      { epId: id },
      'Suit File EP has been Inserted Successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP declaration id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileEpDeclaration SET status = 'Cancelled' WHERE ep_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('EP declaration not found.');
    sendSuccess(response, { epId: id, status: 'Cancelled' });
  })
);

export default router;