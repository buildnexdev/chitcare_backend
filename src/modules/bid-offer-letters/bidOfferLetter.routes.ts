/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the bid offer letter routes for the bid offer letters.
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
 * This function is used to define the numOrZero type.
*/
const numOrZero = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/*
 * This function is used to define the mapBidOffer type.
*/
const mapBidOffer = (row: RowDataPacket) => ({
  bidOfferId: Number(row.bid_offer_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  subscriberName: row.subscriber_name ?? '',
  receivedDate: row.received_date ? String(row.received_date).slice(0, 10) : null,
  bidOfferAmount: Number(row.bid_offer_amount ?? 0),
  auctionsFrom: Number(row.auctions_from ?? 0),
  auctionsTo: Number(row.auctions_to ?? 0),
  participantPresence: (row.participant_presence as 'Prized Bidder' | 'Proxy') || 'Prized Bidder',
  participantName: row.participant_name ?? null,
  remarks: row.remarks ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const BID_OFFER_SELECT = `
  SELECT b.*,
         br.branchName AS branch_name,
         g.group_code,
         g.group_name
  FROM tblBidOfferLetter b
  LEFT JOIN tblBranch br ON br.branchID = b.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = b.group_id
`;

/*
 * This function is used to define the buildMemberPreview type.
*/
async function buildMemberPreview(branchId: number, groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number,
       ${memberNameExpr('m')} AS subscriber_name,
       g.branch_id, g.group_code, g.group_name
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     WHERE g.group_id = ? AND gm.ticket_number = ? AND g.branch_id = ?
     LIMIT 1`,
    [groupId, ticketNumber, branchId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    branchId: Number(row.branch_id),
    ticketNumber: row.ticket_number ?? ticketNumber,
    subscriberName: row.subscriber_name ?? '',
    groupCode: row.group_code ?? null,
    groupName: row.group_name ?? null,
  };
}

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
    const preview = await buildMemberPreview(branchId, groupId, ticketNumber);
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
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = ["b.status = 'Active'"];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('b.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('b.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('b.received_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('b.received_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblBidOfferLetter b ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `${BID_OFFER_SELECT}
       ${where}
       ORDER BY b.received_date DESC, b.bid_offer_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map(mapBidOffer);
    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No bid offer letters found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const bidOfferId = Number(request.params.id);
    if (!Number.isInteger(bidOfferId) || bidOfferId < 1) {
      throw AppError.invalid('Invalid bid offer id.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `${BID_OFFER_SELECT} WHERE b.bid_offer_id = ? LIMIT 1`,
      [bidOfferId]
    );
    if (!rows[0]) throw AppError.notFound('Bid offer letter not found.');
    sendSuccess(response, mapBidOffer(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const receivedDate = emptyToNull(body.receivedDate);
    const bidOfferAmount = numOrZero(body.bidOfferAmount);
    const auctionsFrom = intOrNull(body.auctionsFrom) ?? 1;
    const auctionsTo = intOrNull(body.auctionsTo) ?? 1;
    const participantPresence =
      emptyToNull(body.participantPresence) === 'Proxy' ? 'Proxy' : 'Prized Bidder';
    const participantName = emptyToNull(body.participantName);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!receivedDate) throw AppError.validation('Received date is required.');
    if (bidOfferAmount <= 0) throw AppError.validation('Bid offer amount is required.');
    if (participantPresence === 'Proxy' && !participantName) {
      throw AppError.validation('Participant name is required when presence is Proxy.');
    }

    const preview = await buildMemberPreview(branchId, groupId, ticketNumber);
    if (!preview) throw AppError.validation('Subscriber not found for this group/ticket.');

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblBidOfferLetter (
         branch_id, group_id, group_member_id, ticket_number, subscriber_name,
         received_date, bid_offer_amount, auctions_from, auctions_to,
         participant_presence, participant_name, remarks, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        groupId,
        preview.groupMemberId,
        ticketNumber,
        emptyToNull(body.subscriberName) || preview.subscriberName,
        receivedDate,
        bidOfferAmount,
        auctionsFrom,
        auctionsTo,
        participantPresence,
        participantPresence === 'Proxy' ? participantName : null,
        emptyToNull(body.remarks),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('bidOffer', Number(result.insertId));
    sendSuccess(
      response,
      { bidOfferId: result.insertId },
      'bid offer information inserted successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const bidOfferId = Number(request.params.id);
    if (!Number.isInteger(bidOfferId) || bidOfferId < 1) {
      throw AppError.invalid('Invalid bid offer id.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblBidOfferLetter WHERE bid_offer_id = ? LIMIT 1`,
      [bidOfferId]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Bid offer letter not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled bid offer letters cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    const ticketNumber = emptyToNull(body.ticketNumber) ?? existing.ticket_number;
    const receivedDate =
      emptyToNull(body.receivedDate) || String(existing.received_date).slice(0, 10);
    const bidOfferAmount =
      body.bidOfferAmount !== undefined ? numOrZero(body.bidOfferAmount) : Number(existing.bid_offer_amount);
    const auctionsFrom =
      body.auctionsFrom !== undefined ? intOrNull(body.auctionsFrom) ?? 1 : Number(existing.auctions_from);
    const auctionsTo =
      body.auctionsTo !== undefined ? intOrNull(body.auctionsTo) ?? 1 : Number(existing.auctions_to);
    const participantPresence =
      emptyToNull(body.participantPresence) === 'Proxy' ? 'Proxy' : 'Prized Bidder';
    const participantName = emptyToNull(body.participantName);

    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (bidOfferAmount <= 0) throw AppError.validation('Bid offer amount is required.');
    if (participantPresence === 'Proxy' && !participantName) {
      throw AppError.validation('Participant name is required when presence is Proxy.');
    }

    const preview = await buildMemberPreview(branchId, groupId, String(ticketNumber));
    if (!preview) throw AppError.validation('Subscriber not found for this group/ticket.');

    await pool.query(
      `UPDATE tblBidOfferLetter SET
         branch_id = ?, group_id = ?, group_member_id = ?, ticket_number = ?,
         subscriber_name = ?, received_date = ?, bid_offer_amount = ?,
         auctions_from = ?, auctions_to = ?, participant_presence = ?,
         participant_name = ?, remarks = ?
       WHERE bid_offer_id = ?`,
      [
        branchId,
        groupId,
        preview.groupMemberId,
        ticketNumber,
        emptyToNull(body.subscriberName) || preview.subscriberName,
        receivedDate,
        bidOfferAmount,
        auctionsFrom,
        auctionsTo,
        participantPresence,
        participantPresence === 'Proxy' ? participantName : null,
        emptyToNull(body.remarks),
        bidOfferId,
      ]
    );

    sendSuccess(response, { bidOfferId }, 'bid offer information updated successfully.');
  })
);

router.patch(
  '/:id/cancel',
  asyncHandler(async (request, response) => {
    const bidOfferId = Number(request.params.id);
    if (!Number.isInteger(bidOfferId) || bidOfferId < 1) {
      throw AppError.invalid('Invalid bid offer id.');
    }
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblBidOfferLetter SET status = 'Cancelled' WHERE bid_offer_id = ? AND status = 'Active'`,
      [bidOfferId]
    );
    if (!result.affectedRows) {
      throw AppError.notFound('Bid offer letter not found or already cancelled.');
    }
    sendSuccess(response, { bidOfferId, status: 'Cancelled' }, 'Bid offer letter cancelled.');
  })
);

export default router;