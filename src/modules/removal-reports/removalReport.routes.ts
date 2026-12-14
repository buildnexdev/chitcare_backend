/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the removal report routes for the removal reports.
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

/*
 * This function is used to define the applyDateRangeFilter type.
*/
const applyDateRangeFilter = (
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

const positionExpr = `CASE
  WHEN EXISTS (
    SELECT 1 FROM tblAuctionEntry ae
    WHERE ae.group_member_id = gm.group_member_id AND ae.status = 'Active'
  ) THEN 'PS'
  ELSE 'NPS'
END`;

/*
 * This function is used to define the monthLabel type.
*/
const monthLabel = (year: number, month: number) => {
  const names = [
    'JAN',
    'FEB',
    'MAR',
    'APR',
    'MAY',
    'JUN',
    'JUL',
    'AUG',
    'SEP',
    'OCT',
    'NOV',
    'DEC',
  ];
  return `${names[month - 1]} ${year}`;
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

    const removedParams: Array<string | number> = [];
    let removedSql = `SELECT r.removal_id, r.group_id, r.ticket_number, r.subscriber_name,
                             g.group_code, g.branch_id
                      FROM tblMemberRemoval r
                      INNER JOIN tblChitGroup g ON g.group_id = r.group_id
                      WHERE r.status = 'Active'`;
    if (branchId) {
      removedSql += ` AND r.branch_id = ?`;
      removedParams.push(branchId);
    }
    removedSql += ` ORDER BY r.removal_date DESC LIMIT 500`;
    const [removedMembers] = await pool.query<RowDataPacket[]>(removedSql, removedParams);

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
      removedMembers: removedMembers.map((row) => ({
        removalId: Number(row.removal_id),
        groupId: Number(row.group_id),
        groupCode: row.group_code,
        ticketNumber: row.ticket_number ?? '',
        subscriberName: row.subscriber_name ?? '',
        branchId: Number(row.branch_id),
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
      reportOrders: ['Group', 'Cancel Date', 'Subscriber Name', 'Enrol Date'],
    });
  })
);

router.get(
  '/member-list',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Group';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.removal_date'));

    let orderBy = `g.group_code ASC, r.ticket_number ASC`;
    const order = reportOrder.toLowerCase();
    if (order.includes('cancel')) orderBy = `r.removal_date ASC, ${orderBy}`;
    else if (order.includes('subscriber') || order.includes('name')) {
      orderBy = `COALESCE(r.subscriber_name, m.member_name) ASC, ${orderBy}`;
    } else if (order.includes('enrol')) orderBy = `r.enrollment_date ASC, ${orderBy}`;

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         r.ticket_number,
         r.enrollment_date,
         r.removal_date,
         COALESCE(r.subscriber_name, m.member_name) AS subscriber_name,
         a.agent_name,
         COALESCE(r.subscription_amount, 0) AS paid,
         r.authorized_by,
         r.reasons
       FROM tblMemberRemoval r
       INNER JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblAgent a ON a.agent_id = gm.agent_id
       ${where}
       ORDER BY ${orderBy}`,
      params
    );

    const data = rows.map((row) => ({
      groupName: row.group_code ?? '',
      chitNo: row.ticket_number ?? '',
      enrolDate: isoDate(row.enrollment_date),
      cancelDate: isoDate(row.removal_date),
      subscriberName: row.subscriber_name ?? '',
      agentName: row.agent_name ?? '',
      paid: num(row.paid),
      authorize: row.authorized_by ?? '',
      reason: row.reasons ?? '',
    }));

    const totals = { paid: data.reduce((s, r) => s + r.paid, 0) };

    if (!data.length) {
      sendNoData(response, { data, totals }, 'No removal members found');
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      filters: { branchId, dateRange, reportOrder },
    });
  })
);

router.get(
  '/reallotment-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE r.branch_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'r.reallotment_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.reallotment_date,
         r.removed_date,
         r.enrollment_date,
         g.group_code,
         r.ticket_number,
         COALESCE(r.subscriber_name, m.member_name) AS subscriber_name,
         a.agent_name
       FROM tblReallotment r
       INNER JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblAgent a ON a.agent_id = gm.agent_id
       ${where}
       ORDER BY r.reallotment_date ASC, g.group_code ASC, r.ticket_number ASC`,
      params
    );

    const data = rows.map((row) => ({
      reAllottedDate: isoDate(row.reallotment_date),
      cancelDate: isoDate(row.removed_date),
      enrolDate: isoDate(row.enrollment_date),
      groupName: row.group_code ?? '',
      chitNo: row.ticket_number ?? '',
      subscriberName: row.subscriber_name ?? '',
      agentName: row.agent_name || 'Direct',
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No reallotment records found');
      return;
    }

    sendSuccess(response, { data, filters: { branchId, dateRange } });
  })
);

