/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the chit group routes for the chit groups.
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

const uploadsRoot = path.join(process.cwd(), 'uploads', 'chit-groups');
fs.mkdirSync(uploadsRoot, { recursive: true });

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadsRoot),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024 },
});

const STATUSES = [
  'running',
  'Draft',
  'Pending Approval',
  'Active',
  'Completed',
  'Closed',
] as const;

/*
 * This function is used to define the GroupStatus type.
*/
type GroupStatus = (typeof STATUSES)[number];

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the safeRollback type.
*/
const safeRollback = async (connection: PoolConnection) => {
  try {
    await connection.rollback();
  } catch {
    // Connection may already be closed after packet/size errors.
  }
};

/** Normalize HTML/locale time strings (e.g. "12:47 PM") into MySQL TIME "HH:MM:SS". */
const toSqlTime = (value: unknown) => {
  const raw = emptyToNull(value);
  if (!raw) return null;

  const twentyFour = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (twentyFour) {
    const hours = Number(twentyFour[1]);
    const minutes = Number(twentyFour[2]);
    const seconds = Number(twentyFour[3] ?? '0');
    if (hours > 23 || minutes > 59 || seconds > 59) return null;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  const twelve = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
  if (twelve) {
    let hours = Number(twelve[1]) % 12;
    if (twelve[4].toUpperCase() === 'PM') hours += 12;
    const minutes = Number(twelve[2]);
    const seconds = Number(twelve[3] ?? '0');
    if (minutes > 59 || seconds > 59) return null;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  return null;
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
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the addMonths type.
*/
const addMonths = (dateText: string, months: number) => {
  const date = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  const day = date.getDate();
  date.setMonth(date.getMonth() + months);
  if (date.getDate() < day) date.setDate(0);
  return date.toISOString().slice(0, 10);
};

/*
 * This function is used to define the addDays type.
*/
const addDays = (dateText: string, days: number) => {
  const date = new Date(`${dateText}T00:00:00`);
  if (Number.isNaN(date.getTime())) return null;
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
};

/*
 * This function is used to define the calcGroupEndDate type.
*/
const calcGroupEndDate = (startDate: string, installments: number, chitType: string | null) => {
  if (!installments || installments < 1) return startDate;
  if (chitType === 'Weekly') return addDays(startDate, installments * 7);
  if (chitType === 'Daily') return addDays(startDate, installments);
  return addMonths(startDate, installments);
};

/*
 * This function is used to define the assertInstallmentMatchesMembers type.
*/
const assertInstallmentMatchesMembers = (
  totalValue: number | null,
  members: number | null,
  installment: number | null
) => {
  if (totalValue === null || members === null || installment === null) return;
  if (members <= 0 || totalValue <= 0 || installment <= 0) return;
  const expected = Number((totalValue / members).toFixed(2));
  if (Math.abs(expected - installment) > 0.05) {
    throw AppError.validation(
      `Installment amount should equal Total Chit Value ÷ Number of Members (expected ${expected}).`
    );
  }
};

/*
 * This function is used to define the assertBidRanges type.
*/
const assertBidRanges = (body: Record<string, unknown>) => {
  const financial = (body.financial ?? {}) as Record<string, unknown>;
  const auction = (body.auction ?? {}) as Record<string, unknown>;
  const minPct = numOrNull(financial.minimumBidPercentage);
  const maxPct = numOrNull(financial.maximumBidPercentage);
  if (minPct !== null && maxPct !== null && minPct > maxPct) {
    throw AppError.validation('Minimum bid % cannot exceed maximum bid %.');
  }
  const minBid = numOrNull(auction.minimumBid);
  const maxBid = numOrNull(auction.maximumBid);
  if (minBid !== null && maxBid !== null && minBid > maxBid) {
    throw AppError.validation('Minimum bid amount cannot exceed maximum bid amount.');
  }
};

/*
 * This function is used to define the assertEnrollmentCapacity type.
*/
const assertEnrollmentCapacity = (body: Record<string, unknown>, numberOfMembers: number) => {
  const enrollment = (body.enrollment ?? {}) as Record<string, unknown>;
  const maximumMembers = intOrNull(enrollment.maximumMembers);
  if (maximumMembers !== null && maximumMembers > numberOfMembers) {
    throw AppError.validation('Maximum members cannot exceed the configured group capacity.');
  }
};

/*
 * This function is used to define the assertActiveLedgers type.
*/
const assertActiveLedgers = async (accounts: Record<string, unknown>) => {
  const ids = [
    intOrNull(accounts.collectionAccountId),
    intOrNull(accounts.liabilityAccountId),
    intOrNull(accounts.commissionIncomeAccountId),
    intOrNull(accounts.penaltyIncomeAccountId),
    intOrNull(accounts.dividendPayableAccountId),
    intOrNull(accounts.auctionPrizePayableAccountId),
  ].filter((id): id is number => id !== null);

  if (!ids.length) return;

  const placeholders = ids.map(() => '?').join(', ');
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT account_id, status FROM tblAccount WHERE account_id IN (${placeholders})`,
    ids
  );
  const byId = new Map(rows.map((row) => [Number(row.account_id), String(row.status)]));
  for (const id of ids) {
    const status = byId.get(id);
    if (!status) {
      throw AppError.validation(`Ledger account #${id} was not found.`);
    }
    if (status !== 'Active') {
      throw AppError.validation(`Ledger account #${id} must be Active.`);
    }
  }
};

/*
 * This function is used to define the generateGroupCode type.
*/
const generateGroupCode = async (connection: PoolConnection) => allocateUniqueCode('chitGroup', connection);

/*
 * This function is used to define the mapListRow type.
*/
const mapListRow = (row: RowDataPacket) => ({
  groupId: Number(row.group_id),
  groupCode: row.group_code,
  groupName: row.group_name,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  chitType: row.chit_type,
  groupCategory: row.group_category,
  numberOfMembers: Number(row.number_of_members),
  enrolledMembers: Number(row.enrolled_members ?? 0),
  groupStartDate: row.group_start_date,
  groupEndDate: row.group_end_date,
  groupStatus: row.group_status as GroupStatus,
  isActive: row.isActive === undefined || row.isActive === null ? true : Boolean(row.isActive),
  isPublish: row.isPublish === undefined || row.isPublish === null ? false : Boolean(row.isPublish),
  createdon: row.createdon ?? row.created_at ?? null,
  createdby:
    row.createdby === null || row.createdby === undefined
      ? row.created_by === null || row.created_by === undefined
        ? null
        : Number(row.created_by)
      : Number(row.createdby),
  totalChitValue:
    row.total_chit_value === null || row.total_chit_value === undefined
      ? null
      : Number(row.total_chit_value),
  monthlySubscriptionAmount:
    row.monthly_subscription_amount === null || row.monthly_subscription_amount === undefined
      ? null
      : Number(row.monthly_subscription_amount),
  chitDurationMonths:
    row.chit_duration_months === null || row.chit_duration_months === undefined
      ? null
      : Number(row.chit_duration_months),
  hasTransactions: Boolean(row.has_transactions),
  remarks: row.remarks ?? null,
  showOnWebsite: Boolean(row.show_on_website),
});

/*
 * This function is used to define the assertActiveReady type.
*/
const assertActiveReady = (body: Record<string, unknown>) => {
  const financial = (body.financial ?? {}) as Record<string, unknown>;
  const auction = (body.auction ?? {}) as Record<string, unknown>;
  const enrollment = (body.enrollment ?? {}) as Record<string, unknown>;
  const accounts = (body.accounts ?? {}) as Record<string, unknown>;

  const required = [
    emptyToNull(body.groupName),
    intOrNull(body.branchId),
    emptyToNull(body.chitType),
    intOrNull(body.numberOfMembers),
    emptyToNull(body.groupStartDate),
    numOrNull(financial.totalChitValue),
    numOrNull(financial.monthlySubscriptionAmount),
    intOrNull(financial.chitDurationMonths),
    numOrNull(financial.commissionPercentage),
    emptyToNull(auction.auctionType),
    emptyToNull(auction.auctionFrequency),
    emptyToNull(auction.auctionDay),
    emptyToNull(auction.dividendDistribution),
    emptyToNull(enrollment.enrollmentStartDate),
    emptyToNull(enrollment.enrollmentEndDate),
    intOrNull(enrollment.maximumMembers),
    intOrNull(accounts.collectionAccountId),
    intOrNull(accounts.liabilityAccountId),
    intOrNull(accounts.commissionIncomeAccountId),
    intOrNull(accounts.dividendPayableAccountId),
    intOrNull(accounts.auctionPrizePayableAccountId),
  ];

  if (required.some((item) => item === null)) {
    throw AppError.validation(
      'Group cannot be submitted or activated without complete basic, financial, auction, enrollment, and accounting configuration.'
    );
  }
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  groupId: number,
  fromStatus: string | null,
  toStatus: string,
  userId: number | null,
  remarks?: string | null
) => {
  await connection.query(
    `INSERT INTO tblChitGroupStatusHistory (group_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [groupId, fromStatus, toStatus, remarks ?? null, userId]
  );
};

/*
 * This function is used to define the upsertChildren type.
*/
const upsertChildren = async (
  connection: PoolConnection,
  groupId: number,
  body: Record<string, unknown>,
  lockFinancials: boolean
) => {
  const financial = (body.financial ?? {}) as Record<string, unknown>;
  const auction = (body.auction ?? {}) as Record<string, unknown>;
  const enrollment = (body.enrollment ?? {}) as Record<string, unknown>;
  const accounts = (body.accounts ?? {}) as Record<string, unknown>;

  if (!lockFinancials) {
    const hasFinancial =
      numOrNull(financial.totalChitValue) !== null ||
      numOrNull(financial.monthlySubscriptionAmount) !== null ||
      intOrNull(financial.chitDurationMonths) !== null;
    if (hasFinancial) {
      await connection.query(`DELETE FROM tblChitGroupFinancial WHERE group_id = ?`, [groupId]);
      await connection.query(
        `INSERT INTO tblChitGroupFinancial (
           group_id, total_chit_value, monthly_subscription_amount, chit_duration_months,
           commission_percentage, foreman_commission, gst_percentage, late_payment_penalty,
           late_payment_penalty_type, minimum_bid_percentage, maximum_bid_percentage
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          groupId,
          numOrNull(financial.totalChitValue) ?? 0,
          numOrNull(financial.monthlySubscriptionAmount) ?? 0,
          intOrNull(financial.chitDurationMonths) ?? 0,
          numOrNull(financial.commissionPercentage) ?? 0,
          numOrNull(financial.foremanCommission),
          numOrNull(financial.gstPercentage),
          numOrNull(financial.latePaymentPenalty),
          emptyToNull(financial.latePaymentPenaltyType),
          numOrNull(financial.minimumBidPercentage),
          numOrNull(financial.maximumBidPercentage),
        ]
      );
    }
  }

  const auctionType = emptyToNull(auction.auctionType);
  if (auctionType) {
    await connection.query(`DELETE FROM tblChitGroupAuction WHERE group_id = ?`, [groupId]);
    await connection.query(
      `INSERT INTO tblChitGroupAuction (
         group_id, auction_type, auction_frequency, auction_day, auction_time, auction_location,
         minimum_bid, maximum_bid, bid_increment_amount, dividend_distribution
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        groupId,
        auctionType,
        emptyToNull(auction.auctionFrequency) ?? 'Monthly',
        emptyToNull(auction.auctionDay) ?? 'Sunday',
        toSqlTime(auction.auctionTime),
        emptyToNull(auction.auctionLocation),
        numOrNull(auction.minimumBid),
        numOrNull(auction.maximumBid),
        numOrNull(auction.bidIncrementAmount),
        emptyToNull(auction.dividendDistribution) ?? 'equal',
      ]
    );
  }

  const enrollmentStart = emptyToNull(enrollment.enrollmentStartDate);
  const enrollmentEnd = emptyToNull(enrollment.enrollmentEndDate);
  if (enrollmentStart && enrollmentEnd) {
    await connection.query(`DELETE FROM tblChitGroupEnrollment WHERE group_id = ?`, [groupId]);
    await connection.query(
      `INSERT INTO tblChitGroupEnrollment (
         group_id, enrollment_start_date, enrollment_end_date, maximum_members,
         allow_new_enrollment, require_guarantor, require_kyc, allow_member_transfer
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        groupId,
        enrollmentStart,
        enrollmentEnd,
        intOrNull(enrollment.maximumMembers) ?? 0,
        boolToTiny(enrollment.allowNewEnrollment, true),
        boolToTiny(enrollment.requireGuarantor, true),
        boolToTiny(enrollment.requireKyc, true),
        boolToTiny(enrollment.allowMemberTransfer, false),
      ]
    );
  }

  const collectionAccountId = intOrNull(accounts.collectionAccountId);
  const liabilityAccountId = intOrNull(accounts.liabilityAccountId);
  const commissionIncomeAccountId = intOrNull(accounts.commissionIncomeAccountId);
  const dividendPayableAccountId = intOrNull(accounts.dividendPayableAccountId);
  if (
    collectionAccountId &&
    liabilityAccountId &&
    commissionIncomeAccountId &&
    dividendPayableAccountId
  ) {
    await connection.query(`DELETE FROM tblChitGroupAccount WHERE group_id = ?`, [groupId]);
    await connection.query(
      `INSERT INTO tblChitGroupAccount (
         group_id, collection_account_id, liability_account_id, commission_income_account_id,
         penalty_income_account_id, dividend_payable_account_id, auction_prize_payable_account_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        groupId,
        collectionAccountId,
        liabilityAccountId,
        commissionIncomeAccountId,
        intOrNull(accounts.penaltyIncomeAccountId),
        dividendPayableAccountId,
        intOrNull(accounts.auctionPrizePayableAccountId),
      ]
    );
  }
};

router.use(requireAuthentication);

router.post(
  '/supporting-document',
  upload.single('file'),
  asyncHandler(async (request, response) => {
    const file = request.file;
    if (!file) {
      throw AppError.validation('Supporting document file is required.');
    }
    sendSuccess(
      response,
      {
        fileName: file.originalname,
        filePath: `/uploads/chit-groups/${file.filename}`,
      },
      'Supporting document uploaded successfully.'
    );
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const chitType =
      typeof request.query.chitType === 'string' ? request.query.chitType.trim() : '';
    const groupStatus =
      typeof request.query.groupStatus === 'string' ? request.query.groupStatus.trim() : '';
    const startDateFrom =
      typeof request.query.startDateFrom === 'string' ? request.query.startDateFrom.trim() : '';
    const startDateTo =
      typeof request.query.startDateTo === 'string' ? request.query.startDateTo.trim() : '';
    const endDateFrom =
      typeof request.query.endDateFrom === 'string' ? request.query.endDateFrom.trim() : '';
    const endDateTo =
      typeof request.query.endDateTo === 'string' ? request.query.endDateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(g.group_code LIKE ? OR g.group_name LIKE ? OR b.branchName LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (branchId) {
      filters.push('g.branch_id = ?');
      params.push(branchId);
    }
    if (chitType) {
      filters.push('g.chit_type = ?');
      params.push(chitType);
    }
    if (groupStatus) {
      filters.push('g.group_status = ?');
      params.push(groupStatus);
    }
    if (startDateFrom) {
      filters.push('g.group_start_date >= ?');
      params.push(startDateFrom);
    }
    if (startDateTo) {
      filters.push('g.group_start_date <= ?');
      params.push(startDateTo);
    }
    if (endDateFrom) {
      filters.push('g.group_end_date >= ?');
      params.push(endDateFrom);
    }
    if (endDateTo) {
      filters.push('g.group_end_date <= ?');
      params.push(endDateTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         f.total_chit_value,
         f.monthly_subscription_amount,
         f.chit_duration_months,
         (
           SELECT COUNT(*)
           FROM tblChitGroupMember gm
           WHERE gm.group_id = g.group_id AND gm.member_status = 'Active'
         ) AS enrolled_members
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
       WHERE ${where}
       ORDER BY g.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapListRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No chit groups found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id, g.group_code, g.group_name, g.branch_id, g.chit_type, g.group_category,
         g.number_of_members, g.group_start_date, g.group_end_date, g.group_status,
         g.description, g.remarks, g.group_manager_id, g.assigned_agent_id, g.supporting_documents,
         g.has_transactions, g.isActive, g.isPublish, g.show_on_website, g.createdon, g.createdby, g.created_by,
         g.created_at,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         f.total_chit_value, f.monthly_subscription_amount, f.chit_duration_months,
         f.commission_percentage, f.foreman_commission, f.gst_percentage,
         f.late_payment_penalty, f.late_payment_penalty_type,
         f.minimum_bid_percentage, f.maximum_bid_percentage,
         a.auction_type, a.auction_frequency, a.auction_day, a.auction_time, a.auction_location,
         a.minimum_bid, a.maximum_bid, a.bid_increment_amount, a.dividend_distribution,
         e.enrollment_start_date, e.enrollment_end_date, e.maximum_members,
         e.allow_new_enrollment, e.require_guarantor, e.require_kyc, e.allow_member_transfer,
         acc.collection_account_id, acc.liability_account_id, acc.commission_income_account_id,
         acc.penalty_income_account_id, acc.dividend_payable_account_id,
         acc.auction_prize_payable_account_id,
         (
           SELECT COUNT(*)
           FROM tblChitGroupMember gm
           WHERE gm.group_id = g.group_id AND gm.member_status = 'Active'
         ) AS enrolled_members
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
       LEFT JOIN tblChitGroupAuction a ON a.group_id = g.group_id
       LEFT JOIN tblChitGroupEnrollment e ON e.group_id = g.group_id
       LEFT JOIN tblChitGroupAccount acc ON acc.group_id = g.group_id
       WHERE g.group_id = ?
       LIMIT 1`,
      [groupId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Chit group not found.');
    }

    const row = rows[0];
    const [history] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblChitGroupStatusHistory
       WHERE group_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [groupId]
    );

    sendSuccess(response, {
      ...mapListRow(row),
      description: row.description,
      remarks: row.remarks ?? null,
      groupManagerId: row.group_manager_id ? Number(row.group_manager_id) : null,
      assignedAgentId: row.assigned_agent_id ? Number(row.assigned_agent_id) : null,
      supportingDocuments: row.supporting_documents ?? null,
      financial: {
        totalChitValue: Number(row.total_chit_value ?? 0),
        monthlySubscriptionAmount: Number(row.monthly_subscription_amount ?? 0),
        chitDurationMonths: Number(row.chit_duration_months ?? 0),
        commissionPercentage: Number(row.commission_percentage ?? 0),
        foremanCommission:
          row.foreman_commission === null || row.foreman_commission === undefined
            ? null
            : Number(row.foreman_commission),
        gstPercentage:
          row.gst_percentage === null || row.gst_percentage === undefined
            ? null
            : Number(row.gst_percentage),
        latePaymentPenalty:
          row.late_payment_penalty === null || row.late_payment_penalty === undefined
            ? null
            : Number(row.late_payment_penalty),
        latePaymentPenaltyType: row.late_payment_penalty_type,
        minimumBidPercentage:
          row.minimum_bid_percentage === null || row.minimum_bid_percentage === undefined
            ? null
            : Number(row.minimum_bid_percentage),
        maximumBidPercentage:
          row.maximum_bid_percentage === null || row.maximum_bid_percentage === undefined
            ? null
            : Number(row.maximum_bid_percentage),
      },
      auction: {
        auctionType: row.auction_type,
        auctionFrequency: row.auction_frequency,
        auctionDay: row.auction_day,
        auctionTime: row.auction_time,
        auctionLocation: row.auction_location,
        minimumBid:
          row.minimum_bid === null || row.minimum_bid === undefined
            ? null
            : Number(row.minimum_bid),
        maximumBid:
          row.maximum_bid === null || row.maximum_bid === undefined
            ? null
            : Number(row.maximum_bid),
        bidIncrementAmount:
          row.bid_increment_amount === null || row.bid_increment_amount === undefined
            ? null
            : Number(row.bid_increment_amount),
        dividendDistribution: row.dividend_distribution,
      },
      enrollment: {
        enrollmentStartDate: row.enrollment_start_date,
        enrollmentEndDate: row.enrollment_end_date,
        maximumMembers: Number(row.maximum_members ?? 0),
        allowNewEnrollment: Boolean(row.allow_new_enrollment ?? true),
        requireGuarantor: Boolean(row.require_guarantor ?? true),
        requireKyc: Boolean(row.require_kyc ?? true),
        allowMemberTransfer: Boolean(row.allow_member_transfer),
      },
      accounts: {
        collectionAccountId: row.collection_account_id
          ? Number(row.collection_account_id)
          : null,
        liabilityAccountId: row.liability_account_id ? Number(row.liability_account_id) : null,
        commissionIncomeAccountId: row.commission_income_account_id
          ? Number(row.commission_income_account_id)
          : null,
        penaltyIncomeAccountId: row.penalty_income_account_id
          ? Number(row.penalty_income_account_id)
          : null,
        dividendPayableAccountId: row.dividend_payable_account_id
          ? Number(row.dividend_payable_account_id)
          : null,
        auctionPrizePayableAccountId: row.auction_prize_payable_account_id
          ? Number(row.auction_prize_payable_account_id)
          : null,
      },
      statusHistory: history.map((item) => ({
        historyId: Number(item.history_id),
        fromStatus: item.from_status,
        toStatus: item.to_status,
        remarks: item.remarks,
        changedBy: item.changed_by ? Number(item.changed_by) : null,
        changedAt: item.changed_at,
      })),
    });
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const groupName = emptyToNull(body.groupName);
    const branchId = intOrNull(body.branchId);
    const chitType = emptyToNull(body.chitType);
    const numberOfMembers = intOrNull(body.numberOfMembers);
    const groupStartDate = emptyToNull(body.groupStartDate);
    const financial = (body.financial ?? {}) as Record<string, unknown>;
    const accounts = (body.accounts ?? {}) as Record<string, unknown>;
    const duration = intOrNull(financial.chitDurationMonths);
    const monthly = numOrNull(financial.monthlySubscriptionAmount);
    const totalValue = numOrNull(financial.totalChitValue);
    const status = (emptyToNull(body.groupStatus) as GroupStatus | null) ?? 'running';
    const isActive = boolToTiny(body.isActive, true);
    const isPublish = boolToTiny(body.isPublish, false);
    const showOnWebsite = boolToTiny(body.showOnWebsite, false);
    const createdBy = request.user?.userId ?? null;

    if (!groupName || !branchId || !chitType || !numberOfMembers || !groupStartDate) {
      throw AppError.validation(
        'Group name, branch, chit type, members, and start date are required.'
      );
    }

    if (numberOfMembers <= 0) {
      throw AppError.validation('Number of members must be greater than zero.');
    }

    if (!STATUSES.includes(status)) {
      throw AppError.validation('Invalid group status.');
    }

    assertBidRanges(body);
    assertEnrollmentCapacity(body, numberOfMembers);
    assertInstallmentMatchesMembers(totalValue, numberOfMembers, monthly);

    if (status === 'Pending Approval' || status === 'Active') {
      if (!duration || duration < 1 || totalValue === null || totalValue <= 0) {
        throw AppError.validation(
          'Total chit value and number of installments are required before approval or activation.'
        );
      }
      assertActiveReady(body);
      await assertActiveLedgers(accounts);
    }

    const groupEndDate =
      calcGroupEndDate(groupStartDate, duration ?? 0, chitType) ?? groupStartDate;
    if (!groupEndDate) {
      throw AppError.validation('Invalid group start date.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const groupCode = emptyToNull(body.groupCode) || (await generateGroupCode(connection));

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblChitGroup (
           group_code, group_name, branch_id, chit_type, group_category, number_of_members,
           group_start_date, group_end_date, group_status, description, remarks,
           group_manager_id, assigned_agent_id, supporting_documents,
           isActive, isPublish, show_on_website, createdon, createdby, created_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?, ?)`,
        [
          groupCode,
          groupName,
          branchId,
          chitType,
          emptyToNull(body.groupCategory),
          numberOfMembers,
          groupStartDate,
          groupEndDate,
          status,
          emptyToNull(body.description),
          emptyToNull(body.remarks),
          intOrNull(body.groupManagerId),
          intOrNull(body.assignedAgentId),
          emptyToNull(body.supportingDocuments),
          isActive,
          isPublish,
          showOnWebsite,
          createdBy,
          createdBy,
        ]
      );

      const groupId = Number(result.insertId);
      await upsertChildren(connection, groupId, body, false);
      await writeStatusHistory(
        connection,
        groupId,
        null,
        status,
        request.user?.userId ?? null,
        'Group created'
      );
      await connection.commit();
      sendSuccess(response, { groupId, groupCode }, 'Chit group created successfully');
    } catch (error: unknown) {
      await safeRollback(connection);
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Group code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const body = request.body ?? {};
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblChitGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Chit group not found.');
    }

    const existing = existingRows[0];
    const groupName = emptyToNull(body.groupName);
    const branchId = intOrNull(body.branchId);
    const chitType = emptyToNull(body.chitType);
    const numberOfMembers = intOrNull(body.numberOfMembers);
    const groupStartDate = emptyToNull(body.groupStartDate);
    const financial = (body.financial ?? {}) as Record<string, unknown>;
    const accounts = (body.accounts ?? {}) as Record<string, unknown>;
    const duration = intOrNull(financial.chitDurationMonths);
    const monthly = numOrNull(financial.monthlySubscriptionAmount);
    const totalValue = numOrNull(financial.totalChitValue);
    const status = (emptyToNull(body.groupStatus) as GroupStatus | null) ?? existing.group_status;

    if (!groupName || !branchId || !chitType || !numberOfMembers || !groupStartDate) {
      throw AppError.validation(
        'Group name, branch, chit type, members, and start date are required.'
      );
    }

    if (numberOfMembers <= 0) {
      throw AppError.validation('Number of members must be greater than zero.');
    }

    if (!STATUSES.includes(status)) {
      throw AppError.validation('Invalid group status.');
    }

    if (existing.group_status === 'Completed' || existing.group_status === 'Closed') {
      const enrollment = (body.enrollment ?? {}) as Record<string, unknown>;
      if (boolToTiny(enrollment.allowNewEnrollment, false) === 1) {
        throw AppError.validation('Completed or closed groups cannot accept new members.');
      }
    }

    assertBidRanges(body);
    assertEnrollmentCapacity(body, numberOfMembers);

    if (!Boolean(existing.has_transactions)) {
      assertInstallmentMatchesMembers(totalValue, numberOfMembers, monthly);
    }

    if (status === 'Pending Approval' || status === 'Active') {
      if (!duration || duration < 1 || totalValue === null || totalValue <= 0) {
        throw AppError.validation(
          'Total chit value and number of installments are required before approval or activation.'
        );
      }
      assertActiveReady(body);
      await assertActiveLedgers(accounts);
    }

    const groupEndDate =
      calcGroupEndDate(groupStartDate, duration ?? 0, chitType) ?? groupStartDate;
    if (!groupEndDate) {
      throw AppError.validation('Invalid group start date.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroup
         SET group_name = ?, branch_id = ?, chit_type = ?, group_category = ?,
             number_of_members = ?, group_start_date = ?, group_end_date = ?,
             group_status = ?, description = ?, remarks = ?, group_manager_id = ?,
             assigned_agent_id = ?, supporting_documents = ?,
             isActive = ?, isPublish = ?, show_on_website = ?, updated_at = CURRENT_TIMESTAMP
         WHERE group_id = ?`,
        [
          groupName,
          branchId,
          chitType,
          emptyToNull(body.groupCategory),
          numberOfMembers,
          groupStartDate,
          groupEndDate,
          status,
          emptyToNull(body.description),
          emptyToNull(body.remarks),
          intOrNull(body.groupManagerId),
          intOrNull(body.assignedAgentId),
          emptyToNull(body.supportingDocuments),
          boolToTiny(body.isActive, Boolean(existing.isActive ?? 1)),
          boolToTiny(body.isPublish, Boolean(existing.isPublish ?? 0)),
          boolToTiny(body.showOnWebsite, Boolean(existing.show_on_website ?? 0)),
          groupId,
        ]
      );

      await upsertChildren(connection, groupId, body, Boolean(existing.has_transactions));

      if (existing.group_status !== status) {
        await writeStatusHistory(
          connection,
          groupId,
          existing.group_status,
          status,
          request.user?.userId ?? null,
          emptyToNull(body.statusRemarks) ?? 'Status updated'
        );
      } else {
        await writeStatusHistory(
          connection,
          groupId,
          existing.group_status,
          status,
          request.user?.userId ?? null,
          'Group details updated'
        );
      }

      await connection.commit();
      sendSuccess(response, { groupId }, 'Chit group updated successfully');
    } catch (error: unknown) {
      await safeRollback(connection);
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:groupId/website',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }
    const showOnWebsite = boolToTiny(request.body?.showOnWebsite, false);
    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblChitGroup
         SET show_on_website = ?,
             isPublish = IF(? = 1, 1, isPublish),
             updated_at = CURRENT_TIMESTAMP
         WHERE group_id = ?`,
        [showOnWebsite, showOnWebsite, groupId]
      );
      if (result.affectedRows === 0) {
        throw AppError.notFound('Chit group not found.');
      }
    } catch (error: unknown) {
      const code = (error as { code?: string }).code;
      if (code === 'ER_BAD_FIELD_ERROR') {
        throw AppError.invalid(
          'Database is missing column tblChitGroup.show_on_website. Run: ALTER TABLE tblChitGroup ADD COLUMN show_on_website TINYINT(1) NOT NULL DEFAULT 0;'
        );
      }
      throw error;
    }
    sendSuccess(response, { groupId, showOnWebsite: Boolean(showOnWebsite) }, 'Website visibility updated');
  })
);

router.patch(
  '/:groupId/deactivate',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, group_status FROM tblChitGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Chit group not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblChitGroup
         SET group_status = 'Closed', updated_at = CURRENT_TIMESTAMP
         WHERE group_id = ?`,
        [groupId]
      );
      await writeStatusHistory(
        connection,
        groupId,
        rows[0].group_status,
        'Closed',
        request.user?.userId ?? null,
        'Group deactivated/closed'
      );
      await connection.commit();
      sendSuccess(response, { groupId, groupStatus: 'Closed' }, 'Chit group closed');
    } catch (error: unknown) {
      await safeRollback(connection);
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblChitGroupMember WHERE group_id = ?`,
      [groupId]
    );
    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT has_transactions FROM tblChitGroup WHERE group_id = ? LIMIT 1`,
      [groupId]
    );
    if (!groupRows[0]) {
      throw AppError.notFound('Chit group not found.');
    }
    if (Number(memberRows[0]?.total ?? 0) > 0 || Boolean(groupRows[0].has_transactions)) {
      throw AppError.validation(
        'Group deletion is blocked once members or transactions are linked. Close the group instead.'
      );
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`DELETE FROM tblChitGroupFinancial WHERE group_id = ?`, [groupId]);
      await connection.query(`DELETE FROM tblChitGroupAuction WHERE group_id = ?`, [groupId]);
      await connection.query(`DELETE FROM tblChitGroupEnrollment WHERE group_id = ?`, [groupId]);
      await connection.query(`DELETE FROM tblChitGroupAccount WHERE group_id = ?`, [groupId]);
      await connection.query(`DELETE FROM tblChitGroupStatusHistory WHERE group_id = ?`, [groupId]);
      await connection.query(`DELETE FROM tblChitGroup WHERE group_id = ?`, [groupId]);
      await connection.commit();
      sendSuccess(response, { groupId }, 'Chit group deleted successfully');
    } catch (error: unknown) {
      await safeRollback(connection);
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
