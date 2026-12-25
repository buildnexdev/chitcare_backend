/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the auction entry routes for the auction entries.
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
 * This function is used to define the memberAddressSubquery type.
*/
const memberAddressSubquery = (memberIdExpr: string) => `(
  SELECT CONCAT_WS(', ',
    NULLIF(TRIM(ma.address_line1), ''),
    NULLIF(TRIM(ma.address_line2), ''),
    NULLIF(TRIM(ma.city), ''),
    NULLIF(TRIM(ma.district), ''),
    NULLIF(TRIM(ma.state), ''),
    NULLIF(TRIM(ma.pincode), '')
  )
  FROM tblMemberAddress ma
  WHERE ma.member_id = ${memberIdExpr}
  ORDER BY CASE
    WHEN LOWER(ma.address_type) = 'current' THEN 1
    WHEN LOWER(ma.address_type) = 'residential' THEN 2
    ELSE 3
  END, ma.address_id ASC
  LIMIT 1
)`;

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
 * This function is used to define the calcAuctionFields type.
*/
export const calcAuctionFields = (input: {
  chitValue: number;
  bidAmount: number;
  subscription: number;
  commissionPercentage: number;
  foremanCommission: number;
  memberCount: number;
  installments: number;
}) => {
  const bidLoss = input.bidAmount;
  const bidPayable = input.chitValue - input.bidAmount;
  let companyCommission = 0;
  if (input.commissionPercentage > 0 && input.chitValue > 0) {
    companyCommission = (input.chitValue * input.commissionPercentage) / 100;
  } else if (input.foremanCommission > 0) {
    companyCommission = input.foremanCommission;
  }
  const dividendPayable = bidLoss - companyCommission;
  const divisor =
    input.memberCount > 1 ? input.memberCount - 1 : input.installments > 0 ? input.installments : 1;
  const dividend = divisor > 0 ? dividendPayable / divisor : 0;
  const netPayable = input.subscription - dividend;
  return {
    bidLoss,
    bidPayable,
    companyCommission,
    dividendPayable,
    dividend,
    netPayable,
  };
};

