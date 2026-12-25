/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the group subscriber routes for the group subscribers.
 */
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();

const MEMBER_STATUSES = ['Pending', 'Active', 'Withdrawn'] as const;
const APPROVAL_STATUSES = ['Pending', 'Approved', 'Rejected'] as const;
const KYC_STATUSES = ['Pending', 'Verified'] as const;

/*
 * This function is used to define the MemberStatus type.
*/
type MemberStatus = (typeof MEMBER_STATUSES)[number];

/*
 * This function is used to define the ApprovalStatus type.
*/
type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/*
 * This function is used to define the KycStatus type.
*/
type KycStatus = (typeof KYC_STATUSES)[number];

const uploadsRoot = path.join(process.cwd(), 'uploads', 'group-subscribers');
fs.mkdirSync(uploadsRoot, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsRoot),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const name = file.originalname.toLowerCase();
    const ok =
      file.mimetype === 'application/pdf' ||
      file.mimetype.startsWith('image/') ||
      name.endsWith('.pdf') ||
      name.endsWith('.png') ||
      name.endsWith('.jpg') ||
      name.endsWith('.jpeg') ||
      name.endsWith('.webp');
    if (!ok) {
      cb(AppError.validation('Enrollment document must be a PDF or image file.'));
      return;
    }
    cb(null, true);
  },
});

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
 * This function is used to define the numOrNull type.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/*
 * This function is used to define the dateOrNull type.
*/
const dateOrNull = (value: unknown) => {
  const text = emptyToNull(value);
  if (!text) return null;
  return String(text).slice(0, 10);
};

/*
 * This function is used to define the parseMemberStatus type.
*/
const parseMemberStatus = (value: unknown, fallback: MemberStatus = 'Pending'): MemberStatus => {
  const text = String(value ?? '').trim();
  if ((MEMBER_STATUSES as readonly string[]).includes(text)) return text as MemberStatus;
  return fallback;
};

/*
 * This function is used to define the parseApprovalStatus type.
*/
const parseApprovalStatus = (
  value: unknown,
  fallback: ApprovalStatus = 'Pending'
): ApprovalStatus => {
  const text = String(value ?? '').trim();
  if ((APPROVAL_STATUSES as readonly string[]).includes(text)) return text as ApprovalStatus;
  return fallback;
};

/*
 * This function is used to define the parseKycStatus type.
*/
const parseKycStatus = (value: unknown, fallback: KycStatus = 'Pending'): KycStatus => {
  const text = String(value ?? '').trim();
  if ((KYC_STATUSES as readonly string[]).includes(text)) return text as KycStatus;
  return fallback;
};

/*
 * This function is used to define the userDisplayName type.
*/
const userDisplayName = (prefix: string, row: RowDataPacket) => {
  const first = row[`${prefix}_first`];
  const last = row[`${prefix}_last`];
  const full = row[`${prefix}_full`];
  const userName = row[`${prefix}_username`];
  const combined = `${first ?? ''} ${last ?? ''}`.trim();
  return combined || full || userName || null;
};

/*
 * This function is used to define the mapSubscriber type.
*/
const mapSubscriber = (row: RowDataPacket) => ({
  groupMemberId: Number(row.group_member_id),
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupStatus: row.group_status ?? null,
  branchId: row.branch_id ? Number(row.branch_id) : null,
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  memberId: Number(row.member_id),
  memberCode: row.member_code ?? null,
  memberName: row.member_name ?? null,
  ticketNumber: row.ticket_number ?? null,
  enrollmentCode: row.enrollment_code ?? null,
  enrollmentDate: row.enrollment_date ?? null,
  subscriptionAmount:
    row.subscription_amount === null || row.subscription_amount === undefined
      ? null
      : Number(row.subscription_amount),
  firstInstallmentDueDate: row.first_installment_due_date ?? null,
  enrollmentFee:
    row.enrollment_fee === null || row.enrollment_fee === undefined
      ? null
      : Number(row.enrollment_fee),
  agentId: row.agent_id ? Number(row.agent_id) : null,
  agentCode: row.agent_code ?? null,
  agentName: row.agent_name ?? null,
  areaId: row.area_id ? Number(row.area_id) : null,
  areaName: row.area_name ?? null,
  mobileNumber: row.mobile_number ?? row.member_mobile ?? null,
  addressText: row.address_text ?? null,
  guarantorId: row.guarantor_id ? Number(row.guarantor_id) : null,
  guarantorCode: row.guarantor_code ?? null,
  guarantorName: row.guarantor_name ?? null,
  guarantorRelationship: row.guarantor_relationship ?? null,
  guarantorContact: row.guarantor_contact ?? null,
  guarantorVerificationStatus: row.guarantor_verification_status ?? null,
  kycStatus: (row.kyc_status as KycStatus) ?? 'Pending',
  approvalStatus: (row.approval_status as ApprovalStatus) ?? 'Pending',
  memberStatus: (row.member_status as MemberStatus) ?? 'Pending',
  remarks: row.remarks ?? null,
  documentFileName: row.document_file_name ?? null,
  documentFilePath: row.document_file_path ?? null,
  approvedBy: row.approved_by ? Number(row.approved_by) : null,
  approvedByName: userDisplayName('approved', row),
  approvedAt: row.approved_at ?? null,
  withdrawnAt: row.withdrawn_at ?? null,
  withdrawnRemarks: row.withdrawn_remarks ?? null,
  chitValue:
    row.chit_value === null || row.chit_value === undefined ? null : Number(row.chit_value),
  monthlySubscription:
    row.monthly_subscription === null || row.monthly_subscription === undefined
      ? null
      : Number(row.monthly_subscription),
  paidInstallments: 0,
  dueAmount: null as number | null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
  createdByName: userDisplayName('created', row),
  updatedBy: row.updated_by ? Number(row.updated_by) : null,
  updatedByName: userDisplayName('updated', row),
});

