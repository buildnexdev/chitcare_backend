/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the court dairy routes.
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

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  dairyId: Number(row.dairy_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  paymentSeries: row.payment_series ?? 'SFT',
  paymentNo: Number(row.payment_no ?? 0),
  entryDate: row.entry_date ? String(row.entry_date).slice(0, 10) : null,
  caseStatus: row.case_status ?? null,
  remarks: row.remarks ?? null,
  caseStage: row.case_stage ?? null,
  nextHearingDate: row.next_hearing_date ? String(row.next_hearing_date).slice(0, 10) : null,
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
  FROM tblCourtDairy e
  LEFT JOIN tblBranch b ON b.branchID = e.branch_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblCourtDairy WHERE branch_id = ? AND payment_series = ?`,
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
    const series = emptyToNull(request.query.series) || 'SFT';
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
    const suitFileNo = emptyToNull(request.query.suitFileNo);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`e.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('e.branch_id = ?');
      params.push(branchId);
    }
    if (suitFileNo) {
      filters.push('e.suit_file_no = ?');
      params.push(suitFileNo);
    }
    if (dateFrom) {
      filters.push('e.entry_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('e.entry_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblCourtDairy e ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY e.entry_date DESC, e.dairy_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No court dairy particulars found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid court dairy id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE e.dairy_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Court dairy particulars not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const entryDate = emptyToNull(body.entryDate);
    const suitFileNo = emptyToNull(body.suitFileNo);
    const series = emptyToNull(body.paymentSeries) || 'SFT';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!entryDate) throw AppError.validation('Entry date is required.');
    if (!suitFileNo) throw AppError.validation('Suit file number is required.');

    let paymentNo = intOrNull(body.paymentNo);
    if (!paymentNo || paymentNo < 1) paymentNo = await nextPaymentNo(branchId, series);

    const suitFileId = intOrNull(body.suitFileId);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblCourtDairy (
         branch_id, suit_file_id, suit_file_no, payment_series, payment_no, entry_date,
         case_status, remarks, case_stage, next_hearing_date,
         subscriber_name, chit_reference, member_address, sf_date, sf_amount,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        suitFileId,
        suitFileNo,
        series,
        paymentNo,
        entryDate,
        emptyToNull(body.caseStatus),
        emptyToNull(body.remarks),
        emptyToNull(body.caseStage),
        emptyToNull(body.nextHearingDate),
        emptyToNull(body.subscriberName),
        emptyToNull(body.chitReference),
        emptyToNull(body.memberAddress),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('courtDiary', Number(result.insertId));
    sendSuccess(
      response,
      { dairyId: result.insertId },
      'Court Dairy Particulars have been inserted successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid court dairy id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblCourtDairy WHERE dairy_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Court dairy particulars not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled entry cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;

    await pool.query(
      `UPDATE tblCourtDairy SET
         suit_file_id = ?, suit_file_no = ?, entry_date = ?,
         case_status = ?, remarks = ?, case_stage = ?, next_hearing_date = ?,
         subscriber_name = ?, chit_reference = ?, member_address = ?,
         sf_date = ?, sf_amount = ?
       WHERE dairy_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        emptyToNull(body.entryDate) || String(existing.entry_date).slice(0, 10),
        emptyToNull(body.caseStatus),
        emptyToNull(body.remarks),
        emptyToNull(body.caseStage),
        emptyToNull(body.nextHearingDate),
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
      { dairyId: id },
      'Court Dairy Particulars have been inserted successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid court dairy id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblCourtDairy SET status = 'Cancelled' WHERE dairy_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Court dairy particulars not found.');
    sendSuccess(response, { dairyId: id, status: 'Cancelled' });
  })
);

export default router;