/*
 * This function is used to define the mapAuctionEntry type.
*/
const mapAuctionEntry = (row: RowDataPacket) => ({
  auctionEntryId: Number(row.auction_entry_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  bidderName: row.bidder_name ?? '',
  auctionNo: Number(row.auction_no ?? 0),
  installmentNo: row.installment_no != null ? Number(row.installment_no) : null,
  auctionDate: row.auction_date ? String(row.auction_date).slice(0, 10) : null,
  chitValue: Number(row.chit_value ?? 0),
  dueDate: row.due_date ? String(row.due_date).slice(0, 10) : null,
  bidLoss: Number(row.bid_loss ?? 0),
  nextAuctionDate: row.next_auction_date ? String(row.next_auction_date).slice(0, 10) : null,
  bidPayable: Number(row.bid_payable ?? 0),
  bidAmount: Number(row.bid_amount ?? 0),
  companyCommission: Number(row.company_commission ?? 0),
  listOrder: row.list_order != null ? Number(row.list_order) : null,
  dividendPayable: Number(row.dividend_payable ?? 0),
  participantType: row.participant_type ?? null,
  subscriptionAmount: Number(row.subscription_amount ?? 0),
  minutesFilingDate: row.minutes_filing_date
    ? String(row.minutes_filing_date).slice(0, 10)
    : null,
  dividend: Number(row.dividend ?? 0),
  netPayable: Number(row.net_payable ?? 0),
  prizedSubscriberName: row.prized_subscriber_name ?? null,
  prizedSubscriberAddress: row.prized_subscriber_address ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const AUCTION_SELECT = `
  SELECT a.*,
         b.branchName AS branch_name,
         g.group_code,
         g.group_name
  FROM tblAuctionEntry a
  LEFT JOIN tblBranch b ON b.branchID = a.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = a.group_id
`;

/*
 * This function is used to define the loadGroupFinancials type.
*/
async function loadGroupFinancials(groupId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       g.group_id, g.branch_id, g.group_code, g.group_name, g.number_of_members,
       f.total_chit_value, f.monthly_subscription_amount, f.chit_duration_months,
       f.commission_percentage, f.foreman_commission
     FROM tblChitGroup g
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE g.group_id = ?
     LIMIT 1`,
    [groupId]
  );
  return rows[0] ?? null;
}

/*
 * This function is used to define the nextAuctionNo type.
*/
async function nextAuctionNo(groupId: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(auction_no), 0) + 1 AS next_no
     FROM tblAuctionEntry
     WHERE group_id = ? AND status = 'Active'`,
    [groupId]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the buildPreview type.
*/
async function buildPreview(branchId: number, groupId: number, ticketNumber: string | null) {
  const groupRow = await loadGroupFinancials(groupId);
  if (!groupRow || Number(groupRow.branch_id) !== branchId) return null;

  const chitValue = Number(groupRow.total_chit_value ?? 0);
  const subscription = Number(groupRow.monthly_subscription_amount ?? 0);
  const installments = Number(groupRow.chit_duration_months ?? 0);
  const memberCount = Number(groupRow.number_of_members ?? 0);
  const commissionPercentage = Number(groupRow.commission_percentage ?? 0);
  const foremanCommission = Number(groupRow.foreman_commission ?? 0);
  const suggestedAuctionNo = await nextAuctionNo(groupId);

  let memberPart: {
    groupMemberId?: number;
    ticketNumber?: string;
    bidderName?: string;
    prizedSubscriberName?: string;
    prizedSubscriberAddress?: string | null;
  } = {};
  if (ticketNumber) {
    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id, gm.ticket_number, gm.member_id,
         ${memberNameExpr('m')} AS subscriber_name,
         ${memberAddressSubquery('m.member_id')} AS member_address
       FROM tblChitGroupMember gm
       INNER JOIN tblMember m ON m.member_id = gm.member_id
       WHERE gm.group_id = ? AND gm.ticket_number = ?
       LIMIT 1`,
      [groupId, ticketNumber]
    );
    const m = memberRows[0];
    if (m) {
      memberPart = {
        groupMemberId: Number(m.group_member_id),
        ticketNumber: m.ticket_number ?? ticketNumber,
        bidderName: m.subscriber_name ?? '',
        prizedSubscriberName: m.subscriber_name ?? '',
        prizedSubscriberAddress: m.member_address ?? null,
      };
    }
  }

  const bidAmount = 0;
  const derived = calcAuctionFields({
    chitValue,
    bidAmount,
    subscription,
    commissionPercentage,
    foremanCommission,
    memberCount,
    installments,
  });

  return {
    branchId: Number(groupRow.branch_id),
    groupId: Number(groupRow.group_id),
    groupCode: groupRow.group_code ?? null,
    groupName: groupRow.group_name ?? null,
    chitValue,
    subscriptionAmount: subscription,
    installmentNo: suggestedAuctionNo,
    auctionNo: suggestedAuctionNo,
    memberCount,
    installments,
    commissionPercentage,
    foremanCommission,
    bidLoss: derived.bidLoss,
    bidPayable: derived.bidPayable,
    companyCommission: derived.companyCommission,
    dividendPayable: derived.dividendPayable,
    dividend: derived.dividend,
    netPayable: derived.netPayable,
    ...memberPart,
  };
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!branchId || !groupId) {
      throw AppError.validation('branchId and groupId are required.');
    }
    const preview = await buildPreview(branchId, groupId, ticketNumber);
    if (!preview) throw AppError.notFound('Group not found for branch.');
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

    const filters: string[] = ["a.status = 'Active'"];
    const params: Array<string | number> = [];

    if (branchId) {
      filters.push('a.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('a.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('a.auction_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('a.auction_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAuctionEntry a ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `${AUCTION_SELECT}
       ${where}
       ORDER BY a.auction_date DESC, a.auction_entry_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = rows.map(mapAuctionEntry);
    if (data.length === 0) {
      sendNoData(response, { data, page, pageSize, total }, 'No auction entries found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const auctionEntryId = Number(request.params.id);
    if (!Number.isInteger(auctionEntryId) || auctionEntryId < 1) {
      throw AppError.invalid('Invalid auction entry id.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `${AUCTION_SELECT} WHERE a.auction_entry_id = ? LIMIT 1`,
      [auctionEntryId]
    );
    if (!rows[0]) throw AppError.notFound('Auction entry not found.');
    sendSuccess(response, mapAuctionEntry(rows[0]));
  })
);

/*
 * This function is used to define the resolveDerivedForSave type.
*/
async function resolveDerivedForSave(body: Record<string, unknown>, groupId: number) {
  const groupRow = await loadGroupFinancials(groupId);
  const chitValue =
    body.chitValue !== undefined
      ? numOrZero(body.chitValue)
      : Number(groupRow?.total_chit_value ?? 0);
  const subscription =
    body.subscriptionAmount !== undefined
      ? numOrZero(body.subscriptionAmount)
      : Number(groupRow?.monthly_subscription_amount ?? 0);
  const bidAmount = numOrZero(body.bidAmount);
  return calcAuctionFields({
    chitValue,
    bidAmount,
    subscription,
    commissionPercentage: Number(groupRow?.commission_percentage ?? 0),
    foremanCommission: Number(groupRow?.foreman_commission ?? 0),
    memberCount: Number(groupRow?.number_of_members ?? 0),
    installments: Number(groupRow?.chit_duration_months ?? 0),
  });
}

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const auctionDate = emptyToNull(body.auctionDate);
    const dueDate = emptyToNull(body.dueDate);
    const auctionNo = intOrNull(body.auctionNo);
    const bidAmount = numOrZero(body.bidAmount);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!auctionDate) throw AppError.validation('Auction date is required.');
    if (!dueDate) throw AppError.validation('Due date is required.');
    if (!auctionNo || auctionNo < 1) throw AppError.validation('Auction number is required.');
    if (bidAmount < 0) throw AppError.validation('Bid amount is required.');

    const preview = await buildPreview(branchId, groupId, ticketNumber);
    if (!preview) throw AppError.validation('Group not found for branch.');
    if (!preview.groupMemberId) {
      throw AppError.validation('Bidder not found for this group/ticket.');
    }

    const derived = await resolveDerivedForSave(body, groupId);
    const chitValue =
      body.chitValue !== undefined ? numOrZero(body.chitValue) : Number(preview.chitValue);
    const subscription =
      body.subscriptionAmount !== undefined
        ? numOrZero(body.subscriptionAmount)
        : Number(preview.subscriptionAmount);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblAuctionEntry (
         branch_id, group_id, group_member_id, ticket_number, bidder_name,
         auction_no, installment_no, auction_date, chit_value, due_date,
         bid_loss, next_auction_date, bid_payable, bid_amount, company_commission,
         list_order, dividend_payable, participant_type, subscription_amount,
         minutes_filing_date, dividend, net_payable,
         prized_subscriber_name, prized_subscriber_address,
         status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        groupId,
        preview.groupMemberId,
        ticketNumber,
        emptyToNull(body.bidderName) ||
          preview.bidderName ||
          preview.prizedSubscriberName ||
          null,
        auctionNo,
        intOrNull(body.installmentNo) ?? auctionNo,
        auctionDate,
        chitValue,
        dueDate,
        body.bidLoss !== undefined ? numOrZero(body.bidLoss) : derived.bidLoss,
        emptyToNull(body.nextAuctionDate),
        body.bidPayable !== undefined ? numOrZero(body.bidPayable) : derived.bidPayable,
        bidAmount,
        body.companyCommission !== undefined
          ? numOrZero(body.companyCommission)
          : derived.companyCommission,
        intOrNull(body.listOrder),
        body.dividendPayable !== undefined
          ? numOrZero(body.dividendPayable)
          : derived.dividendPayable,
        emptyToNull(body.participantType),
        subscription,
        emptyToNull(body.minutesFilingDate),
        body.dividend !== undefined ? numOrZero(body.dividend) : derived.dividend,
        body.netPayable !== undefined ? numOrZero(body.netPayable) : derived.netPayable,
        emptyToNull(body.prizedSubscriberName) || preview.prizedSubscriberName || null,
        emptyToNull(body.prizedSubscriberAddress) || preview.prizedSubscriberAddress || null,
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('auctionEntry', Number(result.insertId));
    sendSuccess(response, { auctionEntryId: result.insertId }, 'auction entry inserted successfully.');
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const auctionEntryId = Number(request.params.id);
    if (!Number.isInteger(auctionEntryId) || auctionEntryId < 1) {
      throw AppError.invalid('Invalid auction entry id.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAuctionEntry WHERE auction_entry_id = ? LIMIT 1`,
      [auctionEntryId]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Auction entry not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled auction entries cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    const derived = await resolveDerivedForSave(body, groupId);

    const auctionDate =
      emptyToNull(body.auctionDate) || String(existing.auction_date).slice(0, 10);
    const dueDate = emptyToNull(body.dueDate) || String(existing.due_date).slice(0, 10);
    const bidAmount =
      body.bidAmount !== undefined ? numOrZero(body.bidAmount) : Number(existing.bid_amount);

    await pool.query(
      `UPDATE tblAuctionEntry SET
         branch_id = ?, group_id = ?, group_member_id = ?, ticket_number = ?, bidder_name = ?,
         auction_no = ?, installment_no = ?, auction_date = ?, chit_value = ?, due_date = ?,
         bid_loss = ?, next_auction_date = ?, bid_payable = ?, bid_amount = ?, company_commission = ?,
         list_order = ?, dividend_payable = ?, participant_type = ?, subscription_amount = ?,
         minutes_filing_date = ?, dividend = ?, net_payable = ?,
         prized_subscriber_name = ?, prized_subscriber_address = ?
       WHERE auction_entry_id = ?`,
      [
        intOrNull(body.branchId) ?? Number(existing.branch_id),
        groupId,
        intOrNull(body.groupMemberId) ?? existing.group_member_id,
        emptyToNull(body.ticketNumber) ?? existing.ticket_number,
        emptyToNull(body.bidderName) ?? existing.bidder_name,
        intOrNull(body.auctionNo) ?? Number(existing.auction_no),
        intOrNull(body.installmentNo) ?? existing.installment_no,
        auctionDate,
        body.chitValue !== undefined ? numOrZero(body.chitValue) : Number(existing.chit_value),
        dueDate,
        body.bidLoss !== undefined ? numOrZero(body.bidLoss) : derived.bidLoss,
        emptyToNull(body.nextAuctionDate),
        body.bidPayable !== undefined ? numOrZero(body.bidPayable) : derived.bidPayable,
        bidAmount,
        body.companyCommission !== undefined
          ? numOrZero(body.companyCommission)
          : derived.companyCommission,
        intOrNull(body.listOrder) ?? existing.list_order,
        body.dividendPayable !== undefined
          ? numOrZero(body.dividendPayable)
          : derived.dividendPayable,
        emptyToNull(body.participantType) ?? existing.participant_type,
        body.subscriptionAmount !== undefined
          ? numOrZero(body.subscriptionAmount)
          : Number(existing.subscription_amount),
        emptyToNull(body.minutesFilingDate),
        body.dividend !== undefined ? numOrZero(body.dividend) : derived.dividend,
        body.netPayable !== undefined ? numOrZero(body.netPayable) : derived.netPayable,
        emptyToNull(body.prizedSubscriberName) ?? existing.prized_subscriber_name,
        emptyToNull(body.prizedSubscriberAddress) ?? existing.prized_subscriber_address,
        auctionEntryId,
      ]
    );

    sendSuccess(response, { auctionEntryId }, 'auction entry updated successfully.');
  })
);

router.patch(
  '/:id/cancel',
  asyncHandler(async (request, response) => {
    const auctionEntryId = Number(request.params.id);
    if (!Number.isInteger(auctionEntryId) || auctionEntryId < 1) {
      throw AppError.invalid('Invalid auction entry id.');
    }
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAuctionEntry SET status = 'Cancelled' WHERE auction_entry_id = ? AND status = 'Active'`,
      [auctionEntryId]
    );
    if (!result.affectedRows) {
      throw AppError.notFound('Auction entry not found or already cancelled.');
    }
    sendSuccess(response, { auctionEntryId, status: 'Cancelled' }, 'Auction entry cancelled.');
  })
);

export default router;