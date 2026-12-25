/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file settlement routes for the suit file settlements.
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
  fetchLatestActiveDecree,
  fetchLatestActiveEpDeclaration,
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
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  settlementId: Number(row.settlement_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  settleDate: row.settle_date ? String(row.settle_date).slice(0, 10) : null,
  settleType: row.settle_type ?? 'Normal',
  settleAmount: Number(row.settle_amount ?? 0),
  authorizedBy: row.authorized_by ?? null,
  remarks: row.remarks ?? null,
  subscriberName: row.subscriber_name ?? null,
  memberAddress: row.member_address ?? null,
  chitReference: row.chit_reference ?? null,
  sfDate: row.sf_date ? String(row.sf_date).slice(0, 10) : null,
  sfAmount: Number(row.sf_amount ?? 0),
  decreeDate: row.decree_date ? String(row.decree_date).slice(0, 10) : null,
  decreeAmount: Number(row.decree_amount ?? 0),
  intAsOnDecree: Number(row.int_as_on_decree ?? 0),
  interestAsOnEp: Number(row.interest_as_on_ep ?? 0),
  totalInterest: Number(row.total_interest ?? 0),
  noOfDays: Number(row.no_of_days ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT s.*, b.branchName AS branch_name
  FROM tblSuitFileSettlement s
  LEFT JOIN tblBranch b ON b.branchID = s.branch_id
`;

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
    const epRow = await fetchLatestActiveEpDeclaration(branchId, suitFile.suitFileId);

    sendSuccess(response, {
      suitFileId: suitFile.suitFileId,
      suitFileNo: suitFile.suitFileNo,
      subscriberName: suitFile.subscriberName,
      chitReference: suitFile.chitReference,
      memberAddress: suitFile.memberAddress,
      sfDate: suitFile.sfDate,
      sfAmount: suitFile.sfAmount,
      decreeDate: decree?.decreeDate ?? null,
      decreeAmount: decree?.decreeAmt ?? 0,
      intAsOnDecree: decree?.intAsOnDecree ?? 0,
      interestAsOnEp: epRow ? Number(epRow.interest_amt ?? epRow.total_interest ?? 0) : 0,
      totalInterest:
        decree?.totalInterest ??
        (epRow ? Number(epRow.total_interest ?? 0) : 0),
      noOfDays: decree?.noOfDays ?? 0,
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
    const settleType = emptyToNull(request.query.settleType);

    const filters: string[] = [`s.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    const joinSuitFile = groupId
      ? ' INNER JOIN tblSuitFile sf ON sf.suit_file_id = s.suit_file_id '
      : '';
    if (branchId) {
      filters.push('s.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('sf.chit_group_id = ?');
      params.push(groupId);
    }
    if (settleType) {
      filters.push('s.settle_type = ?');
      params.push(settleType);
    }
    if (dateFrom) {
      filters.push('s.settle_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('s.settle_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileSettlement s ${joinSuitFile} ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${joinSuitFile} ${where}
       ORDER BY s.settle_date DESC, s.settlement_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No suit file settlements found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid settlement id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE s.settlement_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Suit file settlement not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const suitFileNo = emptyToNull(body.suitFileNo);
    const settleDate = emptyToNull(body.settleDate);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!suitFileNo) throw AppError.validation('Suit file number is required.');
    if (!settleDate) throw AppError.validation('Settlement date is required.');

    const suitFileId = intOrNull(body.suitFileId);
    const settleType = emptyToNull(body.settleType) || 'Normal';

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileSettlement (
         branch_id, suit_file_id, suit_file_no, settle_date, settle_type, settle_amount,
         authorized_by, remarks,
         subscriber_name, member_address, chit_reference, sf_date, sf_amount,
         decree_date, decree_amount, int_as_on_decree, interest_as_on_ep, total_interest, no_of_days,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        suitFileId,
        suitFileNo,
        settleDate,
        settleType,
        numOrZero(body.settleAmount),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.remarks),
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        emptyToNull(body.decreeDate),
        numOrZero(body.decreeAmount),
        numOrZero(body.intAsOnDecree),
        numOrZero(body.interestAsOnEp),
        numOrZero(body.totalInterest),
        intOrNull(body.noOfDays) ?? 0,
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitSettlement', Number(result.insertId));
    sendSuccess(
      response,
      { settlementId: result.insertId },
      'Suit Filed Settlement Inserted successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid settlement id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileSettlement WHERE settlement_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Suit file settlement not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled settlement cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;

    await pool.query(
      `UPDATE tblSuitFileSettlement SET
         suit_file_id = ?, suit_file_no = ?, settle_date = ?, settle_type = ?, settle_amount = ?,
         authorized_by = ?, remarks = ?,
         subscriber_name = ?, member_address = ?, chit_reference = ?, sf_date = ?, sf_amount = ?,
         decree_date = ?, decree_amount = ?, int_as_on_decree = ?, interest_as_on_ep = ?,
         total_interest = ?, no_of_days = ?
       WHERE settlement_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        emptyToNull(body.settleDate) || String(existing.settle_date).slice(0, 10),
        emptyToNull(body.settleType) || existing.settle_type,
        numOrZero(body.settleAmount),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.remarks),
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        emptyToNull(body.decreeDate),
        numOrZero(body.decreeAmount),
        numOrZero(body.intAsOnDecree),
        numOrZero(body.interestAsOnEp),
        numOrZero(body.totalInterest),
        intOrNull(body.noOfDays) ?? existing.no_of_days,
        id,
      ]
    );

    sendSuccess(
      response,
      { settlementId: id },
      'Suit Filed Settlement Inserted successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid settlement id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileSettlement SET status = 'Cancelled' WHERE settlement_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Suit file settlement not found.');
    sendSuccess(response, { settlementId: id, status: 'Cancelled' });
  })
);

export default router;