/*
 * This function is used to define the writeHistory type.
*/
const writeHistory = async (
  connection: PoolConnection,
  groupMemberId: number,
  changeType: string,
  fromStatus: string | null,
  toStatus: string | null,
  snapshot: Record<string, unknown> | null,
  userId: number | null,
  remarks?: string | null
) => {
  await connection.query(
    `INSERT INTO tblChitGroupMemberHistory (
       group_member_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      groupMemberId,
      changeType,
      fromStatus,
      toStatus,
      snapshot ? JSON.stringify(snapshot) : null,
      remarks ?? null,
      userId,
    ]
  );
};

const detailSelect = `
  SELECT
    gm.*,
    g.group_code,
    g.group_name,
    g.group_status,
    g.branch_id,
    g.number_of_members,
    b.branchName AS branch_name,
    b.branchCode AS branch_code,
    m.member_code,
    m.member_name,
    m.mobile_number AS member_mobile,
    ag.agent_code,
    ag.agent_name,
    ar.area_name,
    gr.guarantor_code,
    gr.guarantor_name,
    gf.total_chit_value AS chit_value,
    gf.monthly_subscription_amount AS monthly_subscription,
    au.firstName AS approved_first,
    au.lastName AS approved_last,
    au.FullName AS approved_full,
    au.UserName AS approved_username,
    cu.firstName AS created_first,
    cu.lastName AS created_last,
    cu.FullName AS created_full,
    cu.UserName AS created_username,
    uu.firstName AS updated_first,
    uu.lastName AS updated_last,
    uu.FullName AS updated_full,
    uu.UserName AS updated_username
  FROM tblChitGroupMember gm
  LEFT JOIN tblChitGroup g ON g.group_id = gm.group_id
  LEFT JOIN tblBranch b ON b.branchID = g.branch_id
  LEFT JOIN tblMember m ON m.member_id = gm.member_id
  LEFT JOIN tblAgent ag ON ag.agent_id = gm.agent_id
  LEFT JOIN tblArea ar ON ar.area_id = gm.area_id
  LEFT JOIN tblGuarantor gr ON gr.guarantor_id = gm.guarantor_id
  LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = gm.group_id
  LEFT JOIN tblUser au ON au.UserId = gm.approved_by
  LEFT JOIN tblUser cu ON cu.UserId = gm.created_by
  LEFT JOIN tblUser uu ON uu.UserId = gm.updated_by
`;

/*
 * This function is used to define the fetchDetailRow type.
*/
const fetchDetailRow = async (groupMemberId: number, connection?: PoolConnection) => {
  const db = connection ?? pool;
  const [rows] = await db.query<RowDataPacket[]>(
    `${detailSelect}
     WHERE gm.group_member_id = ?
     LIMIT 1`,
    [groupMemberId]
  );
  return rows[0] ?? null;
};

/*
 * This function is used to define the assertGroupExists type.
*/
const assertGroupExists = async (groupId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       g.group_id, g.group_code, g.group_name, g.branch_id, g.number_of_members, g.group_status,
       g.assigned_agent_id,
       b.branchName AS branch_name,
       gf.total_chit_value, gf.monthly_subscription_amount
     FROM tblChitGroup g
     LEFT JOIN tblBranch b ON b.branchID = g.branch_id
     LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
     WHERE g.group_id = ?
     LIMIT 1`,
    [groupId]
  );
  if (!rows[0]) {
    throw AppError.validation('Selected chit group was not found.');
  }
  return rows[0];
};

/*
 * This function is used to define the assertMemberExists type.
*/
const assertMemberExists = async (memberId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT member_id, member_code, member_name, mobile_number, status
     FROM tblMember
     WHERE member_id = ?
     LIMIT 1`,
    [memberId]
  );
  if (!rows[0]) {
    throw AppError.validation('Selected member was not found.');
  }
  return rows[0];
};

/*
 * This function is used to define the assertTicketAvailable type.
*/
const assertTicketAvailable = async (
  groupId: number,
  ticketNumber: string,
  excludeGroupMemberId?: number
) => {
  const params: Array<string | number> = [groupId, ticketNumber];
  let sql = `
    SELECT group_member_id
    FROM tblChitGroupMember
    WHERE group_id = ? AND ticket_number = ?`;
  if (excludeGroupMemberId) {
    sql += ' AND group_member_id <> ?';
    params.push(excludeGroupMemberId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT 1`, params);
  if (rows[0]) {
    throw AppError.exists('Ticket number is already assigned in this group.');
  }
};

