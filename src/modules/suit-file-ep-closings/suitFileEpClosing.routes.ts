/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file ep closing routes for the suit file ep closings.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';
import { resolveSuitFileByBranchAndNo } from '../suite-file/suitFilePreview.helper';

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

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  closingId: Number(row.closing_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  epNo: row.ep_no ?? null,
  closingDate: row.closing_date ? String(row.closing_date).slice(0, 10) : null,
  subSeqFilingDate: row.sub_seq_filing_date
    ? String(row.sub_seq_filing_date).slice(0, 10)
    : null,
  remarks: row.remarks ?? null,
  subscriberName: row.subscriber_name ?? null,
  memberAddress: row.member_address ?? null,
  chitReference: row.chit_reference ?? null,
  sfDate: row.sf_date ? String(row.sf_date).slice(0, 10) : null,
  sfAmount: Number(row.sf_amount ?? 0),
  epDate: row.ep_date ? String(row.ep_date).slice(0, 10) : null,
  epClaimAmount: Number(row.ep_claim_amount ?? 0),
  paidAmount: Number(row.paid_amount ?? 0),
  balance: Number(row.balance ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT c.*, b.branchName AS branch_name
  FROM tblSuitFileEpClosing c
  LEFT JOIN tblBranch b ON b.branchID = c.branch_id
`;

/*
 * This function is used to define the loadEpDeclaration type.
*/
async function loadEpDeclaration(branchId: number, epNo: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT *
     FROM tblSuitFileEpDeclaration
     WHERE branch_id = ? AND ep_no = ? AND status = 'Active'
     ORDER BY ep_id DESC
     LIMIT 1`,
    [branchId, epNo]
  );
  return rows[0] ?? null;
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const epNo = emptyToNull(request.query.epNo);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!epNo) throw AppError.validation('epNo is required.');

    const epRow = await loadEpDeclaration(branchId, epNo);
    if (!epRow) throw AppError.notFound('EP declaration not found for this branch and EP number.');

    const suitFileNo = epRow.suit_file_no ? String(epRow.suit_file_no) : '';
    const suitFile = suitFileNo
      ? await resolveSuitFileByBranchAndNo(branchId, suitFileNo)
      : null;

    const epClaimAmount = Number(epRow.total_ep_claim ?? 0);
    const paidAmount = 0;
    const balance = round2(epClaimAmount - paidAmount);

    sendSuccess(response, {
      suitFileId:
        epRow.suit_file_id != null ? Number(epRow.suit_file_id) : suitFile?.suitFileId ?? null,
      suitFileNo: epRow.suit_file_no ?? suitFile?.suitFileNo ?? null,
      epNo,
      epDate: epRow.ep_date ? String(epRow.ep_date).slice(0, 10) : null,
      epClaimAmount,
      paidAmount,
      balance,
      subscriberName: epRow.subscriber_name ?? suitFile?.subscriberName ?? null,
      memberAddress: epRow.member_address ?? suitFile?.memberAddress ?? null,
      chitReference: epRow.chit_reference ?? suitFile?.chitReference ?? null,
      sfDate: epRow.sf_date
        ? String(epRow.sf_date).slice(0, 10)
        : suitFile?.sfDate ?? null,
      sfAmount: Number(epRow.sf_amount ?? suitFile?.sfAmount ?? 0),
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

    const filters: string[] = [`c.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    const joinSuitFile = chitGroupId
      ? ' INNER JOIN tblSuitFile sf ON sf.suit_file_id = c.suit_file_id '
      : '';

    if (branchId) {
      filters.push('c.branch_id = ?');
      params.push(branchId);
    }
    if (chitGroupId) {
      filters.push('sf.chit_group_id = ?');
      params.push(chitGroupId);
    }
    if (dateFrom) {
      filters.push('c.closing_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('c.closing_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileEpClosing c ${joinSuitFile} ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${joinSuitFile} ${where}
       ORDER BY c.closing_date DESC, c.closing_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No EP closings found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP closing id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE c.closing_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('EP closing not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const epNo = emptyToNull(body.epNo);
    const closingDate = emptyToNull(body.closingDate);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!epNo) throw AppError.validation('EP number is required.');
    if (!closingDate) throw AppError.validation('Closing date is required.');

    const epClaimAmount = numOrZero(body.epClaimAmount);
    const paidAmount = numOrZero(body.paidAmount);
    const balance =
      body.balance !== undefined ? numOrZero(body.balance) : round2(epClaimAmount - paidAmount);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileEpClosing (
         branch_id, suit_file_id, suit_file_no, ep_no, closing_date, sub_seq_filing_date, remarks,
         subscriber_name, member_address, chit_reference, sf_date, sf_amount,
         ep_date, ep_claim_amount, paid_amount, balance,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        intOrNull(body.suitFileId),
        emptyToNull(body.suitFileNo),
        epNo,
        closingDate,
        emptyToNull(body.subSeqFilingDate),
        emptyToNull(body.remarks),
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        emptyToNull(body.epDate),
        epClaimAmount,
        paidAmount,
        balance,
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitEpClosing', Number(result.insertId));
    sendSuccess(
      response,
      { closingId: result.insertId },
      'EP Closing Details are entered successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP closing id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileEpClosing WHERE closing_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('EP closing not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled EP closing cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const epClaimAmount = numOrZero(body.epClaimAmount);
    const paidAmount = numOrZero(body.paidAmount);
    const balance =
      body.balance !== undefined ? numOrZero(body.balance) : round2(epClaimAmount - paidAmount);

    await pool.query(
      `UPDATE tblSuitFileEpClosing SET
         suit_file_id = ?, suit_file_no = ?, ep_no = ?, closing_date = ?,
         sub_seq_filing_date = ?, remarks = ?,
         subscriber_name = ?, member_address = ?, chit_reference = ?,
         sf_date = ?, sf_amount = ?, ep_date = ?, ep_claim_amount = ?,
         paid_amount = ?, balance = ?
       WHERE closing_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        emptyToNull(body.epNo) || existing.ep_no,
        emptyToNull(body.closingDate) || String(existing.closing_date).slice(0, 10),
        emptyToNull(body.subSeqFilingDate),
        emptyToNull(body.remarks),
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        emptyToNull(body.epDate),
        epClaimAmount,
        paidAmount,
        balance,
        id,
      ]
    );

    sendSuccess(
      response,
      { closingId: id },
      'EP Closing Details are entered successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP closing id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileEpClosing SET status = 'Cancelled' WHERE closing_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('EP closing not found.');
    sendSuccess(response, { closingId: id, status: 'Cancelled' });
  })
);

export default router;