/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the auction report routes for the auction reports.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/*
 * This function is used to define the strOrNull type.
*/
const strOrNull = (value: unknown) => {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text : null;
};

/*
 * This function is used to define the dateOrNull type.
*/
const dateOrNull = (value: unknown) => {
  const text = strOrNull(value);
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text;
  const m = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
};

/*
 * This function is used to define the num type.
*/
const num = (value: unknown) => Number(value ?? 0);

/*
 * This function is used to define the isoDate type.
*/
const isoDate = (value: unknown) => (value ? String(value).slice(0, 10) : null);

const monthNameToNumber: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

/*
 * This function is used to define the applyDateRange type.
*/
const applyDateRange = (
  where: string,
  params: Array<string | number>,
  dateRange: string | null,
  column: string
) => {
  const range = (dateRange ?? 'All').toLowerCase();
  if (range === 'current month' || range === 'this month') {
    return {
      where: `${where} AND ${column} >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`,
      params,
    };
  }
  if (range === 'current year' || range === 'this year') {
    return {
      where: `${where} AND ${column} >= DATE_FORMAT(CURDATE(), '%Y-01-01')`,
      params,
    };
  }
  return { where, params };
};

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );

    const groupParams: Array<string | number> = [];
    let groupSql = `SELECT group_id, group_code, group_name, branch_id
                    FROM tblChitGroup WHERE 1=1`;
    if (branchId) {
      groupSql += ` AND branch_id = ?`;
      groupParams.push(branchId);
    }
    groupSql += ` ORDER BY group_code ASC LIMIT 500`;
    const [groups] = await pool.query<RowDataPacket[]>(groupSql, groupParams);

    const currentYear = new Date().getFullYear();
    const years = Array.from({ length: 15 }, (_, i) => String(currentYear - i));

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
      })),
      groups: groups.map((row) => ({
        groupId: Number(row.group_id),
        groupCode: row.group_code,
        groupName: row.group_name,
        branchId: Number(row.branch_id),
      })),
      months: [
        'January',
        'February',
        'March',
        'April',
        'May',
        'June',
        'July',
        'August',
        'September',
        'October',
        'November',
        'December',
      ],
      years,
      reportOrders: ['Chit Amount', 'Group Name', 'Auction Date'],
      dateRanges: ['All', 'Current Month', 'Current Year'],
      weekDays: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      weekNos: ['1', '2', '3', '4', '5'],
    });
  })
);

router.get(
  '/dividend-list',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const monthName = strOrNull(request.query.month) ?? 'January';
    const year = Number(request.query.year) || new Date().getFullYear();
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Chit Amount';
    const monthNo = monthNameToNumber[monthName.toLowerCase()] ?? 1;

    if (!branchId) throw AppError.validation('Branch is required.');

    const orderBy =
      reportOrder === 'Group Name'
        ? 'g.group_code ASC'
        : reportOrder === 'Auction Date'
          ? 'ae.auction_date ASC, g.group_code ASC'
          : 'ae.chit_value DESC, g.group_code ASC';

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         ae.installment_no,
         ae.auction_no,
         ae.chit_value,
         ae.subscription_amount,
         ae.dividend,
         ae.net_payable,
         ae.bid_amount,
         ae.auction_date,
         ae.auction_entry_id,
         ga.auction_time,
         gf.monthly_subscription_amount
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupAuction ga ON ga.group_id = g.group_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       WHERE ae.branch_id = ?
         AND ae.status = 'Active'
         AND MONTH(ae.auction_date) = ?
         AND YEAR(ae.auction_date) = ?
       ORDER BY ${orderBy}`,
      [branchId, monthNo, year]
    );

    const data = rows.map((row, index) => {
      const chitAmt = num(row.chit_value);
      const grossInst = num(row.subscription_amount) || num(row.monthly_subscription_amount);
      const instDvnd = num(row.dividend);
      const runIns = num(row.installment_no) || num(row.auction_no);
      return {
        sno: index + 1,
        groupName: row.group_code,
        runIns,
        chitAmt,
        grossInst,
        instDvnd,
        netAmount: num(row.net_payable) || Math.max(grossInst - instDvnd, 0),
        currentBid: num(row.bid_amount),
        cumDividend: instDvnd * runIns,
        cumSubscription: grossInst * runIns,
        auctionTime: row.auction_date
          ? `${isoDate(row.auction_date)?.split('-').reverse().join('/')}${
              row.auction_time ? ` - ${String(row.auction_time).slice(0, 5)}` : ''
            }`
          : '',
      };
    });

    if (!data.length) {
      sendNoData(response, { data }, 'No dividend records found');
      return;
    }

    sendSuccess(response, {
      data,
      filters: { branchId, month: monthName, year, reportOrder },
    });
  })
);

router.get(
  '/bid-register-2',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE ae.branch_id = ? AND ae.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    if (groupId) {
      where += ` AND ae.group_id = ?`;
      params.push(groupId);
    }
    ({ where, params } = applyDateRange(where, params, dateRange, 'ae.auction_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ae.auction_no,
         ae.installment_no,
         ae.auction_date,
         ae.bid_amount,
         ae.bid_payable,
         ae.ticket_number,
         ae.prized_subscriber_name,
         ae.bidder_name,
         g.group_code,
         m.member_name
       FROM tblAuctionEntry ae
       LEFT JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY ae.auction_date ASC, ae.auction_no ASC`,
      params
    );

    const data = rows.map((row, index) => ({
      sno: index + 1,
      auctionNo: num(row.auction_no),
      subscriberName:
        row.prized_subscriber_name || row.member_name || row.bidder_name || '',
      chitReference: [row.group_code, row.ticket_number].filter(Boolean).join(' '),
      runInst: num(row.installment_no) || num(row.auction_no),
      auctionDate: isoDate(row.auction_date),
      bidAmt: num(row.bid_amount),
      bidPayable: num(row.bid_payable),
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No bid register records found');
      return;
    }

    sendSuccess(response, { data, filters: { branchId, groupId, dateRange } });
  })
);