/*
 * This function is used to define the assertMemberNotInGroup type.
*/
const assertMemberNotInGroup = async (
  groupId: number,
  memberId: number,
  excludeGroupMemberId?: number
) => {
  const params: Array<number> = [groupId, memberId];
  let sql = `
    SELECT group_member_id
    FROM tblChitGroupMember
    WHERE group_id = ? AND member_id = ?`;
  if (excludeGroupMemberId) {
    sql += ' AND group_member_id <> ?';
    params.push(excludeGroupMemberId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT 1`, params);
  if (rows[0]) {
    throw AppError.exists('Member is already enrolled in this group.');
  }
};

/*
 * This function is used to define the assertTicketWithinCapacity type.
*/
const assertTicketWithinCapacity = (ticketNumber: string, totalTickets: number) => {
  const ticketNum = Number(ticketNumber);
  if (!Number.isInteger(ticketNum) || ticketNum < 1 || ticketNum > totalTickets) {
    throw AppError.validation(
      `Ticket number must be between 1 and ${totalTickets} for this group.`
    );
  }
};

/*
 * This function is used to define the buildAvailableTicketNumbers type.
*/
const buildAvailableTicketNumbers = (totalTickets: number, taken: Set<string>) => {
  const available: string[] = [];
  for (let i = 1; i <= totalTickets; i += 1) {
    const key = String(i);
    if (!taken.has(key)) available.push(key);
  }
  return available;
};

router.use(requireAuthentication);

router.get(
  '/lookups/group-summary/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const group = await assertGroupExists(groupId);
    const totalTickets = Number(group.number_of_members ?? 0);

    const [enrolledRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS enrolled
       FROM tblChitGroupMember
       WHERE group_id = ? AND member_status IN ('Active', 'Pending')`,
      [groupId]
    );

    const [ticketRows] = await pool.query<RowDataPacket[]>(
      `SELECT ticket_number
       FROM tblChitGroupMember
       WHERE group_id = ? AND ticket_number IS NOT NULL AND TRIM(ticket_number) <> ''`,
      [groupId]
    );

    const taken = new Set(
      ticketRows.map((row) => String(row.ticket_number).trim()).filter(Boolean)
    );
    const enrolledTickets = Number(enrolledRows[0]?.enrolled ?? 0);
    const availableTickets = Math.max(0, totalTickets - enrolledTickets);
    const availableTicketNumbers = buildAvailableTicketNumbers(totalTickets, taken);

    let agents: Array<{ agentId: number; agentCode: string | null; agentName: string | null }> =
      [];
    try {
      const [agentRows] = await pool.query<RowDataPacket[]>(
        `SELECT DISTINCT a.agent_id, a.agent_code, a.agent_name
         FROM tblAgent a
         INNER JOIN tblAgentBranchAssignment ba
           ON ba.agent_id = a.agent_id AND ba.is_current = 1 AND ba.branch_id = ?
         WHERE a.agent_status = 'Active'
         ORDER BY a.agent_name ASC`,
        [Number(group.branch_id)]
      );
      agents = agentRows.map((row) => ({
        agentId: Number(row.agent_id),
        agentCode: row.agent_code ?? null,
        agentName: row.agent_name ?? null,
      }));
    } catch {
      agents = [];
    }

    sendSuccess(response, {
      groupId: Number(group.group_id),
      groupCode: group.group_code,
      groupName: group.group_name,
      branchId: Number(group.branch_id),
      branchName: group.branch_name ?? null,
      chitValue:
        group.total_chit_value === null || group.total_chit_value === undefined
          ? null
          : Number(group.total_chit_value),
      totalTickets,
      enrolledTickets,
      availableTickets,
      groupStatus: group.group_status,
      monthlySubscription:
        group.monthly_subscription_amount === null ||
        group.monthly_subscription_amount === undefined
          ? null
          : Number(group.monthly_subscription_amount),
      availableTicketNumbers,
      agents,
    });
  })
);

/*
 * This function is used to define the monthsElapsedSince type.
*/
const monthsElapsedSince = (start: Date, today: Date) =>
  (today.getFullYear() - start.getFullYear()) * 12 +
  (today.getMonth() - start.getMonth()) +
  (today.getDate() >= start.getDate() ? 1 : 0);

/*
 * This function is used to define the addMonths type.
*/
const addMonths = (start: Date, months: number) => {
  const next = new Date(start);
  next.setMonth(next.getMonth() + months);
  return next.toISOString().slice(0, 10);
};

