/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the surety form submission routes for the surety form submissions.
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
  submissionId: Number(row.submission_id),
  guarantorId: row.guarantor_id != null ? Number(row.guarantor_id) : null,
  guarantorName: row.guarantor_name ?? '',
  verifiedDate: row.verified_date ? String(row.verified_date).slice(0, 10) : null,
  sortOrder: Number(row.sort_order ?? 0),
});

/*
 * This function is used to define the loadGuarantors type.
*/
const loadGuarantors = async (connection: PoolConnection | typeof pool, submissionId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT * FROM tblSuretyFormSubmissionGuarantor
     WHERE submission_id = ?
     ORDER BY sort_order ASC, id ASC`,
    [submissionId]
  );
  return rows.map(mapGuarantorRow);
};

/*
 * This function is used to define the mapSubmissionRow type.
*/
const mapSubmissionRow = (
  row: RowDataPacket,
  guarantors: ReturnType<typeof mapGuarantorRow>[]
) => ({
  submissionId: Number(row.submission_id),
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
  SELECT s.*, b.branchName AS branch_name, g.group_code, g.group_name
  FROM tblSuretyFormSubmission s
  LEFT JOIN tblBranch b ON b.branchID = s.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = s.group_id
`;

/*
 * This function is used to define the loadLatestIssueGuarantors type.
*/
async function loadLatestIssueGuarantors(
  branchId: number,
  groupId: number,
  ticketNumber: string
) {
  const [issueRows] = await pool.query<RowDataPacket[]>(
    `SELECT issue_id, issue_date, prized_subscriber
     FROM tblSuretyFormIssue
     WHERE status = 'Active' AND branch_id = ? AND group_id = ? AND ticket_number = ?
     ORDER BY issue_id DESC
     LIMIT 1`,
    [branchId, groupId, ticketNumber]
  );
  const issue = issueRows[0];
  if (!issue) return null;

  const [guarantorRows] = await pool.query<RowDataPacket[]>(
    `SELECT guarantor_id, guarantor_name, verified_date, sort_order
     FROM tblSuretyFormIssueGuarantor
     WHERE issue_id = ?
     ORDER BY sort_order ASC, id ASC`,
    [Number(issue.issue_id)]
  );

  return {
    issueId: Number(issue.issue_id),
    issueDate: issue.issue_date ? String(issue.issue_date).slice(0, 10) : null,
    prizedSubscriber: issue.prized_subscriber ?? '',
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
  const fromIssue = await loadLatestIssueGuarantors(branchId, groupId, ticketNumber);

  return {
    ticketNumber: member.ticket_number ?? ticketNumber,
    prizedSubscriber: fromIssue?.prizedSubscriber || prizedSubscriber,
    groupCode: member.group_code ?? null,
    groupName: member.group_name ?? null,
    issueDate: fromIssue?.issueDate ?? null,
    sourceIssueId: fromIssue?.issueId ?? null,
    guarantors: fromIssue?.guarantors ?? [],
  };
}

/*
 * This function is used to define the replaceGuarantors type.
*/
const replaceGuarantors = async (
  connection: PoolConnection,
  submissionId: number,
  guarantors: GuarantorInput[]
) => {
  await connection.query(`DELETE FROM tblSuretyFormSubmissionGuarantor WHERE submission_id = ?`, [
    submissionId,
  ]);
  for (const line of guarantors) {
    await connection.query(
      `INSERT INTO tblSuretyFormSubmissionGuarantor
         (submission_id, guarantor_id, guarantor_name, verified_date, sort_order)
       VALUES (?, ?, ?, ?, ?)`,
      [submissionId, line.guarantorId, line.guarantorName, line.verifiedDate, line.sortOrder]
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
    const filters: string[] = [`s.status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('s.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('s.group_id = ?');
      params.push(groupId);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuretyFormSubmission s ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} ${where}
       ORDER BY s.submission_date DESC, s.submission_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = [];
    for (const row of rows) {
      const guarantors = await loadGuarantors(pool, Number(row.submission_id));
      data.push(mapSubmissionRow(row, guarantors));
    }
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No surety form submissions found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid submission id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} WHERE s.submission_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Surety form submission not found.');
    const guarantors = await loadGuarantors(pool, id);
    sendSuccess(response, mapSubmissionRow(rows[0], guarantors));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const guarantors = normalizeGuarantors(body.guarantors);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!guarantors.length) throw AppError.validation('Add at least one guarantor.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblSuretyFormSubmission (
           branch_id, group_id, ticket_number, prized_subscriber,
           issue_date, submission_date, approval_date, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
        [
          branchId,
          groupId,
          ticketNumber,
          emptyToNull(body.prizedSubscriber) || preview?.prizedSubscriber || null,
          emptyToNull(body.issueDate) || preview?.issueDate || null,
          emptyToNull(body.submissionDate),
          emptyToNull(body.approvalDate),
          intOrNull(body.createdBy),
        ]
      );
      const submissionId = Number(result.insertId);
      await stampUniqueCode('suretySubmission', submissionId, connection);
      await replaceGuarantors(connection, submissionId, guarantors);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE s.submission_id = ? LIMIT 1`,
        [submissionId]
      );
      const savedGuarantors = await loadGuarantors(connection, submissionId);
      sendSuccess(
        response,
        mapSubmissionRow(headerRows[0], savedGuarantors),
        'Guarantor added successfully.'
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid submission id.');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const guarantors = normalizeGuarantors(body.guarantors);
    if (!guarantors.length) throw AppError.validation('Add at least one guarantor.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM tblSuretyFormSubmission WHERE submission_id = ? LIMIT 1`,
        [id]
      );
      const existing = existingRows[0];
      if (!existing) throw AppError.notFound('Surety form submission not found.');
      if (existing.status === 'Cancelled') {
        throw AppError.validation('Cancelled submission cannot be edited.');
      }

      await connection.query(
        `UPDATE tblSuretyFormSubmission SET
           prized_subscriber = COALESCE(?, prized_subscriber),
           issue_date = COALESCE(?, issue_date),
           submission_date = ?,
           approval_date = ?
         WHERE submission_id = ?`,
        [
          emptyToNull(body.prizedSubscriber),
          emptyToNull(body.issueDate),
          emptyToNull(body.submissionDate) ||
            (existing.submission_date ? String(existing.submission_date).slice(0, 10) : null),
          emptyToNull(body.approvalDate),
          id,
        ]
      );
      await replaceGuarantors(connection, id, guarantors);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE s.submission_id = ? LIMIT 1`,
        [id]
      );
      const savedGuarantors = await loadGuarantors(connection, id);
      sendSuccess(
        response,
        mapSubmissionRow(headerRows[0], savedGuarantors),
        'Surety form submission updated'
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid submission id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuretyFormSubmission SET status = 'Cancelled' WHERE submission_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Surety form submission not found.');
    sendSuccess(response, { submissionId: id, status: 'Cancelled' });
  })
);

export default router;