router.get(
  '/sb-list',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const monthName = strOrNull(request.query.month);
    const year = request.query.year ? Number(request.query.year) : null;
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Chit Amount';
    const auctionDateFilter = dateOrNull(request.query.auctionDate);

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE ae.branch_id = ?
                   AND ae.status = 'Active'
                   AND NOT EXISTS (
                     SELECT 1 FROM tblBidPayment bp
                     WHERE bp.auction_entry_id = ae.auction_entry_id
                       AND bp.status = 'Active'
                       AND COALESCE(bp.paid_amt, bp.amount, 0) > 0
                   )`;
    const params: Array<string | number> = [branchId];

    if (auctionDateFilter) {
      where += ` AND ae.auction_date = ?`;
      params.push(auctionDateFilter);
    } else if (monthName && year) {
      const monthNo = monthNameToNumber[monthName.toLowerCase()] ?? 1;
      where += ` AND MONTH(ae.auction_date) = ? AND YEAR(ae.auction_date) = ?`;
      params.push(monthNo, year);
    }

    const orderBy =
      reportOrder === 'Group Name'
        ? 'g.group_code ASC'
        : reportOrder === 'Auction Date'
          ? 'ae.auction_date ASC'
          : 'ae.chit_value DESC';

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         ae.ticket_number,
         ae.chit_value,
         ae.auction_no,
         ae.installment_no,
         ae.bid_amount,
         ae.dividend,
         ae.auction_date,
         ae.prized_subscriber_name,
         ae.bidder_name,
         ga.auction_day,
         ga.auction_time,
         p.pso_number AS bye_law_no,
         gc.commencement_date,
         g.group_start_date,
         m.member_name
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupAuction ga ON ga.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY ${orderBy}, g.group_code ASC`,
      params
    );

    const data = rows.map((row, index) => ({
      sno: index + 1,
      chitRef: [row.group_code, row.ticket_number].filter(Boolean).join('/'),
      chitAmount: num(row.chit_value),
      auctionDay: row.auction_day ?? '',
      aucTime: row.auction_time
        ? String(row.auction_time).slice(0, 5)
        : '',
      aucNo: num(row.auction_no),
      bidAmount: num(row.bid_amount),
      subscriberName:
        row.prized_subscriber_name || row.member_name || row.bidder_name || '',
      commDate: isoDate(row.commencement_date ?? row.group_start_date),
      byeLawNo: row.bye_law_no ?? '',
      instNo: num(row.installment_no) || num(row.auction_no),
      dividend: num(row.dividend),
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No successful bidders pending payment');
      return;
    }

    sendSuccess(response, {
      data,
      filters: { branchId, month: monthName, year, reportOrder, auctionDate: auctionDateFilter },
    });
  })
);

