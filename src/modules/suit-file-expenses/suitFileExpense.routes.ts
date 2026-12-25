/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file expense routes for the suit file expenses.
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

const feeFields = [
  'vakalatFee',
  'courtFee',
  'petitionFee',
  'processFee',
  'typingCharges',
  'advocateFee',
  'miscExpenses',
  'advertisementFee',
  'beta',
] as const;

/*
 * This function is used to define the sumFees type.
*/
const sumFees = (body: Record<string, unknown>) => {
  let total = 0;
  for (const key of feeFields) {
    total += numOrZero(body[key]);
  }
  return Math.round(total * 100) / 100;
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  expenseId: Number(row.expense_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  paymentSeries: row.payment_series ?? 'SFE',
  paymentNo: Number(row.payment_no ?? 0),
  expenseDate: row.expense_date ? String(row.expense_date).slice(0, 10) : null,
  vakalatFee: Number(row.vakalat_fee ?? 0),
  courtFee: Number(row.court_fee ?? 0),
  petitionFee: Number(row.petition_fee ?? 0),
  processFee: Number(row.process_fee ?? 0),
  typingCharges: Number(row.typing_charges ?? 0),
  advocateFee: Number(row.advocate_fee ?? 0),
  miscExpenses: Number(row.misc_expenses ?? 0),
  advertisementFee: Number(row.advertisement_fee ?? 0),
  beta: Number(row.beta ?? 0),
  totalAmount: Number(row.total_amount ?? 0),
  subscriberName: row.subscriber_name ?? null,
  chitReference: row.chit_reference ?? null,
  memberAddress: row.member_address ?? null,
  sfDate: row.sf_date ? String(row.sf_date).slice(0, 10) : null,
  sfAmount: Number(row.sf_amount ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT e.*, b.branchName AS branch_name
  FROM tblSuitFileExpense e
  LEFT JOIN tblBranch b ON b.branchID = e.branch_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblSuitFileExpense WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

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
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'SFE';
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
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`e.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('e.branch_id = ?');
      params.push(branchId);
    }
    if (dateFrom) {
      filters.push('e.expense_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('e.expense_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileExpense e ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY e.expense_date DESC, e.expense_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No suit file expenses found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid expense id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE e.expense_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Suit file expense not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const expenseDate = emptyToNull(body.expenseDate);
    const suitFileNo = emptyToNull(body.suitFileNo);
    const series = emptyToNull(body.paymentSeries) || 'SFE';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!expenseDate) throw AppError.validation('Expense date is required.');
    if (!suitFileNo) throw AppError.validation('Suit file number is required.');

    const computedTotal = sumFees(body);
    const totalAmount =
      body.totalAmount !== undefined ? numOrZero(body.totalAmount) : computedTotal;
    if (totalAmount <= 0) {
      throw AppError.validation('Total amount must be greater than zero.');
    }

    let paymentNo = intOrNull(body.paymentNo);
    if (!paymentNo || paymentNo < 1) paymentNo = await nextPaymentNo(branchId, series);

    const suitFileId = intOrNull(body.suitFileId);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileExpense (
         branch_id, suit_file_id, suit_file_no, payment_series, payment_no, expense_date,
         vakalat_fee, court_fee, petition_fee, process_fee, typing_charges, advocate_fee,
         misc_expenses, advertisement_fee, beta, total_amount,
         subscriber_name, chit_reference, member_address, sf_date, sf_amount,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        suitFileId,
        suitFileNo,
        series,
        paymentNo,
        expenseDate,
        numOrZero(body.vakalatFee),
        numOrZero(body.courtFee),
        numOrZero(body.petitionFee),
        numOrZero(body.processFee),
        numOrZero(body.typingCharges),
        numOrZero(body.advocateFee),
        numOrZero(body.miscExpenses),
        numOrZero(body.advertisementFee),
        numOrZero(body.beta),
        totalAmount,
        emptyToNull(body.subscriberName),
        emptyToNull(body.chitReference),
        emptyToNull(body.memberAddress),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitExpense', Number(result.insertId));
    sendSuccess(
      response,
      { expenseId: result.insertId },
      'Suit File Expenses have been inserted successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid expense id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileExpense WHERE expense_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Suit file expense not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled expense cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const computedTotal = sumFees(body);
    const totalAmount =
      body.totalAmount !== undefined ? numOrZero(body.totalAmount) : computedTotal;

    await pool.query(
      `UPDATE tblSuitFileExpense SET
         suit_file_id = ?, suit_file_no = ?, expense_date = ?,
         vakalat_fee = ?, court_fee = ?, petition_fee = ?, process_fee = ?,
         typing_charges = ?, advocate_fee = ?, misc_expenses = ?,
         advertisement_fee = ?, beta = ?, total_amount = ?,
         subscriber_name = ?, chit_reference = ?, member_address = ?,
         sf_date = ?, sf_amount = ?
       WHERE expense_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        emptyToNull(body.expenseDate) || String(existing.expense_date).slice(0, 10),
        numOrZero(body.vakalatFee),
        numOrZero(body.courtFee),
        numOrZero(body.petitionFee),
        numOrZero(body.processFee),
        numOrZero(body.typingCharges),
        numOrZero(body.advocateFee),
        numOrZero(body.miscExpenses),
        numOrZero(body.advertisementFee),
        numOrZero(body.beta),
        totalAmount,
        emptyToNull(body.subscriberName),
        emptyToNull(body.chitReference),
        emptyToNull(body.memberAddress),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        id,
      ]
    );

    sendSuccess(
      response,
      { expenseId: id },
      'Suit File Expenses have been inserted successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid expense id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileExpense SET status = 'Cancelled' WHERE expense_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Suit file expense not found.');
    sendSuccess(response, { expenseId: id, status: 'Cancelled' });
  })
);

export default router;