router.get(
  '/lookups/account-statement/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id, g.group_code, g.group_name, g.branch_id, g.number_of_members,
         g.group_status, g.group_start_date,
         b.branchName AS branch_name,
         gf.total_chit_value, gf.monthly_subscription_amount, gf.chit_duration_months,
         gf.commission_percentage, gf.foreman_commission
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       WHERE g.group_id = ?
       LIMIT 1`,
      [groupId]
    );
    const group = groupRows[0];
    if (!group) throw AppError.notFound('Chit group not found.');

    const chitValue = Number(group.total_chit_value ?? 0);
    const monthlySubscription = Number(group.monthly_subscription_amount ?? 0);
    const totalTickets = Number(group.number_of_members ?? 0);
    const duration = Number(group.chit_duration_months ?? 0) || totalTickets;

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id, gm.ticket_number, gm.member_status, gm.enrollment_date,
         gm.subscription_amount,
         m.member_code, m.mobile_number,
         COALESCE(NULLIF(TRIM(m.member_name), ''), CONCAT('Member #', gm.member_id)) AS member_name
       FROM tblChitGroupMember gm
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       WHERE gm.group_id = ?
       ORDER BY CAST(gm.ticket_number AS UNSIGNED), gm.ticket_number, gm.group_member_id`,
      [groupId]
    );

    let auctionRows: RowDataPacket[] = [];
    try {
      [auctionRows] = await pool.query<RowDataPacket[]>(
        `SELECT auction_entry_id, group_member_id, ticket_number, bidder_name, auction_no,
                installment_no, auction_date, due_date, bid_amount, bid_payable,
                company_commission, dividend_payable, dividend, net_payable,
                prized_subscriber_name
         FROM tblAuctionEntry
         WHERE group_id = ? AND status = 'Active'
         ORDER BY auction_no ASC, auction_entry_id ASC`,
        [groupId]
      );
    } catch {
      auctionRows = [];
    }

    let receiptRows: RowDataPacket[] = [];
    try {
      [receiptRows] = await pool.query<RowDataPacket[]>(
        `SELECT receipt_id, receipt_number, receipt_date, group_member_id, ticket_number,
                subscriber_name, payment_mode, receipt_amount, subscription_amount,
                total_charges, discount, installment_from, installment_to
         FROM tblReceipt
         WHERE group_id = ? AND status = 'Active'
         ORDER BY receipt_date ASC, receipt_id ASC`,
        [groupId]
      );
    } catch {
      receiptRows = [];
    }

    const auctionByInstallment = new Map<number, RowDataPacket>();
    for (const row of auctionRows) {
      const no = Number(row.installment_no ?? row.auction_no ?? 0);
      if (no > 0 && !auctionByInstallment.has(no)) auctionByInstallment.set(no, row);
    }

    const startDate = group.group_start_date ? new Date(group.group_start_date) : null;
    const lastAuctionNo = auctionRows.reduce(
      (max, row) => Math.max(max, Number(row.installment_no ?? row.auction_no ?? 0)),
      0
    );
    const elapsed = startDate ? monthsElapsedSince(startDate, new Date()) : 0;
    const installmentsDue = Math.min(duration, Math.max(lastAuctionNo, elapsed, 0));

    const activeMembers = memberRows.filter((row) => row.member_status !== 'Withdrawn');
    const memberCount = activeMembers.length;

    const collectedByInstallment = new Map<number, number>();
    let unallocatedCollection = 0;
    for (const row of receiptRows) {
      const amount = Number(row.subscription_amount ?? 0);
      const from = Number(row.installment_from ?? 0);
      const to = Number(row.installment_to ?? from);
      if (from > 0 && to >= from) {
        const share = amount / (to - from + 1);
        for (let n = from; n <= to; n += 1) {
          collectedByInstallment.set(n, (collectedByInstallment.get(n) ?? 0) + share);
        }
      } else {
        unallocatedCollection += amount;
      }
    }

    const dividendFor = (n: number) => Number(auctionByInstallment.get(n)?.dividend ?? 0);

    const installments = Array.from({ length: duration }, (_, index) => {
      const n = index + 1;
      const auction = auctionByInstallment.get(n);
      const dividend = dividendFor(n);
      const netPayable = auction ? Number(auction.net_payable ?? 0) : monthlySubscription;
      const isDue = n <= installmentsDue;
      const demand = isDue ? netPayable * memberCount : 0;
      const collected = collectedByInstallment.get(n) ?? 0;
      return {
        installmentNo: n,
        dueDate: auction?.due_date
          ? String(auction.due_date).slice(0, 10)
          : startDate
            ? addMonths(startDate, index)
            : null,
        auctionDate: auction?.auction_date ? String(auction.auction_date).slice(0, 10) : null,
        prizedTicket: auction?.ticket_number ?? null,
        prizedSubscriber: auction
          ? auction.prized_subscriber_name || auction.bidder_name || null
          : null,
        bidAmount: auction ? Number(auction.bid_amount ?? 0) : 0,
        prizeAmount: auction ? Number(auction.bid_payable ?? 0) : 0,
        companyCommission: auction ? Number(auction.company_commission ?? 0) : 0,
        dividendPayable: auction ? Number(auction.dividend_payable ?? 0) : 0,
        dividend,
        netPayable,
        demand,
        collected,
        balance: demand - collected,
        status: auction ? 'Auctioned' : isDue ? 'Due' : 'Upcoming',
      };
    });

    const prizedByMember = new Map<number, RowDataPacket>();
    for (const row of auctionRows) {
      if (row.group_member_id) prizedByMember.set(Number(row.group_member_id), row);
    }

    const paidByMember = new Map<number, { paid: number; receipts: number; lastDate: string | null }>();
    for (const row of receiptRows) {
      if (!row.group_member_id) continue;
      const key = Number(row.group_member_id);
      const entry = paidByMember.get(key) ?? { paid: 0, receipts: 0, lastDate: null };
      entry.paid += Number(row.subscription_amount ?? 0);
      entry.receipts += 1;
      entry.lastDate = row.receipt_date ? String(row.receipt_date).slice(0, 10) : entry.lastDate;
      paidByMember.set(key, entry);
    }

    let totalDividendDue = 0;
    for (let n = 1; n <= installmentsDue; n += 1) totalDividendDue += dividendFor(n);

    const subscribers = memberRows.map((row) => {
      const id = Number(row.group_member_id);
      const subscription = Number(row.subscription_amount ?? monthlySubscription);
      const withdrawn = row.member_status === 'Withdrawn';
      const demand = withdrawn ? 0 : subscription * installmentsDue - totalDividendDue;
      const paidEntry = paidByMember.get(id);
      const paid = paidEntry?.paid ?? 0;
      const prized = prizedByMember.get(id);
      return {
        groupMemberId: id,
        ticketNumber: row.ticket_number ?? null,
        memberCode: row.member_code ?? null,
        memberName: row.member_name ?? '',
        mobileNumber: row.mobile_number ?? null,
        memberStatus: row.member_status ?? null,
        subscriptionAmount: subscription,
        demand,
        dividendEarned: withdrawn ? 0 : totalDividendDue,
        paid,
        balance: demand - paid,
        receiptCount: paidEntry?.receipts ?? 0,
        lastReceiptDate: paidEntry?.lastDate ?? null,
        prized: Boolean(prized),
        prizedAuctionNo: prized ? Number(prized.auction_no ?? 0) : null,
        prizeAmount: prized ? Number(prized.bid_payable ?? 0) : null,
      };
    });

    const receipts = receiptRows
      .slice()
      .reverse()
      .slice(0, 500)
      .map((row) => ({
        receiptId: Number(row.receipt_id),
        receiptNumber: row.receipt_number ?? '',
        receiptDate: row.receipt_date ? String(row.receipt_date).slice(0, 10) : null,
        ticketNumber: row.ticket_number ?? null,
        subscriberName: row.subscriber_name ?? '',
        paymentMode: row.payment_mode ?? null,
        receiptAmount: Number(row.receipt_amount ?? 0),
        subscriptionAmount: Number(row.subscription_amount ?? 0),
        charges: Number(row.total_charges ?? 0),
        discount: Number(row.discount ?? 0),
        installmentFrom: row.installment_from != null ? Number(row.installment_from) : null,
        installmentTo: row.installment_to != null ? Number(row.installment_to) : null,
      }));

    const sum = <T>(items: T[], pick: (item: T) => number) =>
      items.reduce((total, item) => total + pick(item), 0);

    const totalDemand = sum(installments, (item) => item.demand);
    const totalCollected = sum(receiptRows, (row) => Number(row.subscription_amount ?? 0));

    sendSuccess(response, {
      group: {
        groupId: Number(group.group_id),
        groupCode: group.group_code ?? null,
        groupName: group.group_name ?? null,
        branchName: group.branch_name ?? null,
        groupStatus: group.group_status ?? null,
        startDate: group.group_start_date ? String(group.group_start_date).slice(0, 10) : null,
        chitValue,
        monthlySubscription,
        duration,
        totalTickets,
        enrolled: memberCount,
        commissionPercentage: Number(group.commission_percentage ?? 0),
      },
      summary: {
        installmentsDue,
        auctionsHeld: auctionRows.length,
        prizedCount: prizedByMember.size,
        nonPrizedCount: Math.max(0, memberCount - prizedByMember.size),
        totalDemand,
        totalCollected,
        unallocatedCollection,
        outstanding: totalDemand - totalCollected,
        totalBidAmount: sum(auctionRows, (row) => Number(row.bid_amount ?? 0)),
        totalPrizeAmount: sum(auctionRows, (row) => Number(row.bid_payable ?? 0)),
        totalCommission: sum(auctionRows, (row) => Number(row.company_commission ?? 0)),
        totalDividend: sum(auctionRows, (row) => Number(row.dividend_payable ?? 0)),
        receiptCount: receiptRows.length,
      },
      installments,
      subscribers,
      receipts,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const groupId = intOrNull(request.query.groupId);
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const enrollmentDateFrom =
      typeof request.query.enrollmentDateFrom === 'string'
        ? request.query.enrollmentDateFrom.trim()
        : '';
    const enrollmentDateTo =
      typeof request.query.enrollmentDateTo === 'string'
        ? request.query.enrollmentDateTo.trim()
        : '';
    const memberStatus =
      typeof request.query.memberStatus === 'string' ? request.query.memberStatus.trim() : '';
    const kycStatus =
      typeof request.query.kycStatus === 'string' ? request.query.kycStatus.trim() : '';
    const guarantorStatus =
      typeof request.query.guarantorStatus === 'string'
        ? request.query.guarantorStatus.trim()
        : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(m.member_name LIKE ? OR m.member_code LIKE ? OR gm.ticket_number LIKE ? OR gm.mobile_number LIKE ? OR m.mobile_number LIKE ? OR g.group_code LIKE ? OR g.group_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like);
    }
    if (groupId) {
      filters.push('gm.group_id = ?');
      params.push(groupId);
    }
    if (branchId) {
      filters.push('g.branch_id = ?');
      params.push(branchId);
    }
    if (agentId) {
      filters.push('gm.agent_id = ?');
      params.push(agentId);
    }
    if (enrollmentDateFrom) {
      filters.push('gm.enrollment_date >= ?');
      params.push(enrollmentDateFrom);
    }
    if (enrollmentDateTo) {
      filters.push('gm.enrollment_date <= ?');
      params.push(enrollmentDateTo);
    }
    if (memberStatus) {
      filters.push('gm.member_status = ?');
      params.push(memberStatus);
    }
    if (kycStatus) {
      filters.push('gm.kyc_status = ?');
      params.push(kycStatus);
    }
    if (guarantorStatus) {
      filters.push('gm.guarantor_verification_status = ?');
      params.push(guarantorStatus);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblChitGroupMember gm
       LEFT JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE ${where}
       ORDER BY gm.updated_at DESC, gm.group_member_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapSubscriber),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No group subscribers found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:groupMemberId',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const row = await fetchDetailRow(groupMemberId);
    if (!row) {
      throw AppError.notFound('Group subscriber not found.');
    }

    const [history] = await pool.query<RowDataPacket[]>(
      `SELECT
         h.history_id, h.change_type, h.from_status, h.to_status, h.snapshot_json,
         h.remarks, h.changed_by, h.changed_at,
         u.firstName AS changed_first,
         u.lastName AS changed_last,
         u.FullName AS changed_full,
         u.UserName AS changed_username
       FROM tblChitGroupMemberHistory h
       LEFT JOIN tblUser u ON u.UserId = h.changed_by
       WHERE h.group_member_id = ?
       ORDER BY h.changed_at DESC, h.history_id DESC`,
      [groupMemberId]
    );

    sendSuccess(response, {
      ...mapSubscriber(row),
      history: history.map((item) => ({
        historyId: Number(item.history_id),
        changeType: item.change_type,
        fromStatus: item.from_status,
        toStatus: item.to_status,
        snapshot: item.snapshot_json
          ? (JSON.parse(String(item.snapshot_json)) as Record<string, unknown>)
          : null,
        remarks: item.remarks,
        changedBy: item.changed_by ? Number(item.changed_by) : null,
        changedByName:
          `${item.changed_first ?? ''} ${item.changed_last ?? ''}`.trim() ||
          item.changed_full ||
          item.changed_username ||
          null,
        changedAt: item.changed_at,
      })),
    });
  })
);