router.get(
  '/guarantors-list',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const groupCode = strOrNull(request.query.groupCode);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId && !groupCode) throw AppError.validation('Group is required.');

    const params: Array<string | number> = [branchId];
    let where = `WHERE g.branch_id = ?`;
    if (groupId) {
      where += ` AND g.group_id = ?`;
      params.push(groupId);
    } else if (groupCode) {
      where += ` AND g.group_code = ?`;
      params.push(groupCode);
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT g.group_id, g.group_code, b.branchName AS branch_name
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       ${where}
       LIMIT 1`,
      params
    );

    if (!groupRows.length) throw AppError.notFound('Group not found.');

    const group = groupRows[0];
    const resolvedGroupId = Number(group.group_id);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.ticket_number,
         m.member_name,
         gr.guarantor_name,
         CONCAT_WS(', ',
           NULLIF(ga.address_line1, ''),
           NULLIF(ga.address_line2, ''),
           NULLIF(ga.city, ''),
           NULLIF(ga.district, ''),
           NULLIF(ga.state, ''),
           NULLIF(ga.pincode, '')
         ) AS guarantor_address
       FROM tblChitGroupMember gm
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblGuarantorMemberMapping gmm
         ON gmm.chit_group_id = gm.group_id
        AND gmm.member_id = gm.member_id
        AND (gmm.ticket_number IS NULL OR gmm.ticket_number = gm.ticket_number)
       LEFT JOIN tblGuarantor gr
         ON gr.guarantor_id = COALESCE(gmm.guarantor_id, gm.guarantor_id)
       LEFT JOIN tblGuarantorAddress ga ON ga.guarantor_id = gr.guarantor_id
       WHERE gm.group_id = ?
         AND COALESCE(gm.member_status, '') <> 'Withdrawn'
       ORDER BY gm.ticket_number ASC, gr.guarantor_name ASC`,
      [resolvedGroupId]
    );

    const byTicket = new Map<
      string,
      {
        ticketNo: string;
        subscriberName: string;
        guarantors: string[];
        addresses: string[];
      }
    >();

    for (const row of rows) {
      const key = String(row.ticket_number ?? '');
      let entry = byTicket.get(key);
      if (!entry) {
        entry = {
          ticketNo: key,
          subscriberName: row.member_name ?? '',
          guarantors: [],
          addresses: [],
        };
        byTicket.set(key, entry);
      }
      if (row.guarantor_name) {
        entry.guarantors.push(String(row.guarantor_name));
        entry.addresses.push(String(row.guarantor_address ?? ''));
      }
    }

    const data = Array.from(byTicket.values()).map((entry) => ({
      ticketNo: entry.ticketNo,
      subscriberName: entry.subscriberName,
      guarantors: entry.guarantors.map((name, i) => `${i + 1}. ${name}`),
      addresses: entry.addresses,
      guarantorText: entry.guarantors.map((name, i) => `${i + 1}. ${name}`).join('\n'),
      addressText: entry.addresses.join('\n'),
    }));

    if (!data.length) {
      sendNoData(
        response,
        {
          header: {
            town: group.branch_name,
            group: group.group_code,
            date: new Date().toISOString().slice(0, 10),
          },
          data,
        },
        'No guarantors found'
      );
      return;
    }

    sendSuccess(response, {
      header: {
        town: group.branch_name,
        group: group.group_code,
        date: new Date().toISOString().slice(0, 10),
      },
      data,
      filters: { branchId, groupId: resolvedGroupId },
    });
  })
);

