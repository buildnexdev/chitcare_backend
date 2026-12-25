/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the chit pledge routes for the chit pledges.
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
 * This function is used to define the decimalOrNull type.
*/
const decimalOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/*
 * This function is used to define the PledgeLineInput type.
*/
type PledgeLineInput = {
  pledgeDate: string | null;
  holderName: string;
  holderGroupId: number | null;
  holderTicket: string | null;
  detail: string | null;
  pledgeValue: number | null;
  pledgeType: string;
  sortOrder: number;
};

/*
 * This function is used to define the normalizeLines type.
*/
const normalizeLines = (value: unknown): PledgeLineInput[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item, index) => {
      const row = item as Record<string, unknown>;
      const holderName = emptyToNull(row.holderName);
      if (!holderName) return null;
      return {
        pledgeDate: emptyToNull(row.pledgeDate),
        holderName,
        holderGroupId: intOrNull(row.holderGroupId),
        holderTicket: emptyToNull(row.holderTicket),
        detail: emptyToNull(row.detail),
        pledgeValue: decimalOrNull(row.pledgeValue),
        pledgeType: emptyToNull(row.pledgeType) || 'Chit',
        sortOrder: intOrNull(row.sortOrder) ?? index + 1,
      };
    })
    .filter((row): row is PledgeLineInput => row !== null);
};

/*
 * This function is used to define the mapLineRow type.
*/
const mapLineRow = (row: RowDataPacket) => ({
  id: Number(row.id),
  pledgeId: Number(row.pledge_id),
  pledgeDate: row.pledge_date ? String(row.pledge_date).slice(0, 10) : null,
  holderName: row.holder_name ?? '',
  holderGroupId: row.holder_group_id != null ? Number(row.holder_group_id) : null,
  holderGroupCode: row.holder_group_code ?? null,
  holderGroupName: row.holder_group_name ?? null,
  holderTicket: row.holder_ticket ?? null,
  detail: row.detail ?? null,
  pledgeValue: row.pledge_value != null ? Number(row.pledge_value) : null,
  pledgeType: row.pledge_type ?? 'Chit',
  sortOrder: Number(row.sort_order ?? 0),
});

/*
 * This function is used to define the loadLines type.
*/
const loadLines = async (connection: PoolConnection | typeof pool, pledgeId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT l.*, g.group_code AS holder_group_code, g.group_name AS holder_group_name
     FROM tblChitPledgeLine l
     LEFT JOIN tblChitGroup g ON g.group_id = l.holder_group_id
     WHERE l.pledge_id = ?
     ORDER BY l.sort_order ASC, l.id ASC`,
    [pledgeId]
  );
  return rows.map(mapLineRow);
};

/*
 * This function is used to define the mapPledgeRow type.
*/
const mapPledgeRow = (row: RowDataPacket, lines: ReturnType<typeof mapLineRow>[]) => ({
  pledgeId: Number(row.pledge_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: row.group_id != null ? Number(row.group_id) : null,
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  ticketNumber: row.ticket_number ?? null,
  subscriberName: row.subscriber_name ?? '',
  pledgeDate: row.pledge_date ? String(row.pledge_date).slice(0, 10) : null,
  pledgeType: row.pledge_type ?? 'Chit',
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  lineCount: lines.length,
  lines,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const HEADER_SELECT = `
  SELECT p.*, b.branchName AS branch_name, g.group_code, g.group_name
  FROM tblChitPledge p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
`;

/*
 * This function is used to define the buildSubscriberPreview type.
*/
async function buildSubscriberPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.ticket_number, ${memberNameExpr('m')} AS subscriber_name,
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

  return {
    ticketNumber: member.ticket_number ?? ticketNumber,
    subscriberName: auctionRows[0]?.prized_subscriber_name ?? member.subscriber_name ?? '',
    groupCode: member.group_code ?? null,
    groupName: member.group_name ?? null,
  };
}

/*
 * This function is used to define the buildHolderPreview type.
*/
async function buildHolderPreview(groupId: number | null, groupCode: string | null, ticketNumber: string) {
  let resolvedGroupId = groupId;
  if (!resolvedGroupId && groupCode) {
    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id FROM tblChitGroup
       WHERE group_code = ? OR group_name = ?
       LIMIT 1`,
      [groupCode, groupCode]
    );
    resolvedGroupId = groupRows[0] ? Number(groupRows[0].group_id) : null;
  }
  if (!resolvedGroupId || !ticketNumber) return null;

  const [memberRows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.ticket_number, ${memberNameExpr('m')} AS holder_name,
            g.group_id, g.group_code, g.group_name
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     WHERE gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [resolvedGroupId, ticketNumber]
  );
  const member = memberRows[0];
  if (!member) return null;

  return {
    holderGroupId: Number(member.group_id),
    holderGroupCode: member.group_code ?? null,
    holderGroupName: member.group_name ?? null,
    holderTicket: member.ticket_number ?? ticketNumber,
    holderName: member.holder_name ?? '',
  };
}

