/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file ep attachment routes for the suit file ep attachments.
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
  fetchGuarantorJdrs,
  resolveSuitFileByBranchAndNo,
  type JdrChecklistItem,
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
 * This function is used to define the parseJdrs type.
*/
const parseJdrs = (raw: unknown): JdrChecklistItem[] => {
  if (raw == null || raw === '') return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item, index) => ({
      id: Number((item as { id?: number }).id ?? index + 1),
      name: String((item as { name?: string }).name ?? ''),
      selected: Boolean((item as { selected?: boolean }).selected),
    }));
  } catch {
    return [];
  }
};

/*
 * This function is used to define the stringifyJdrs type.
*/
const stringifyJdrs = (value: unknown) => {
  const items = parseJdrs(value);
  return JSON.stringify(items);
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  attachmentId: Number(row.attachment_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  suitFileId: row.suit_file_id != null ? Number(row.suit_file_id) : null,
  suitFileNo: row.suit_file_no ?? null,
  epNo: row.ep_no ?? null,
  epAttachDate: row.ep_attach_date ? String(row.ep_attach_date).slice(0, 10) : null,
  attachType: row.attach_type ?? null,
  jdrs: parseJdrs(row.jdrs_json),
  subscriberName: row.subscriber_name ?? null,
  memberAddress: row.member_address ?? null,
  chitReference: row.chit_reference ?? null,
  sfDate: row.sf_date ? String(row.sf_date).slice(0, 10) : null,
  sfAmount: Number(row.sf_amount ?? 0),
  epDate: row.ep_date ? String(row.ep_date).slice(0, 10) : null,
  epClaimAmount: Number(row.ep_claim_amount ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdBy: row.created_by != null ? Number(row.created_by) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT a.*, b.branchName AS branch_name
  FROM tblSuitFileEpAttachment a
  LEFT JOIN tblBranch b ON b.branchID = a.branch_id
`;

/*
 * This function is used to define the loadEpContext type.
*/
async function loadEpContext(branchId: number, epNo: string, suitFileNo: string | null) {
  const filters = [`branch_id = ?`, `ep_no = ?`, `status = 'Active'`];
  const params: Array<string | number> = [branchId, epNo];
  if (suitFileNo) {
    filters.push('(suit_file_no = ? OR suit_file_no IS NULL)');
    params.push(suitFileNo);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblSuitFileEpDeclaration
     WHERE ${filters.join(' AND ')}
     ORDER BY ep_id DESC
     LIMIT 1`,
    params
  );
  return rows[0] ?? null;
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const epNo = emptyToNull(request.query.epNo);
    const suitFileNo = emptyToNull(request.query.suitFileNo);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!epNo) throw AppError.validation('epNo is required.');

    const epRow = await loadEpContext(branchId, epNo, suitFileNo);
    if (!epRow) throw AppError.notFound('EP declaration not found for this branch and EP number.');

    const resolvedNo = suitFileNo || (epRow.suit_file_no ? String(epRow.suit_file_no) : '');
    const suitFile = resolvedNo
      ? await resolveSuitFileByBranchAndNo(branchId, resolvedNo)
      : null;

    const jdrs = await fetchGuarantorJdrs(
      suitFile?.memberId ?? null,
      suitFile?.chitGroupId ?? null
    );

    sendSuccess(response, {
      suitFileId: epRow.suit_file_id != null ? Number(epRow.suit_file_id) : suitFile?.suitFileId ?? null,
      suitFileNo: epRow.suit_file_no ?? suitFile?.suitFileNo ?? null,
      epNo,
      epDate: epRow.ep_date ? String(epRow.ep_date).slice(0, 10) : null,
      epClaimAmount: Number(epRow.total_ep_claim ?? 0),
      subscriberName: epRow.subscriber_name ?? suitFile?.subscriberName ?? null,
      memberAddress: epRow.member_address ?? suitFile?.memberAddress ?? null,
      chitReference: epRow.chit_reference ?? suitFile?.chitReference ?? null,
      sfDate: epRow.sf_date
        ? String(epRow.sf_date).slice(0, 10)
        : suitFile?.sfDate ?? null,
      sfAmount: Number(epRow.sf_amount ?? suitFile?.sfAmount ?? 0),
      jdrs,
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
    const attachType = emptyToNull(request.query.attachType);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const epNoFrom = emptyToNull(request.query.epNoFrom);
    const epNoTo = emptyToNull(request.query.epNoTo);

    const filters: string[] = [`a.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('a.branch_id = ?');
      params.push(branchId);
    }
    if (attachType) {
      filters.push('a.attach_type = ?');
      params.push(attachType);
    }
    if (dateFrom) {
      filters.push('a.ep_attach_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('a.ep_attach_date <= ?');
      params.push(dateTo);
    }
    if (epNoFrom) {
      filters.push('CAST(a.ep_no AS UNSIGNED) >= CAST(? AS UNSIGNED)');
      params.push(epNoFrom);
    }
    if (epNoTo) {
      filters.push('CAST(a.ep_no AS UNSIGNED) <= CAST(? AS UNSIGNED)');
      params.push(epNoTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileEpAttachment a ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY a.ep_attach_date DESC, a.attachment_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'Sorry there are no Results');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP attachment id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE a.attachment_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('EP attachment not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const epNo = emptyToNull(body.epNo);
    const epAttachDate = emptyToNull(body.epAttachDate);
    const attachType = emptyToNull(body.attachType);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!epNo) throw AppError.validation('EP number is required.');
    if (!epAttachDate) throw AppError.validation('EP attach date is required.');
    if (!attachType) throw AppError.validation('Attach type is required.');

    const suitFileNo = emptyToNull(body.suitFileNo);
    const epRow = await loadEpContext(branchId, epNo, suitFileNo);
    const suitFileId =
      intOrNull(body.suitFileId) ??
      (epRow?.suit_file_id != null ? Number(epRow.suit_file_id) : null);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFileEpAttachment (
         branch_id, suit_file_id, suit_file_no, ep_no, ep_attach_date, attach_type, jdrs_json,
         subscriber_name, member_address, chit_reference, sf_date, sf_amount, ep_date, ep_claim_amount,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        suitFileId,
        suitFileNo || epRow?.suit_file_no || null,
        epNo,
        epAttachDate,
        attachType,
        stringifyJdrs(body.jdrs),
        emptyToNull(body.subscriberName) || epRow?.subscriber_name || null,
        emptyToNull(body.memberAddress) || epRow?.member_address || null,
        emptyToNull(body.chitReference) || epRow?.chit_reference || null,
        emptyToNull(body.sfDate) ||
          (epRow?.sf_date ? String(epRow.sf_date).slice(0, 10) : null),
        numOrZero(body.sfAmount) || Number(epRow?.sf_amount ?? 0),
        emptyToNull(body.epDate) ||
          (epRow?.ep_date ? String(epRow.ep_date).slice(0, 10) : null),
        numOrZero(body.epClaimAmount) || Number(epRow?.total_ep_claim ?? 0),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('suitEpAttachment', Number(result.insertId));
    sendSuccess(
      response,
      { attachmentId: result.insertId },
      'Suit File EP Attachment have been Inserted Successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP attachment id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFileEpAttachment WHERE attachment_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('EP attachment not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled EP attachment cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;

    await pool.query(
      `UPDATE tblSuitFileEpAttachment SET
         suit_file_id = ?, suit_file_no = ?, ep_no = ?, ep_attach_date = ?, attach_type = ?,
         jdrs_json = ?, subscriber_name = ?, member_address = ?, chit_reference = ?,
         sf_date = ?, sf_amount = ?, ep_date = ?, ep_claim_amount = ?
       WHERE attachment_id = ?`,
      [
        body.suitFileId !== undefined ? intOrNull(body.suitFileId) : existing.suit_file_id,
        emptyToNull(body.suitFileNo) || existing.suit_file_no,
        emptyToNull(body.epNo) || existing.ep_no,
        emptyToNull(body.epAttachDate) || String(existing.ep_attach_date).slice(0, 10),
        emptyToNull(body.attachType) || existing.attach_type,
        stringifyJdrs(body.jdrs ?? existing.jdrs_json),
        emptyToNull(body.subscriberName),
        emptyToNull(body.memberAddress),
        emptyToNull(body.chitReference),
        emptyToNull(body.sfDate),
        numOrZero(body.sfAmount),
        emptyToNull(body.epDate),
        numOrZero(body.epClaimAmount),
        id,
      ]
    );

    sendSuccess(
      response,
      { attachmentId: id },
      'Suit File EP Attachment have been Inserted Successfully.'
    );
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid EP attachment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFileEpAttachment SET status = 'Cancelled' WHERE attachment_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('EP attachment not found.');
    sendSuccess(response, { attachmentId: id, status: 'Cancelled' });
  })
);

export default router;