router.get(
  '/group-wise-dividend-2',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE ae.branch_id = ? AND ae.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    if (groupId) {
      where += ` AND ae.group_id = ?`;
      params.push(groupId);
    }
    ({ where, params } = applyDateRange(where, params, dateRange, 'ae.auction_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ae.auction_date,
         ae.auction_no,
         ae.ticket_number,
         ae.chit_value,
         ae.bid_amount,
         ae.company_commission,
         ae.dividend,
         ae.prized_subscriber_name,
         ae.bidder_name,
         g.group_code,
         m.member_name
       FROM tblAuctionEntry ae
       LEFT JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY ae.auction_date ASC, g.group_code ASC, ae.auction_no ASC`,
      params
    );

    const data = rows.map((row) => ({
      date: isoDate(row.auction_date),
      acnNo: num(row.auction_no),
      custName: row.prized_subscriber_name || row.member_name || row.bidder_name || '',
      group: row.group_code ?? '',
      tktNo: row.ticket_number ?? '',
      chitAmt: num(row.chit_value),
      auctionAmt: num(row.bid_amount),
      commission: num(row.company_commission),
      dividend: num(row.dividend),
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No group wise dividend records found');
      return;
    }

    sendSuccess(response, { data, filters: { branchId, groupId, dateRange } });
  })
);

router.get(
  '/auction-chart',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const reportDate = dateOrNull(request.query.date);
    const auctionDay = strOrNull(request.query.auctionDay);
    const weekNo = intOrNull(request.query.weekNo);

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE g.branch_id = ?`;
    const params: Array<string | number> = [branchId];

    if (auctionDay) {
      where += ` AND LOWER(ga.auction_day) LIKE ?`;
      params.push(`%${auctionDay.toLowerCase()}%`);
    }

    // Groups with auction schedule; attach latest/next auction info
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id,
         g.group_code,
         g.number_of_members,
         COALESCE(gf.total_chit_value, 0) AS chit_amount,
         COALESCE(gf.monthly_subscription_amount, 0) AS inst_amt,
         ga.auction_day,
         ga.auction_time,
         (
           SELECT ae.auction_no
           FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active'
           ORDER BY ae.auction_date DESC, ae.auction_entry_id DESC
           LIMIT 1
         ) AS auc_no,
         (
           SELECT ae.bid_amount
           FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active'
           ORDER BY ae.auction_date DESC, ae.auction_entry_id DESC
           LIMIT 1
         ) AS lm_bid,
         (
           SELECT ae.bid_amount
           FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active'
             ${reportDate ? 'AND ae.auction_date = ?' : ''}
           ORDER BY ae.auction_date DESC, ae.auction_entry_id DESC
           LIMIT 1
         ) AS cm_bid,
         (
           SELECT COALESCE(ae.prized_subscriber_name, ae.bidder_name, '')
           FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active'
           ORDER BY ae.auction_date DESC, ae.auction_entry_id DESC
           LIMIT 1
         ) AS s_bidder,
         (
           SELECT ae.dividend
           FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active'
           ORDER BY ae.auction_date DESC, ae.auction_entry_id DESC
           LIMIT 1
         ) AS dividend
       FROM tblChitGroup g
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblChitGroupAuction ga ON ga.group_id = g.group_id
       ${where}
       ORDER BY g.group_code ASC`,
      reportDate ? [reportDate, ...params] : params
    );

    // weekNo kept for UI compatibility (legacy filter)
    void weekNo;

    const data = [];
    for (const [index, row] of rows.entries()) {
      const groupId = Number(row.group_id);
      const required = num(row.number_of_members);
      const [memberRows] = await pool.query<RowDataPacket[]>(
        `SELECT ticket_number
         FROM tblChitGroupMember
         WHERE group_id = ?
           AND COALESCE(member_status, '') <> 'Withdrawn'
           AND NOT EXISTS (
             SELECT 1 FROM tblAuctionEntry ae
             WHERE ae.group_member_id = tblChitGroupMember.group_member_id
               AND ae.status = 'Active'
           )
         ORDER BY CAST(ticket_number AS UNSIGNED) ASC, ticket_number ASC`,
        [groupId]
      );
      const eligible = memberRows
        .map((m) => m.ticket_number)
        .filter(Boolean)
        .join(', ');

      data.push({
        sno: index + 1,
        groupName: row.group_code,
        chitAmount: num(row.chit_amount),
        auctionTime: row.auction_time ? String(row.auction_time).slice(0, 5) : '',
        aucNo: num(row.auc_no),
        lmBid: num(row.lm_bid),
        eligibleMembers: eligible || Array.from({ length: required }, (_, i) => i + 1).join(', '),
        cmBid: num(row.cm_bid),
        sBidder: row.s_bidder ?? '',
        dividend: num(row.dividend),
        instAmt: num(row.inst_amt),
        remarks: '',
      });
    }

    const totals = data.reduce(
      (acc, row) => ({
        chitAmount: acc.chitAmount + row.chitAmount,
        lmBid: acc.lmBid + row.lmBid,
        cmBid: acc.cmBid + row.cmBid,
        dividend: acc.dividend + row.dividend,
        instAmt: acc.instAmt + row.instAmt,
      }),
      { chitAmount: 0, lmBid: 0, cmBid: 0, dividend: 0, instAmt: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No auction chart records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, date: reportDate, auctionDay, weekNo },
    });
  })
);

router.get(
  '/fdr-release-statement',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const groupCode = strOrNull(request.query.groupCode);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId && !groupCode) throw AppError.validation('Group is required.');

    const params: Array<string | number> = [branchId];
    let where = `WHERE ae.branch_id = ? AND ae.status = 'Active'`;
    if (groupId) {
      where += ` AND ae.group_id = ?`;
      params.push(groupId);
    } else if (groupCode) {
      where += ` AND g.group_code = ?`;
      params.push(groupCode);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ae.auction_date,
         ae.auction_no,
         ae.ticket_number,
         ae.bid_amount,
         ae.bid_payable,
         ae.prized_subscriber_name,
         ae.bidder_name,
         ae.minutes_filing_date,
         g.group_code,
         m.member_name,
         bp.cheque_number,
         bp.cheque_date,
         bp.account_name AS bank_name,
         f.maturity_date AS fdr_maturity_date
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblBidPayment bp
         ON bp.auction_entry_id = ae.auction_entry_id AND bp.status = 'Active'
       LEFT JOIN tblFdr f ON f.group_id = ae.group_id AND f.fdr_status IN ('Active', 'Released', 'Matured')
       ${where}
       ORDER BY ae.auction_date ASC, ae.auction_no ASC`,
      params
    );

    const data = rows.map((row) => ({
      auctionDate: isoDate(row.auction_date),
      auctionNo: num(row.auction_no),
      subscriberName:
        row.prized_subscriber_name || row.member_name || row.bidder_name || '',
      chitNo: row.ticket_number ?? '',
      bidAmount: num(row.bid_amount),
      bidPayable: num(row.bid_payable),
      chequeNumber: row.cheque_number ?? '',
      chequeDate: isoDate(row.cheque_date),
      bank: row.bank_name ?? '',
      mfDate: isoDate(row.minutes_filing_date ?? row.fdr_maturity_date),
    }));

    const totals = data.reduce(
      (acc, row) => ({
        bidAmount: acc.bidAmount + row.bidAmount,
        bidPayable: acc.bidPayable + row.bidPayable,
      }),
      { bidAmount: 0, bidPayable: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No FDR release records found');
      return;
    }

    sendSuccess(response, { data, totals, filters: { branchId, groupId, groupCode } });
  })
);