router.get(
  '/member-account-copy',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = strOrNull(request.query.ticketNumber);
    const uptoDate = dateOrNull(request.query.date) ?? isoDate(new Date().toISOString());
    const allReceipts = String(request.query.allReceipts ?? '1') !== '0';
    const showAuction = String(request.query.auctionParticulars ?? '1') !== '0';
    const showDue = String(request.query.dueInformation ?? '1') !== '0';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!uptoDate) throw AppError.validation('Date is required.');

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id,
         gm.ticket_number,
         gm.enrollment_date,
         gm.address_text,
         m.member_name,
         m.member_code,
         a.agent_name,
         a.agent_code,
         g.group_id,
         g.group_code,
         g.group_start_date,
         g.group_end_date,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, 0) AS installments,
         COALESCE(gf.monthly_subscription_amount, gm.subscription_amount, 0) AS monthly_subscription,
         p.pso_number AS bye_law_no,
         COALESCE(p.pso_date, g.group_start_date) AS bye_law_date,
         gc.commencement_date,
         rem.removal_date,
         rem.authorized_by,
         rem.reasons,
         ${positionExpr} AS position
       FROM tblMemberRemoval rem
       INNER JOIN tblChitGroup g ON g.group_id = rem.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = COALESCE(
         rem.group_member_id,
         (
           SELECT gm2.group_member_id
           FROM tblChitGroupMember gm2
           WHERE gm2.group_id = rem.group_id
             AND gm2.ticket_number = rem.ticket_number
           LIMIT 1
         )
       )
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblAgent a ON a.agent_id = gm.agent_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
       WHERE rem.branch_id = ?
         AND rem.group_id = ?
         AND rem.ticket_number = ?
         AND rem.status = 'Active'
       ORDER BY rem.removal_id DESC
       LIMIT 1`,
      [branchId, groupId, ticketNumber]
    );

    if (!memberRows.length) {
      throw AppError.notFound('Removed member not found for the selected group/ticket.');
    }

    const member = memberRows[0];
    const groupMemberId = member.group_member_id ? Number(member.group_member_id) : null;

    const receipts: Array<Record<string, unknown>> = [];
    let paidUpTo = 0;
    let lpDate: string | null = null;

    if (groupMemberId) {
      const receiptParams: Array<string | number> = [groupMemberId];
      let receiptWhere = `WHERE r.group_member_id = ? AND r.status = 'Active'`;
      if (!allReceipts && uptoDate) {
        receiptWhere += ` AND r.receipt_date <= ?`;
        receiptParams.push(uptoDate);
      }

      const [receiptRows] = await pool.query<RowDataPacket[]>(
        `SELECT
           r.receipt_date,
           r.receipt_number,
           r.receipt_no,
           COALESCE(r.mode, r.payment_mode) AS mode,
           r.cheque_number,
           r.installment_from,
           r.installment_to,
           r.subscription_amount,
           r.discount,
           r.charges,
           r.penalty,
           r.incentive,
           r.receipt_amount,
           r.less_at_cr,
           r.net_due,
           r.reason,
           ae.dividend,
           ae.net_payable
         FROM tblReceipt r
         LEFT JOIN tblAuctionEntry ae
           ON ae.group_id = r.group_id
          AND ae.installment_no = r.installment_to
          AND ae.status = 'Active'
         ${receiptWhere}
         ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
        receiptParams
      );

      for (const row of receiptRows) {
        const monthTo = row.installment_to != null ? num(row.installment_to) : null;
        paidUpTo = Math.max(paidUpTo, monthTo ?? 0);
        const creditOrDue =
          num(row.less_at_cr) > 0 ? num(row.less_at_cr) : -num(row.net_due);
        receipts.push({
          date: isoDate(row.receipt_date),
          receiptNo: row.receipt_no || row.receipt_number,
          mode: row.mode ?? '',
          chequeNo: row.cheque_number ?? '',
          monthYear: monthTo ? `Inst ${monthTo}` : '',
          dividend: num(row.dividend),
          netPayable: num(row.net_payable),
          subAmt: num(row.subscription_amount),
          penInc: num(row.penalty) + num(row.incentive),
          others: num(row.charges),
          discount: num(row.discount),
          rectTotal: num(row.receipt_amount),
          creditOrDue,
          remarks: row.reason ?? '',
        });
      }

      const [lpRows] = await pool.query<RowDataPacket[]>(
        `SELECT MAX(receipt_date) AS lp_date
         FROM tblReceipt
         WHERE group_member_id = ? AND status = 'Active'`,
        [groupMemberId]
      );
      lpDate = isoDate(lpRows[0]?.lp_date);
    }

    const receiptTotals = receipts.reduce<{
      dividend: number;
      netPayable: number;
      subAmt: number;
      penInc: number;
      others: number;
      discount: number;
      rectTotal: number;
    }>(
      (acc, row) => ({
        dividend: acc.dividend + num(row.dividend),
        netPayable: acc.netPayable + num(row.netPayable),
        subAmt: acc.subAmt + num(row.subAmt),
        penInc: acc.penInc + num(row.penInc),
        others: acc.others + num(row.others),
        discount: acc.discount + num(row.discount),
        rectTotal: acc.rectTotal + num(row.rectTotal),
      }),
      {
        dividend: 0,
        netPayable: 0,
        subAmt: 0,
        penInc: 0,
        others: 0,
        discount: 0,
        rectTotal: 0,
      }
    );

    let dueSchedule: Array<Record<string, unknown>> = [];
    if (showDue) {
      const start = member.commencement_date || member.group_start_date;
      const duration = num(member.installments) || 0;
      const monthly = num(member.monthly_subscription);
      const [divRows] = await pool.query<RowDataPacket[]>(
        `SELECT installment_no, dividend
         FROM tblAuctionEntry
         WHERE group_id = ? AND status = 'Active'
         ORDER BY auction_entry_id ASC`,
        [groupId]
      );
      const dividendByInst = new Map<number, number>();
      for (const row of divRows) {
        dividendByInst.set(num(row.installment_no), num(row.dividend));
      }
      for (let inst = paidUpTo + 1; inst <= duration; inst += 1) {
        const dividend = dividendByInst.get(inst) ?? 0;
        let monthText = `Inst ${inst}`;
        if (start) {
          const d = new Date(String(start).slice(0, 10));
          d.setMonth(d.getMonth() + (inst - 1));
          monthText = monthLabel(d.getFullYear(), d.getMonth() + 1);
        }
        dueSchedule.push({
          installmentNo: inst,
          month: monthText,
          dividend,
          netDue: Math.max(monthly - dividend, 0),
        });
      }
    }

    const dueTotal = dueSchedule.reduce((s, row) => s + num(row.netDue), 0);

    let auctionParticulars = null;
    if (showAuction && groupMemberId) {
      const [auctionRows] = await pool.query<RowDataPacket[]>(
        `SELECT auction_date, chit_value, company_commission, dividend, bid_payable
         FROM tblAuctionEntry
         WHERE group_member_id = ? AND status = 'Active'
         ORDER BY auction_date DESC LIMIT 1`,
        [groupMemberId]
      );
      if (auctionRows.length) {
        const a = auctionRows[0];
        auctionParticulars = {
          dateOfAuction: isoDate(a.auction_date),
          chitAmount: num(a.chit_value),
          companyCommission: num(a.company_commission),
          dividendToMembers: num(a.dividend),
          bidPayable: num(a.bid_payable),
        };
      }
    }

    sendSuccess(response, {
      header: {
        subscriberName: member.member_name || '',
        address: member.address_text ?? '',
        agentName: member.agent_name ?? '',
        agentCode: member.agent_code ?? '',
        chitReference: `${member.group_code} / ${member.ticket_number}`,
        groupValue: num(member.chit_value),
        noOfInstallments: num(member.installments),
        byeLawNo: member.bye_law_no ?? '',
        byeLawDate: isoDate(member.bye_law_date),
        commencement: isoDate(member.commencement_date ?? member.group_start_date),
        closingDate: isoDate(member.group_end_date),
        enrolDate: isoDate(member.enrollment_date),
        lpDate,
        paidUpTo,
        position: member.position ?? 'NPS',
        cancelDate: isoDate(member.removal_date),
        authorizedBy: member.authorized_by ?? '',
        reason: member.reasons ?? '',
      },
      receipts,
      receiptTotals,
      dueSchedule,
      dueTotal,
      auctionParticulars,
      filters: {
        branchId,
        groupId,
        ticketNumber,
        date: uptoDate,
        allReceipts,
        auctionParticulars: showAuction,
        dueInformation: showDue,
      },
    });
  })
);

export default router;