/*
 * This function is used to define the replaceLines type.
*/
const replaceLines = async (
  connection: PoolConnection,
  pledgeId: number,
  lines: PledgeLineInput[]
) => {
  await connection.query(`DELETE FROM tblChitPledgeLine WHERE pledge_id = ?`, [pledgeId]);
  for (const line of lines) {
    await connection.query(
      `INSERT INTO tblChitPledgeLine
         (pledge_id, pledge_date, holder_name, holder_group_id, holder_ticket, detail, pledge_value, pledge_type, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        pledgeId,
        line.pledgeDate,
        line.holderName,
        line.holderGroupId,
        line.holderTicket,
        line.detail,
        line.pledgeValue,
        line.pledgeType,
        line.sortOrder,
      ]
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
    const preview = await buildSubscriberPreview(branchId, groupId, ticketNumber);
    if (!preview) throw AppError.notFound('Subscriber not found for group/ticket.');
    sendSuccess(response, preview);
  })
);

router.get(
  '/preview-holder',
  asyncHandler(async (request, response) => {
    const groupId = intOrNull(request.query.groupId);
    const groupCode = emptyToNull(request.query.groupCode);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!ticketNumber) throw AppError.validation('ticketNumber is required.');
    if (!groupId && !groupCode) {
      throw AppError.validation('groupId or groupCode is required.');
    }
    const preview = await buildHolderPreview(groupId, groupCode, ticketNumber);
    if (!preview) throw AppError.notFound('Holder not found for chit reference.');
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
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblChitPledge p ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} ${where}
       ORDER BY p.pledge_date DESC, p.pledge_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = [];
    for (const row of rows) {
      const lines = await loadLines(pool, Number(row.pledge_id));
      data.push(mapPledgeRow(row, lines));
    }
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No chit pledges found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid pledge id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${HEADER_SELECT} WHERE p.pledge_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Chit pledge not found.');
    const lines = await loadLines(pool, id);
    sendSuccess(response, mapPledgeRow(rows[0], lines));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const pledgeDate = emptyToNull(body.pledgeDate);
    const lines = normalizeLines(body.lines);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!pledgeDate) throw AppError.validation('Pledge date is required.');
    if (!lines.length) throw AppError.validation('Add at least one pledge line.');

    const preview = await buildSubscriberPreview(branchId, groupId, ticketNumber);
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const pledgeType = emptyToNull(body.pledgeType) || 'Chit';
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblChitPledge (
           branch_id, group_id, ticket_number, subscriber_name,
           pledge_date, pledge_type, status, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, 'Active', ?)`,
        [
          branchId,
          groupId,
          ticketNumber,
          emptyToNull(body.subscriberName) || preview?.subscriberName || null,
          pledgeDate,
          pledgeType,
          intOrNull(body.createdBy),
        ]
      );
      const pledgeId = Number(result.insertId);
      await stampUniqueCode('chitPledge', pledgeId, connection);
      await replaceLines(connection, pledgeId, lines);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE p.pledge_id = ? LIMIT 1`,
        [pledgeId]
      );
      const savedLines = await loadLines(connection, pledgeId);
      sendSuccess(
        response,
        mapPledgeRow(headerRows[0], savedLines),
        'Chit Pledge added successfully.'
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid pledge id.');
    const body = (request.body ?? {}) as Record<string, unknown>;
    const pledgeDate = emptyToNull(body.pledgeDate);
    const lines = normalizeLines(body.lines);
    if (!pledgeDate) throw AppError.validation('Pledge date is required.');
    if (!lines.length) throw AppError.validation('Add at least one pledge line.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT * FROM tblChitPledge WHERE pledge_id = ? LIMIT 1`,
        [id]
      );
      const existing = existingRows[0];
      if (!existing) throw AppError.notFound('Chit pledge not found.');
      if (existing.status === 'Cancelled') {
        throw AppError.validation('Cancelled pledge cannot be edited.');
      }

      await connection.query(
        `UPDATE tblChitPledge SET
           subscriber_name = COALESCE(?, subscriber_name),
           pledge_date = ?,
           pledge_type = COALESCE(?, pledge_type)
         WHERE pledge_id = ?`,
        [
          emptyToNull(body.subscriberName),
          pledgeDate,
          emptyToNull(body.pledgeType),
          id,
        ]
      );
      await replaceLines(connection, id, lines);
      await connection.commit();

      const [headerRows] = await connection.query<RowDataPacket[]>(
        `${HEADER_SELECT} WHERE p.pledge_id = ? LIMIT 1`,
        [id]
      );
      const savedLines = await loadLines(connection, id);
      sendSuccess(response, mapPledgeRow(headerRows[0], savedLines), 'Chit pledge updated');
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
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid pledge id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblChitPledge SET status = 'Cancelled' WHERE pledge_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Chit pledge not found.');
    sendSuccess(response, { pledgeId: id, status: 'Cancelled' });
  })
);

export default router;