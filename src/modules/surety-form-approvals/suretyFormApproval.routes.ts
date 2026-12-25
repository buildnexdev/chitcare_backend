/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the surety form approval routes for the surety form approvals.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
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
 * This function is used to define the GuarantorInput type.
*/
type GuarantorInput = {
  guarantorId: number | null;
  guarantorName: string;
  verifiedDate: string | null;
  sortOrder: number;
};

/*
 * This function is used to define the normalizeGuarantors type.
*/
const normalizeGuarantors = (value: unknown): GuarantorInput[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      const row = item as Record<string, unknown>;
      const guarantorName = emptyToNull(row.guarantorName);
      if (!guarantorName) return null;
      return {
        guarantorId: intOrNull(row.guarantorId),
        guarantorName,
        verifiedDate: emptyToNull(row.verifiedDate),
        sortOrder: intOrNull(row.sortOrder) ?? index + 1,
      };
    })
    .filter((row): row is GuarantorInput => row !== null);
};

/*
 * This function is used to define the mapGuarantorRow type.
*/
const mapGuarantorRow = (row: RowDataPacket) => ({
  id: Number(row.id),
  approvalId: Number(row.approval_id),
  guarantorId: row.guarantor_id != null ? Number(row.guarantor_id) : null,
  guarantorName: row.guarantor_name ?? '',
  verifiedDate: row.verified_date ? String(row.verified_date).slice(0, 10) : null,
  sortOrder: Number(row.sort_order ?? 0),
});