router.get(
  '/minutes-filling-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const monthName = strOrNull(request.query.month) ?? 'February';
    const year = Number(request.query.year) || new Date().getFullYear();
    const monthNo = monthNameToNumber[monthName.toLowerCase()] ?? 2;

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE ae.branch_id = ?
                   AND ae.status = 'Active'
                   AND MONTH(COALESCE(ae.minutes_filing_date, ae.auction_date)) = ?
                   AND YEAR(COALESCE(ae.minutes_filing_date, ae.auction_date)) = ?`;
    const params: Array<string | number> = [branchId, monthNo, year];
    if (groupId) {
      where += ` AND ae.group_id = ?`;
      params.push(groupId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         p.pso_number AS bye_law_no,
         ae.auction_no,
         ae.ticket_number,
         ae.auction_date,
         ae.chit_value,
         ae.bid_amount,
         ae.bid_payable,
         ae.prized_subscriber_name,
         ae.bidder_name,
         m.member_name
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY g.group_code ASC, ae.auction_no ASC`,
      params
    );

    const data = rows.map((row) => ({
      groupName: row.group_code,
      blawNo: row.bye_law_no ?? '',
      acnNo: num(row.auction_no),
      chitNo: row.ticket_number ?? '',
      subName: row.prized_subscriber_name || row.member_name || row.bidder_name || '',
      acnDate: isoDate(row.auction_date),
      chitAmount: num(row.chit_value),
      bidAmt: num(row.bid_amount),
      bidPayable: num(row.bid_payable),
    }));

    const totals = data.reduce(
      (acc, row) => ({
        chitAmount: acc.chitAmount + row.chitAmount,
        bidAmt: acc.bidAmt + row.bidAmt,
        bidPayable: acc.bidPayable + row.bidPayable,
      }),
      { chitAmount: 0, bidAmt: 0, bidPayable: 0 }
    );

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No minutes filling records found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, groupId, month: monthName, year },
    });
  })
);

export default router;