router.post(
  '/',
  upload.single('enrollmentDocument'),
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const groupId = intOrNull(body.groupId);
    const memberId = intOrNull(body.memberId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const enrollmentDate = dateOrNull(body.enrollmentDate) ?? new Date().toISOString().slice(0, 10);
    const subscriptionAmount = numOrNull(body.subscriptionAmount);
    const firstInstallmentDueDate = dateOrNull(body.firstInstallmentDueDate);
    const enrollmentFee = numOrNull(body.enrollmentFee);
    const agentId = intOrNull(body.agentId);
    const areaId = intOrNull(body.areaId);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const addressText = emptyToNull(body.addressText);
    const guarantorId = intOrNull(body.guarantorId);
    const guarantorRelationship = emptyToNull(body.guarantorRelationship);
    const guarantorContact = emptyToNull(body.guarantorContact);
    const guarantorVerificationStatus = emptyToNull(body.guarantorVerificationStatus);
    const kycStatus = parseKycStatus(body.kycStatus, 'Pending');
    const approvalStatus = parseApprovalStatus(body.approvalStatus, 'Pending');
    const memberStatus = parseMemberStatus(body.memberStatus, 'Pending');
    const remarks = emptyToNull(body.remarks);

    if (!groupId || !memberId || !ticketNumber) {
      throw AppError.validation('Group, member, and ticket number are required.');
    }
    if (subscriptionAmount === null || subscriptionAmount <= 0) {
      throw AppError.validation('Subscription amount must be greater than zero.');
    }

    const group = await assertGroupExists(groupId);
    const member = await assertMemberExists(memberId);
    assertTicketWithinCapacity(ticketNumber, Number(group.number_of_members ?? 0));
    await assertTicketAvailable(groupId, ticketNumber);
    await assertMemberNotInGroup(groupId, memberId);

    if (agentId) {
      const [agentRows] = await pool.query<RowDataPacket[]>(
        `SELECT agent_id FROM tblAgent WHERE agent_id = ? LIMIT 1`,
        [agentId]
      );
      if (!agentRows[0]) throw AppError.validation('Selected agent was not found.');
    }
    if (guarantorId) {
      const [guarantorRows] = await pool.query<RowDataPacket[]>(
        `SELECT guarantor_id FROM tblGuarantor WHERE guarantor_id = ? LIMIT 1`,
        [guarantorId]
      );
      if (!guarantorRows[0]) throw AppError.validation('Selected guarantor was not found.');
    }
    if (areaId) {
      const [areaRows] = await pool.query<RowDataPacket[]>(
        `SELECT area_id FROM tblArea WHERE area_id = ? LIMIT 1`,
        [areaId]
      );
      if (!areaRows[0]) throw AppError.validation('Selected area was not found.');
    }

    const file = request.file;
    const documentFileName = file?.originalname ?? null;
    const documentFilePath = file ? `/uploads/group-subscribers/${file.filename}` : null;
    const resolvedMobile = mobileNumber ?? emptyToNull(member.mobile_number);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const enrollmentCode = await allocateUniqueCode('enrollment', connection);
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblChitGroupMember (
           group_id, member_id, ticket_number, enrollment_code, enrollment_date, subscription_amount,
           first_installment_due_date, enrollment_fee, agent_id, area_id, mobile_number,
           address_text, guarantor_id, guarantor_relationship, guarantor_contact,
           guarantor_verification_status, kyc_status, approval_status, member_status,
           remarks, document_file_name, document_file_path, created_by, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          groupId,
          memberId,
          ticketNumber,
          enrollmentCode,
          enrollmentDate,
          subscriptionAmount,
          firstInstallmentDueDate,
          enrollmentFee,
          agentId,
          areaId,
          resolvedMobile,
          addressText,
          guarantorId,
          guarantorRelationship,
          guarantorContact,
          guarantorVerificationStatus,
          kycStatus,
          approvalStatus,
          memberStatus,
          remarks,
          documentFileName,
          documentFilePath,
          request.user?.userId ?? null,
          request.user?.userId ?? null,
        ]
      );

      const groupMemberId = Number(result.insertId);
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'Created',
        null,
        memberStatus,
        detail ? mapSubscriber(detail) : { groupMemberId, groupId, memberId, ticketNumber },
        request.user?.userId ?? null,
        'Group subscriber enrollment created'
      );
      await connection.commit();
      sendSuccess(
        response,
        { groupMemberId, groupId, memberId, ticketNumber },
        'Group subscriber enrolled successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Member or ticket number already exists in this group.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:groupMemberId',
  upload.single('enrollmentDocument'),
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Withdrawn enrollments cannot be edited.');
    }

    const body = request.body ?? {};
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    const memberId = intOrNull(body.memberId) ?? Number(existing.member_id);
    const ticketNumber = emptyToNull(body.ticketNumber) ?? existing.ticket_number;
    const enrollmentDate =
      dateOrNull(body.enrollmentDate) ??
      (existing.enrollment_date ? String(existing.enrollment_date).slice(0, 10) : null);
    const subscriptionAmount =
      numOrNull(body.subscriptionAmount) ??
      (existing.subscription_amount === null || existing.subscription_amount === undefined
        ? null
        : Number(existing.subscription_amount));
    const firstInstallmentDueDate =
      dateOrNull(body.firstInstallmentDueDate) ??
      (existing.first_installment_due_date
        ? String(existing.first_installment_due_date).slice(0, 10)
        : null);
    const enrollmentFee =
      body.enrollmentFee !== undefined
        ? numOrNull(body.enrollmentFee)
        : existing.enrollment_fee === null || existing.enrollment_fee === undefined
          ? null
          : Number(existing.enrollment_fee);
    const agentId =
      body.agentId !== undefined ? intOrNull(body.agentId) : existing.agent_id ? Number(existing.agent_id) : null;
    const areaId =
      body.areaId !== undefined ? intOrNull(body.areaId) : existing.area_id ? Number(existing.area_id) : null;
    const mobileNumber =
      body.mobileNumber !== undefined
        ? emptyToNull(body.mobileNumber)
        : existing.mobile_number ?? null;
    const addressText =
      body.addressText !== undefined ? emptyToNull(body.addressText) : existing.address_text ?? null;
    const guarantorId =
      body.guarantorId !== undefined
        ? intOrNull(body.guarantorId)
        : existing.guarantor_id
          ? Number(existing.guarantor_id)
          : null;
    const guarantorRelationship =
      body.guarantorRelationship !== undefined
        ? emptyToNull(body.guarantorRelationship)
        : existing.guarantor_relationship ?? null;
    const guarantorContact =
      body.guarantorContact !== undefined
        ? emptyToNull(body.guarantorContact)
        : existing.guarantor_contact ?? null;
    const guarantorVerificationStatus =
      body.guarantorVerificationStatus !== undefined
        ? emptyToNull(body.guarantorVerificationStatus)
        : existing.guarantor_verification_status ?? null;
    const kycStatus = parseKycStatus(body.kycStatus, existing.kyc_status ?? 'Pending');
    const approvalStatus = parseApprovalStatus(
      body.approvalStatus,
      existing.approval_status ?? 'Pending'
    );
    const memberStatus = parseMemberStatus(body.memberStatus, existing.member_status ?? 'Pending');
    const remarks =
      body.remarks !== undefined ? emptyToNull(body.remarks) : existing.remarks ?? null;

    if (!ticketNumber) {
      throw AppError.validation('Ticket number is required.');
    }
    if (subscriptionAmount === null || subscriptionAmount <= 0) {
      throw AppError.validation('Subscription amount must be greater than zero.');
    }

    const group = await assertGroupExists(groupId);
    await assertMemberExists(memberId);
    assertTicketWithinCapacity(ticketNumber, Number(group.number_of_members ?? 0));
    await assertTicketAvailable(groupId, ticketNumber, groupMemberId);
    await assertMemberNotInGroup(groupId, memberId, groupMemberId);

    const file = request.file;
    const removeDocument = String(request.body.removeDocument ?? '') === 'true';
    const documentFileName = file?.originalname ?? (removeDocument ? null : existing.document_file_name);
    const documentFilePath = file
      ? `/uploads/group-subscribers/${file.filename}`
      : removeDocument
        ? null
        : existing.document_file_path;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET group_id = ?, member_id = ?, ticket_number = ?, enrollment_date = ?,
             subscription_amount = ?, first_installment_due_date = ?, enrollment_fee = ?,
             agent_id = ?, area_id = ?, mobile_number = ?, address_text = ?,
             guarantor_id = ?, guarantor_relationship = ?, guarantor_contact = ?,
             guarantor_verification_status = ?, kyc_status = ?, approval_status = ?,
             member_status = ?, remarks = ?, document_file_name = ?, document_file_path = ?,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [
          groupId,
          memberId,
          ticketNumber,
          enrollmentDate,
          subscriptionAmount,
          firstInstallmentDueDate,
          enrollmentFee,
          agentId,
          areaId,
          mobileNumber,
          addressText,
          guarantorId,
          guarantorRelationship,
          guarantorContact,
          guarantorVerificationStatus,
          kycStatus,
          approvalStatus,
          memberStatus,
          remarks,
          documentFileName,
          documentFilePath,
          request.user?.userId ?? null,
          groupMemberId,
        ]
      );

      const detail = await fetchDetailRow(groupMemberId, connection);
      const statusChanged = existing.member_status !== memberStatus;
      await writeHistory(
        connection,
        groupMemberId,
        statusChanged ? 'StatusChanged' : 'Updated',
        existing.member_status,
        memberStatus,
        detail ? mapSubscriber(detail) : null,
        request.user?.userId ?? null,
        'Group subscriber updated'
      );
      await connection.commit();
      sendSuccess(response, { groupMemberId }, 'Group subscriber updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Member or ticket number already exists in this group.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupMemberId/assign-ticket',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const ticketNumber = emptyToNull(request.body?.ticketNumber);
    if (!ticketNumber) {
      throw AppError.validation('Ticket number is required.');
    }

    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Cannot assign ticket to a withdrawn enrollment.');
    }

    const group = await assertGroupExists(Number(existing.group_id));
    assertTicketWithinCapacity(ticketNumber, Number(group.number_of_members ?? 0));
    await assertTicketAvailable(Number(existing.group_id), ticketNumber, groupMemberId);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET ticket_number = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [ticketNumber, request.user?.userId ?? null, groupMemberId]
      );
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'TicketAssigned',
        existing.member_status,
        existing.member_status,
        {
          previousTicketNumber: existing.ticket_number,
          ticketNumber,
          ...(detail ? mapSubscriber(detail) : {}),
        },
        request.user?.userId ?? null,
        `Ticket assigned: ${ticketNumber}`
      );
      await connection.commit();
      sendSuccess(response, { groupMemberId, ticketNumber }, 'Ticket assigned successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Ticket number is already assigned in this group.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupMemberId/change-agent',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const agentId = intOrNull(request.body?.agentId);
    if (!agentId) {
      throw AppError.validation('Agent is required.');
    }

    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Cannot change agent for a withdrawn enrollment.');
    }

    const [agentRows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id, agent_name FROM tblAgent WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );
    if (!agentRows[0]) {
      throw AppError.validation('Selected agent was not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET agent_id = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [agentId, request.user?.userId ?? null, groupMemberId]
      );
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'AgentChanged',
        existing.member_status,
        existing.member_status,
        {
          previousAgentId: existing.agent_id ? Number(existing.agent_id) : null,
          agentId,
          ...(detail ? mapSubscriber(detail) : {}),
        },
        request.user?.userId ?? null,
        'Agent changed'
      );
      await connection.commit();
      sendSuccess(
        response,
        { groupMemberId, agentId, agentName: agentRows[0].agent_name },
        'Agent updated successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupMemberId/guarantor',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const body = request.body ?? {};
    const guarantorId = intOrNull(body.guarantorId);
    const guarantorRelationship = emptyToNull(body.guarantorRelationship);
    const guarantorContact = emptyToNull(body.guarantorContact);
    const guarantorVerificationStatus = emptyToNull(body.guarantorVerificationStatus);

    if (!guarantorId) {
      throw AppError.validation('Guarantor is required.');
    }

    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Cannot update guarantor for a withdrawn enrollment.');
    }

    const [guarantorRows] = await pool.query<RowDataPacket[]>(
      `SELECT guarantor_id FROM tblGuarantor WHERE guarantor_id = ? LIMIT 1`,
      [guarantorId]
    );
    if (!guarantorRows[0]) {
      throw AppError.validation('Selected guarantor was not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET guarantor_id = ?, guarantor_relationship = ?, guarantor_contact = ?,
             guarantor_verification_status = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [
          guarantorId,
          guarantorRelationship,
          guarantorContact,
          guarantorVerificationStatus,
          request.user?.userId ?? null,
          groupMemberId,
        ]
      );
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'GuarantorUpdated',
        existing.member_status,
        existing.member_status,
        detail ? mapSubscriber(detail) : null,
        request.user?.userId ?? null,
        'Guarantor details updated'
      );
      await connection.commit();
      sendSuccess(
        response,
        {
          groupMemberId,
          guarantorId,
          guarantorRelationship,
          guarantorContact,
          guarantorVerificationStatus,
        },
        'Guarantor updated successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupMemberId/verify-kyc',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const kycRaw = emptyToNull(request.body?.kycStatus);
    if (!kycRaw || !(KYC_STATUSES as readonly string[]).includes(kycRaw)) {
      throw AppError.validation('kycStatus must be Verified or Pending.');
    }
    const kycStatus = kycRaw as KycStatus;
    const remarks = emptyToNull(request.body?.remarks);

    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Cannot verify KYC for a withdrawn enrollment.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET kyc_status = ?,
             remarks = COALESCE(?, remarks),
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [kycStatus, remarks, request.user?.userId ?? null, groupMemberId]
      );
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'KycVerified',
        existing.kyc_status,
        kycStatus,
        detail ? mapSubscriber(detail) : null,
        request.user?.userId ?? null,
        remarks ?? `KYC set to ${kycStatus}`
      );
      await connection.commit();
      sendSuccess(response, { groupMemberId, kycStatus }, 'KYC status updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupMemberId/approve',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const remarks = emptyToNull(request.body?.remarks);
    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Cannot approve a withdrawn enrollment.');
    }
    if (existing.approval_status === 'Approved' && existing.member_status === 'Active') {
      throw AppError.validation('Enrollment is already approved.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET approval_status = 'Approved',
             member_status = 'Active',
             approved_by = ?,
             approved_at = CURRENT_TIMESTAMP,
             remarks = COALESCE(?, remarks),
             updated_by = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [request.user?.userId ?? null, remarks, request.user?.userId ?? null, groupMemberId]
      );
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'Approved',
        existing.member_status,
        'Active',
        detail ? mapSubscriber(detail) : null,
        request.user?.userId ?? null,
        remarks ?? 'Enrollment approved'
      );
      await connection.commit();
      sendSuccess(
        response,
        { groupMemberId, approvalStatus: 'Approved', memberStatus: 'Active' },
        'Group subscriber approved successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupMemberId/withdraw',
  asyncHandler(async (request, response) => {
    const groupMemberId = Number(request.params.groupMemberId);
    if (!Number.isInteger(groupMemberId) || groupMemberId < 1) {
      throw AppError.invalid('Invalid groupMemberId.');
    }

    const remarks = emptyToNull(request.body?.remarks);
    const existing = await fetchDetailRow(groupMemberId);
    if (!existing) {
      throw AppError.notFound('Group subscriber not found.');
    }
    if (existing.member_status === 'Withdrawn') {
      throw AppError.validation('Enrollment is already withdrawn.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroupMember
         SET member_status = 'Withdrawn',
             withdrawn_at = CURRENT_TIMESTAMP,
             withdrawn_remarks = ?,
             updated_by = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE group_member_id = ?`,
        [remarks, request.user?.userId ?? null, groupMemberId]
      );
      const detail = await fetchDetailRow(groupMemberId, connection);
      await writeHistory(
        connection,
        groupMemberId,
        'Withdrawn',
        existing.member_status,
        'Withdrawn',
        detail ? mapSubscriber(detail) : null,
        request.user?.userId ?? null,
        remarks ?? 'Enrollment withdrawn'
      );
      await connection.commit();
      sendSuccess(
        response,
        { groupMemberId, memberStatus: 'Withdrawn' },
        'Group subscriber withdrawn successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