/*
 * This function is used to define the loadGuarantors type.
*/
const loadGuarantors = async (connection: PoolConnection | typeof pool, approvalId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT * FROM tblSuretyFormApprovalGuarantor
     WHERE approval_id = ?
     ORDER BY sort_order ASC, id ASC`,
    [approvalId]
  );
  return rows.map(mapGuarantorRow);
};

/*
 * This function is used to define the mapApprovalRow type.
*/
const mapApprovalRow = (row: RowDataPacket, guarantors: ReturnType<typeof mapGuarantorRow>[]) => ({
  approvalId: Number(row.approval_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  ticketNumber: row.ticket_number ?? null,
  prizedSubscriber: row.prized_subscriber ?? '',
  issueDate: row.issue_date ? String(row.issue_date).slice(0, 10) : null,
  submissionDate: row.submission_date ? String(row.submission_date).slice(0, 10) : null,
  approvalDate: row.approval_date ? String(row.approval_date).slice(0, 10) : null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  guarantorCount: guarantors.length,
  guarantors,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const HEADER_SELECT = `
  SELECT a.*, b.branchName AS branch_name, g.group_code, g.group_name
  FROM tblSuretyFormApproval a
  LEFT JOIN tblBranch b ON b.branchID = a.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = a.group_id
`;

/*
 * This function is used to define the loadLatestSubmission type.
*/
async function loadLatestSubmission(branchId: number, groupId: number, ticketNumber: string) {
  const [submissionRows] = await pool.query<RowDataPacket[]>(
    `SELECT submission_id, issue_date, submission_date, approval_date, prized_subscriber
     FROM tblSuretyFormSubmission
     WHERE status = 'Active' AND branch_id = ? AND group_id = ? AND ticket_number = ?
     ORDER BY submission_id DESC
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const submission = submissionRows[0];
  if (!submission) return null;

  const [guarantorRows] = await pool.query<RowDataPacket[]>(
    `SELECT guarantor_id, guarantor_name, verified_date, sort_order
     FROM tblSuretyFormSubmissionGuarantor
     WHERE submission_id = ?
     ORDER BY sort_order ASC, id ASC`,
    [Number(submission.submission_id)]
  );

  return {
    submissionId: Number(submission.submission_id),
    issueDate: submission.issue_date ? String(submission.issue_date).slice(0, 10) : null,
    submissionDate: submission.submission_date
      ? String(submission.submission_date).slice(0, 10)
      : null,
    approvalDate: submission.approval_date
      ? String(submission.approval_date).slice(0, 10)
      : null,
    prizedSubscriber: submission.prized_subscriber ?? '',
    guarantors: guarantorRows.map((row, index) => ({
      guarantorId: row.guarantor_id != null ? Number(row.guarantor_id) : null,
      guarantorName: row.guarantor_name ?? '',
      verifiedDate: row.verified_date ? String(row.verified_date).slice(0, 10) : null,
      sortOrder: Number(row.sort_order ?? index + 1),
    })),
  };
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.ticket_number, ${memberNameExpr('m')} AS prized_subscriber,
            g.group_code, g.group_name
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     WHERE g.branch_id = ? AND gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const member = memberRows[0];
  if (!member) return null;

  const [auctionRows] = await pool.query<RowDataPacket[]>(
    `SELECT prized_subscriber_name
     FROM tblAuctionEntry
     WHERE branch_id = ? AND group_id = ? AND ticket_number = ? AND status = 'Active'
     ORDER BY auction_date DESC, auction_entry_id DESC
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );

  const prizedSubscriber =
    auctionRows[0]?.prized_subscriber_name ?? member.prized_subscriber ?? '';
  const fromSubmission = await loadLatestSubmission(branchId, groupId, ticketNumber);

  return {
    ticketNumber: member.ticket_number ?? ticketNumber,
    prizedSubscriber: fromSubmission?.prizedSubscriber || prizedSubscriber,
    groupCode: member.group_code ?? null,
    groupName: member.group_name ?? null,
    issueDate: fromSubmission?.issueDate ?? null,
    submissionDate: fromSubmission?.submissionDate ?? null,
    sourceSubmissionId: fromSubmission?.submissionId ?? null,
    guarantors: fromSubmission?.guarantors ?? [],
  };
}

/*
 * This function is used to define the replaceGuarantors type.
*/
const replaceGuarantors = async (
  connection: PoolConnection,
  approvalId: number,
  guarantors: GuarantorInput[]
) => {
  await connection.query(`DELETE FROM tblSuretyFormApprovalGuarantor WHERE approval_id = ?`, [
    approvalId,
  ]);
  for (const line of guarantors) {
    await connection.query(
      `INSERT INTO tblSuretyFormApprovalGuarantor
         (approval_id, guarantor_id, guarantor_name, verified_date, sort_order)
       VALUES (?, ?, ?, ?, ?)`,
      [approvalId, line.guarantorId, line.guarantorName, line.verifiedDate, line.sortOrder]
    );
  }
};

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
    const filters: string[] = [`a.status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('a.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('a.group_id = ?');
      params.push(groupId);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuretyFormApproval a ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} ${where}
       ORDER BY a.approval_date DESC, a.approval_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = [];
    for (const row of rows) {
      const guarantors = await loadGuarantors(pool, Number(row.approval_id));
      data.push(mapApprovalRow(row, guarantors));
    }
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No surety form approvals found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid approval id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} WHERE a.approval_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Surety form approval not found.');
    const guarantors = await loadGuarantors(pool, id);
    sendSuccess(response, mapApprovalRow(rows[0], guarantors));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const approvalDate = emptyToNull(body.approvalDate);
    const guarantors = normalizeGuarantors(body.guarantors);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!approvalDate) throw AppError.validation('Approval date is required.');
    if (!guarantors.length) throw AppError.validation('Add at least one guarantor.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblSuretyFormApproval (
           branch_id, group_id, ticket_number, prized_subscriber,
           issue_date, submission_date, approval_date, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
        [
          branchId,
          groupId,
          ticketNumber,
          emptyToNull(body.prizedSubscriber) || preview?.prizedSubscriber || null,
          emptyToNull(body.issueDate) || preview?.issueDate || null,
          emptyToNull(body.submissionDate) || preview?.submissionDate || null,
          approvalDate,
          intOrNull(body.createdBy),
        ]
      );
      const approvalId = Number(result.insertId);
      await stampUniqueCode('suretyApproval', approvalId, connection);
      await replaceGuarantors(connection, approvalId, guarantors);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE a.approval_id = ? LIMIT 1`,
        [approvalId]
      );
      const savedGuarantors = await loadGuarantors(connection, approvalId);
      sendSuccess(
        response,
        mapApprovalRow(headerRows[0], savedGuarantors),
        'guarantor added successfully'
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid approval id.');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const approvalDate = emptyToNull(body.approvalDate);
    const guarantors = normalizeGuarantors(body.guarantors);
    if (!approvalDate) throw AppError.validation('Approval date is required.');
    if (!guarantors.length) throw AppError.validation('Add at least one guarantor.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM tblSuretyFormApproval WHERE approval_id = ? LIMIT 1`,
        [id]
      );
      const existing = existingRows[0];
      if (!existing) throw AppError.notFound('Surety form approval not found.');
      if (existing.status === 'Cancelled') {
        throw AppError.validation('Cancelled approval cannot be edited.');
      }

      await connection.query(
        `UPDATE tblSuretyFormApproval SET
           prized_subscriber = COALESCE(?, prized_subscriber),
           issue_date = COALESCE(?, issue_date),
           submission_date = COALESCE(?, submission_date),
           approval_date = ?
         WHERE approval_id = ?`,
        [
          emptyToNull(body.prizedSubscriber),
          emptyToNull(body.issueDate),
          emptyToNull(body.submissionDate),
          approvalDate,
          id,
        ]
      );
      await replaceGuarantors(connection, id, guarantors);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE a.approval_id = ? LIMIT 1`,
        [id]
      );
      const savedGuarantors = await loadGuarantors(connection, id);
      sendSuccess(
        response,
        mapApprovalRow(headerRows[0], savedGuarantors),
        'Surety form approval updated'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid approval id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuretyFormApproval SET status = 'Cancelled' WHERE approval_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Surety form approval not found.');
    sendSuccess(response, { approvalId: id, status: 'Cancelled' });
  })
);

export default router;