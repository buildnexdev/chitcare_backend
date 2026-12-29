/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the enrollment report routes for the enrollment reports.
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
const isoDate = (value: unknown) =>
  value ? String(value).slice(0, 10) : null;

const positionExpr = `CASE
  WHEN EXISTS (
    SELECT 1 FROM tblAuctionEntry ae
    WHERE ae.group_member_id = gm.group_member_id
      AND ae.status = 'Active'
  ) THEN 'PS'
  ELSE 'NPS'
END`;

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch
       ORDER BY branchName ASC`
    );

    const groupParams: Array<string | number> = [];
    let groupSql = `SELECT group_id, group_code, group_name, branch_id, chit_type, group_status
                    FROM tblChitGroup WHERE 1=1`;
    if (branchId) {
      groupSql += ` AND branch_id = ?`;
      groupParams.push(branchId);
    }
    groupSql += ` ORDER BY group_code ASC LIMIT 500`;
    const [groups] = await pool.query<RowDataPacket[]>(groupSql, groupParams);

    const agentParams: Array<string | number> = [];
    let agentSql = `SELECT
                      a.agent_id,
                      a.agent_code,
                      a.agent_name,
                      a.agent_type,
                      ba.branch_id
                    FROM tblAgent a
                    LEFT JOIN tblAgentBranchAssignment ba
                      ON ba.agent_id = a.agent_id AND ba.is_current = 1
                    WHERE a.agent_status = 'Active'`;
    if (branchId) {
      agentSql += ` AND ba.branch_id = ?`;
      agentParams.push(branchId);
    }
    agentSql += ` ORDER BY a.agent_name ASC LIMIT 500`;
    const [agents] = await pool.query<RowDataPacket[]>(agentSql, agentParams);

    const areaParams: Array<string | number> = [];
    let areaSql = `SELECT area_id, area_code, area_name, branch_id, city
                   FROM tblArea WHERE status = 'Active'`;
    if (branchId) {
      areaSql += ` AND branch_id = ?`;
      areaParams.push(branchId);
    }
    areaSql += ` ORDER BY area_name ASC LIMIT 500`;
    const [areas] = await pool.query<RowDataPacket[]>(areaSql, areaParams);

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
        chitType: row.chit_type,
        groupStatus: row.group_status,
      })),
      agents: agents.map((row) => ({
        agentId: Number(row.agent_id),
        agentCode: row.agent_code,
        agentName: row.agent_name,
        branchId: row.branch_id ? Number(row.branch_id) : null,
        agentType: row.agent_type,
      })),
      areas: areas.map((row) => ({
        areaId: Number(row.area_id),
        areaCode: row.area_code,
        areaName: row.area_name,
        branchId: Number(row.branch_id),
        city: row.city ?? null,
      })),
      reportOrders: ['Group', 'Chit Value', 'Bye Law Date'],
      reportChoices: ['Summary', 'Detail'],
      groupStatuses: ['All', 'Running', 'Closed', 'Draft'],
      groupChoices: ['Running', 'Closed', 'Both'],
      dateRanges: ['All', 'Current Month', 'Current Year', 'This Month', 'This Year'],
    });
  })
);

router.get(
  '/daily-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const reportDate = dateOrNull(request.query.date);
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Group';
    const reportChoice = strOrNull(request.query.reportChoice) ?? 'Summary';
    const groupStatus = strOrNull(request.query.groupStatus) ?? 'All';
    const otherBranch = String(request.query.otherBranchEnrollments ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!reportDate) throw AppError.validation('Date is required.');

    const orderBy =
      reportOrder === 'Chit Value'
        ? 'chit_value DESC, g.group_code ASC'
        : reportOrder === 'Bye Law Date'
          ? 'bye_law_date ASC, g.group_code ASC'
          : 'g.group_code ASC';

    const whereParams: Array<string | number> = [];
    let whereSql = `WHERE 1=1`;
    if (!otherBranch) {
      whereSql += ` AND g.branch_id = ?`;
      whereParams.push(branchId);
    }
    if (groupStatus && groupStatus !== 'All') {
      whereSql += ` AND g.group_status = ?`;
      whereParams.push(groupStatus);
    }

    const [dataRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id,
         g.group_code,
         g.group_name,
         g.group_status,
         g.number_of_members AS required_members,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(p.pso_date, g.group_start_date) AS bye_law_date,
         (
           SELECT COUNT(*)
           FROM tblChitGroupMember gm_prev
           WHERE gm_prev.group_id = g.group_id
             AND gm_prev.enrollment_date IS NOT NULL
             AND gm_prev.enrollment_date < ?
             AND COALESCE(gm_prev.member_status, '') <> 'Withdrawn'
         ) AS previous_enrol,
         (
           SELECT COUNT(*)
           FROM tblChitGroupMember gm_cur
           WHERE gm_cur.group_id = g.group_id
             AND gm_cur.enrollment_date = ?
             AND COALESCE(gm_cur.member_status, '') <> 'Withdrawn'
         ) AS current_enrol
       FROM tblChitGroup g
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       ${whereSql}
       ORDER BY ${orderBy}`,
      [reportDate, reportDate, ...whereParams]
    );

    const rowsMapped = dataRows.map((row) => {
      const required = num(row.required_members);
      const previous = num(row.previous_enrol);
      const current = num(row.current_enrol);
      const total = previous + current;
      return {
        groupId: Number(row.group_id),
        group: row.group_code,
        groupName: row.group_name,
        chitValue: num(row.chit_value),
        byeLawDate: isoDate(row.bye_law_date),
        requiredMembers: required,
        previousEnrol: previous,
        currentEnrol: current,
        totalEnrol: total,
        vacant: Math.max(required - total, 0),
        groupStatus: row.group_status,
      };
    });

    const filtered =
      reportChoice === 'Detail'
        ? rowsMapped.filter((row) => row.currentEnrol > 0)
        : rowsMapped;

    const totals = filtered.reduce(
      (acc, row) => ({
        chitValue: acc.chitValue + row.chitValue,
        requiredMembers: acc.requiredMembers + row.requiredMembers,
        previousEnrol: acc.previousEnrol + row.previousEnrol,
        currentEnrol: acc.currentEnrol + row.currentEnrol,
        totalEnrol: acc.totalEnrol + row.totalEnrol,
        vacant: acc.vacant + row.vacant,
      }),
      {
        chitValue: 0,
        requiredMembers: 0,
        previousEnrol: 0,
        currentEnrol: 0,
        totalEnrol: 0,
        vacant: 0,
      }
    );

    if (!filtered.length) {
      sendNoData(
        response,
        { data: [], totals, filters: { branchId, date: reportDate, reportOrder, reportChoice, groupStatus, otherBranch } },
        'No enrollment data found'
      );
      return;
    }

    sendSuccess(response, {
      data: filtered,
      totals,
      filters: { branchId, date: reportDate, reportOrder, reportChoice, groupStatus, otherBranch },
    });
  })
);

router.get(
  '/group-wise-members',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const agentType = strOrNull(request.query.agentType) ?? 'Business';
    const agentId = intOrNull(request.query.agentId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const addressPrint = String(request.query.addressPrint ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');

    const params: Array<string | number> = [branchId];
    let where = `WHERE g.branch_id = ? AND COALESCE(gm.member_status, '') <> 'Withdrawn'`;

    if (groupId) {
      where += ` AND g.group_id = ?`;
      params.push(groupId);
    }
    if (agentId) {
      where += ` AND gm.agent_id = ?`;
      params.push(agentId);
    }
    if (dateRange === 'This Month') {
      where += ` AND gm.enrollment_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`;
    } else if (dateRange === 'This Year') {
      where += ` AND gm.enrollment_date >= DATE_FORMAT(CURDATE(), '%Y-01-01')`;
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id,
         g.group_code,
         g.group_name,
         g.group_status,
         g.group_start_date,
         g.group_end_date,
         g.number_of_members,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, 0) AS installments,
         ga.auction_day,
         ga.auction_time,
         p.pso_number AS bye_law_no,
         COALESCE(p.pso_date, g.group_start_date) AS bye_law_date,
         gc.commencement_date
       FROM tblChitGroup g
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblChitGroupAuction ga ON ga.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
       WHERE g.branch_id = ?
         ${groupId ? 'AND g.group_id = ?' : ''}
       ORDER BY g.group_code ASC
       LIMIT 200`,
      groupId ? [branchId, groupId] : [branchId]
    );

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id,
         gm.group_id,
         g.group_code,
         g.group_name,
         gm.ticket_number,
         m.member_name,
         gm.enrollment_date,
         ag.agent_name,
         gm.address_text,
         ar.city AS city,
         ${positionExpr} AS position
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblAgent ag ON ag.agent_id = gm.agent_id
       LEFT JOIN tblArea ar ON ar.area_id = gm.area_id
       ${where}
       ORDER BY g.group_code ASC, gm.ticket_number ASC`,
      params
    );

    const groups = groupRows.map((row) => ({
      groupId: Number(row.group_id),
      groupName: row.group_code || row.group_name,
      chitAmt: num(row.chit_value),
      installments: num(row.installments),
      commencementDate: isoDate(row.commencement_date ?? row.group_start_date),
      auctionDay: row.auction_day ?? null,
      terminationDate: isoDate(row.group_end_date),
      auctionTime: row.auction_time ? String(row.auction_time).slice(0, 5) : null,
      byeLawDate: isoDate(row.bye_law_date),
      byeLawNo: row.bye_law_no ?? null,
      groupStatus: row.group_status,
    }));

    const members = memberRows.map((row, index) => ({
      sno: index + 1,
      groupId: Number(row.group_id),
      groupCode: row.group_code,
      chitNo: row.ticket_number ?? '',
      subscriberName: row.member_name ?? '',
      enrolDate: isoDate(row.enrollment_date),
      agentName: row.agent_name ?? '',
      position: row.position ?? 'NPS',
      address: addressPrint ? row.address_text ?? '' : undefined,
      city: row.city ?? null,
    }));

    // agentType kept for UI compatibility (Business / Collection)
    void agentType;

    if (!members.length) {
      sendNoData(
        response,
        { groups, members, reportDate: new Date().toISOString() },
        'No members found'
      );
      return;
    }

    sendSuccess(response, {
      groups,
      members,
      reportDate: new Date().toISOString(),
      filters: { branchId, groupId, agentType, agentId, dateRange, addressPrint },
    });
  })
);

router.get(
  '/member-account-copy',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = strOrNull(request.query.ticketNumber);
    const uptoDate = dateOrNull(request.query.uptoDate) ?? isoDate(new Date().toISOString());
    const allReceipts = String(request.query.allReceipts ?? '') === '1';
    const showGuarantor = String(request.query.guarantor ?? '1') !== '0';
    const showAuction = String(request.query.auctionParticulars ?? '1') !== '0';
    const showDue = String(request.query.dueInformation ?? '1') !== '0';
    const showPayment = String(request.query.paymentPosition ?? '1') !== '0';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id,
         gm.ticket_number,
         gm.enrollment_date,
         gm.subscription_amount,
         gm.address_text,
         m.member_id,
         m.member_name,
         m.father_husband_name,
         m.member_code,
         COALESCE(NULLIF(TRIM(gm.mobile_number), ''), m.mobile_number) AS mobile_number,
         a.agent_name,
         a.agent_code,
         g.group_id,
         g.group_code,
         g.group_name,
         g.group_start_date,
         g.group_end_date,
         g.chit_type,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, 0) AS installments,
         COALESCE(gf.monthly_subscription_amount, 0) AS monthly_subscription,
         p.pso_number AS bye_law_no,
         COALESCE(p.pso_date, g.group_start_date) AS bye_law_date,
         gc.commencement_date,
         gr.guarantor_name,
         gr.mobile_number AS guarantor_contact,
         ${positionExpr} AS position
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
       LEFT JOIN tblGuarantor gr ON gr.guarantor_id = gm.guarantor_id
       LEFT JOIN tblAgent a ON a.agent_id = gm.agent_id
       WHERE g.branch_id = ?
         AND g.group_id = ?
         AND gm.ticket_number = ?
       LIMIT 1`,
      [branchId, groupId, ticketNumber]
    );

    if (!memberRows.length) {
      throw AppError.notFound('Member enrollment not found for the selected group/ticket.');
    }

    const member = memberRows[0];
    const groupMemberId = Number(member.group_member_id);

    const receiptParams: Array<string | number> = [groupMemberId];
    let receiptWhere = `WHERE r.group_member_id = ? AND r.status = 'Active'`;
    if (!allReceipts && uptoDate) {
      receiptWhere += ` AND r.receipt_date <= ?`;
      receiptParams.push(uptoDate);
    }

    const viewMode = strOrNull(request.query.view) ?? 'receipt';
    const orderBy =
      viewMode === 'installment'
        ? 'COALESCE(r.installment_to, 0) ASC, r.receipt_date ASC, r.receipt_id ASC'
        : 'r.receipt_date ASC, r.receipt_id ASC';

    const [receiptRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_id,
         r.receipt_date,
         r.receipt_number,
         r.receipt_no,
         r.tr_no,
         r.tr_date,
         COALESCE(r.mode, r.payment_mode) AS mode,
         r.cheque_number,
         r.installment_from,
         r.installment_to,
         r.subscription_amount,
         r.discount,
         r.charges,
         r.receipt_amount,
         r.less_at_cr,
         r.net_due,
         r.reason,
         r.adjusted_from,
         r.adjusted_to,
         ae.dividend,
         ae.net_payable
       FROM tblReceipt r
       LEFT JOIN tblAuctionEntry ae
         ON ae.group_id = r.group_id
        AND ae.installment_no = r.installment_to
        AND ae.status = 'Active'
       ${receiptWhere}
       ORDER BY ${orderBy}`,
      receiptParams
    );

    const receipts = receiptRows.map((row) => {
      const subAmt = num(row.subscription_amount);
      const disc = num(row.discount);
      const charges = num(row.charges);
      const rectTotal = num(row.receipt_amount);
      const monthFrom = row.installment_from;
      const monthTo = row.installment_to;
      const monthYear =
        monthFrom && monthTo
          ? monthFrom === monthTo
            ? `Inst ${monthFrom}`
            : `Inst ${monthFrom}-${monthTo}`
          : '';
      const creditOrDue = num(row.less_at_cr) > 0 ? num(row.less_at_cr) : -num(row.net_due);
      const dividend = num(row.dividend);
      return {
        date: isoDate(row.receipt_date),
        receiptNo: row.receipt_no || row.receipt_number,
        trNo: row.tr_no ?? '',
        trDate: isoDate(row.tr_date),
        mode: row.mode ?? '',
        chequeNo: row.cheque_number ?? '',
        monthYear,
        installmentNo: monthTo != null ? num(monthTo) : null,
        dividend,
        netPayable: num(row.net_payable),
        instAmt: subAmt || rectTotal,
        subAmt,
        disc,
        charges,
        rectTotal,
        dividendCut: dividend,
        creditOrDue,
        remarks: row.reason ?? '',
        dSlipNo: '',
        dsDate: null as string | null,
      };
    });

    const paidUpTo = receiptRows.reduce(
      (max, row) => Math.max(max, num(row.installment_to)),
      0
    );
    const totalPaid = receipts.reduce((sum, row) => sum + row.rectTotal, 0);
    const balance = num(member.chit_value) - totalPaid;

    const [lpRows] = await pool.query<RowDataPacket[]>(
      `SELECT MAX(receipt_date) AS lp_date
       FROM tblReceipt
       WHERE group_member_id = ? AND status = 'Active'`,
      [groupMemberId]
    );

    let auctionParticulars = null;
    if (showAuction) {
      const [auctionRows] = await pool.query<RowDataPacket[]>(
        `SELECT
           auction_date,
           chit_value,
           company_commission,
           dividend,
           bid_payable,
           bid_amount,
           prized_subscriber_name
         FROM tblAuctionEntry
         WHERE group_member_id = ? AND status = 'Active'
         ORDER BY auction_date DESC
         LIMIT 1`,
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
          balanceAmount: num(a.bid_payable),
          paidAmount: num(a.bid_payable),
          paymentDate: null as string | null,
        };
      }
    }

    let dueInformation = null;
    if (showDue) {
      const nextInst = paidUpTo + 1;
      const [divRows] = await pool.query<RowDataPacket[]>(
        `SELECT dividend, net_payable
         FROM tblAuctionEntry
         WHERE group_id = ? AND installment_no = ? AND status = 'Active'
         ORDER BY auction_entry_id DESC
         LIMIT 1`,
        [groupId, nextInst]
      );
      const dividend = divRows.length ? num(divRows[0].dividend) : 0;
      const netDue = Math.max(num(member.monthly_subscription) - dividend, 0);
      dueInformation = {
        installmentNo: nextInst,
        month: uptoDate ? uptoDate.slice(0, 7) : null,
        dividend,
        netDue,
        lessAtCr: 0,
        penalty: 0,
        totalDue: netDue,
      };
    }

    let paymentPosition: Array<Record<string, unknown>> = [];
    if (showPayment) {
      const [payRows] = await pool.query<RowDataPacket[]>(
        `SELECT
           payment_date,
           payment_series,
           payment_no,
           paid_amt,
           amount,
           cheque_number,
           cheque_date,
           account_name
         FROM tblBidPayment
         WHERE group_member_id = ? AND status = 'Active'
         ORDER BY payment_date ASC`,
        [groupMemberId]
      );
      paymentPosition = payRows.map((row) => ({
        paymentDate: isoDate(row.payment_date),
        pymtSeries: row.payment_series,
        pymtNo: row.payment_no,
        pymtAmt: num(row.paid_amt || row.amount),
        chequeNo: row.cheque_number ?? '',
        issuedDate: isoDate(row.cheque_date),
        bankName: row.account_name ?? '',
      }));

      if (auctionParticulars && paymentPosition.length) {
        auctionParticulars.paymentDate = String(paymentPosition[0].paymentDate ?? null);
        auctionParticulars.paidAmount = num(paymentPosition[0].pymtAmt);
      }
    }

    const header = {
      subscriberName: member.member_name ?? '',
      fatherSpouseName: member.father_husband_name ?? '',
      address: member.address_text ?? '',
      memberCode: member.member_code ?? '',
      chitReference: `${member.group_code} / ${member.ticket_number}`,
      groupCode: member.group_code,
      ticketNumber: member.ticket_number,
      groupValue: num(member.chit_value),
      noOfInstallments: num(member.installments),
      byeLawNo: member.bye_law_no ?? '',
      byeLawDate: isoDate(member.bye_law_date),
      commencement: isoDate(member.commencement_date ?? member.group_start_date),
      closingDate: isoDate(member.group_end_date),
      balance,
      balanceSide: balance >= 0 ? 'Debit' : 'Credit',
      enrolDate: isoDate(member.enrollment_date),
      lpDate: isoDate(lpRows[0]?.lp_date),
      paidUpTo,
      position: member.position ?? 'NPS',
      chitType: member.chit_type,
      mobile: member.mobile_number ?? '',
      agentName: member.agent_name ?? '',
      agentCode: member.agent_code ?? '',
      paidAmount: totalPaid,
      amtToBePaid: totalPaid + Math.max(balance, 0),
      guarantor: showGuarantor
        ? {
            name: member.guarantor_name ?? '',
            contact: member.guarantor_contact ?? '',
          }
        : null,
    };

    sendSuccess(response, {
      header,
      receipts,
      dueInformation,
      auctionParticulars,
      paymentPosition,
      filters: { branchId, groupId, ticketNumber, uptoDate, allReceipts },
    });
  })
);

/*
 * This function is used to define the periodAccountCopy type.
*/
const periodAccountCopy = (chitType: 'Daily' | 'Weekly') =>
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = strOrNull(request.query.ticketNumber);
    const uptoDate = dateOrNull(request.query.uptoDate);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket number is required.');
    if (!uptoDate) throw AppError.validation('Upto date is required.');

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id,
         gm.ticket_number,
         m.member_name,
         g.group_code,
         g.chit_type
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       WHERE g.branch_id = ?
         AND g.group_id = ?
         AND gm.ticket_number = ?
       LIMIT 1`,
      [branchId, groupId, ticketNumber]
    );

    if (!memberRows.length) {
      throw AppError.notFound('Member enrollment not found.');
    }

    const member = memberRows[0];
    const actualType = String(member.chit_type ?? '');
    if (actualType && actualType.toLowerCase() !== chitType.toLowerCase()) {
      throw AppError.validation(
        `Selected member payment type is "${actualType || 'Unknown'}". Expected "${chitType}".`
      );
    }

    const groupMemberId = Number(member.group_member_id);

    const [receiptRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_id,
         r.receipt_date,
         r.receipt_number,
         r.receipt_no,
         r.subscriber_name,
         r.receipt_amount,
         r.subscription_amount,
         r.adjusted_from,
         r.adjusted_to,
         r.future_amount,
         r.discount
       FROM tblReceipt r
       WHERE r.group_member_id = ?
         AND r.status = 'Active'
         AND r.receipt_date <= ?
       ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
      [groupMemberId, uptoDate]
    );

    let running = 0;
    const rows = receiptRows.map((row, index) => {
      const collection = num(row.receipt_amount);
      const adjustment = num(row.discount) + num(row.future_amount);
      running += collection - adjustment;
      const adjustDetails =
        [row.adjusted_from, row.adjusted_to].filter(Boolean).join(' → ') || '';
      return {
        sno: index + 1,
        rectDate: isoDate(row.receipt_date),
        recNo: row.receipt_no || row.receipt_number,
        receiptName: row.subscriber_name || member.member_name || '',
        amountCollection: collection,
        amountAdjustment: adjustment,
        balanceAmount: running,
        adjustDetails,
      };
    });

    const totals = rows.reduce(
      (acc, row) => ({
        amountCollection: acc.amountCollection + row.amountCollection,
        amountAdjustment: acc.amountAdjustment + row.amountAdjustment,
      }),
      { amountCollection: 0, amountAdjustment: 0 }
    );

    if (!rows.length) {
      sendNoData(
        response,
        {
          header: {
            chitReference: `${member.group_code}-${member.ticket_number}`,
            subscriberName: member.member_name ?? '',
            chitType,
          },
          data: [],
          totals,
        },
        'No receipts found'
      );
      return;
    }

    sendSuccess(response, {
      header: {
        chitReference: `${member.group_code}-${member.ticket_number}`,
        subscriberName: member.member_name ?? '',
        chitType,
      },
      data: rows,
      totals,
      filters: { branchId, groupId, ticketNumber, uptoDate },
    });
  });

router.get('/daily-member-account-copy', periodAccountCopy('Daily'));
router.get('/weekly-member-account-copy', periodAccountCopy('Weekly'));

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

/*
 * This function is used to define the applyGroupChoice type.
*/
const applyGroupChoice = (where: string, groupChoice: string | null) => {
  if (groupChoice === 'Running') {
    return `${where} AND g.group_status IN ('Running', 'Active', 'Open')`;
  }
  if (groupChoice === 'Closed') {
    return `${where} AND g.group_status IN ('Closed', 'Completed', 'Terminated')`;
  }
  return where;
};

router.get(
  '/collection-agent-members',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const groupChoice = strOrNull(request.query.groupChoice) ?? 'Both';
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const addressPrint = String(request.query.addressPrint ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Collection agent is required.');

    let where = `WHERE g.branch_id = ?
                   AND gm.agent_id = ?
                   AND COALESCE(gm.member_status, '') <> 'Withdrawn'`;
    let params: Array<string | number> = [branchId, agentId];
    where = applyGroupChoice(where, groupChoice);
    ({ where, params } = applyDateRange(where, params, dateRange, 'gm.enrollment_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         gm.ticket_number,
         m.member_name,
         gm.enrollment_date,
         gm.address_text,
         ${positionExpr} AS position,
         COALESCE(ar.city, addr.city) AS city,
         ag.agent_name
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblAgent ag ON ag.agent_id = gm.agent_id
       LEFT JOIN tblArea ar ON ar.area_id = COALESCE(gm.area_id, m.area_id)
       LEFT JOIN tblMemberAddress addr
         ON addr.member_id = m.member_id AND addr.address_type = 'Home'
       ${where}
       ORDER BY g.group_code ASC, gm.ticket_number ASC`,
      params
    );

    const data = rows.map((row, index) => ({
      sno: index + 1,
      group: row.group_code,
      chitNumber: row.ticket_number ?? '',
      subscriberName: row.member_name ?? '',
      enrolDate: isoDate(row.enrollment_date),
      position: row.position === 'PS' ? 'PS' : '',
      city: row.city ?? '',
      agentName: row.agent_name ?? '',
      address: addressPrint ? row.address_text ?? '' : undefined,
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No members found for this collection agent');
      return;
    }

    sendSuccess(response, {
      data,
      filters: { branchId, agentId, groupChoice, dateRange, addressPrint },
    });
  })
);

router.get(
  '/transfer-members',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';

    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE t.branch_id = ? AND t.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRange(where, params, dateRange, 't.transfer_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         t.transfer_id,
         t.transfer_date,
         t.ticket_number,
         t.transferor_name,
         t.transferee_name,
         t.business_agent,
         t.collection_agent,
         g.group_code
       FROM tblMemberTransfer t
       LEFT JOIN tblChitGroup g ON g.group_id = t.group_id
       ${where}
       ORDER BY t.transfer_date DESC, t.transfer_id DESC`,
      params
    );

    const data = rows.map((row) => ({
      chitRef: `${row.group_code || ''}/${row.ticket_number || ''}`.replace(/^\/|\/$/g, ''),
      transferredFrom: row.transferor_name ?? '',
      oldAgent: row.business_agent ?? '',
      transferredTo: row.transferee_name ?? '',
      newAgent: row.collection_agent ?? '',
      date: isoDate(row.transfer_date),
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No transfer members found');
      return;
    }

    sendSuccess(response, { data, filters: { branchId, dateRange } });
  })
);

router.get(
  '/area-wise-members',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const areaId = intOrNull(request.query.areaId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const groupChoice = strOrNull(request.query.groupChoice) ?? 'Both';
    const addressPrint = String(request.query.addressPrint ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!areaId) throw AppError.validation('Area is required.');

    let where = `WHERE g.branch_id = ?
                   AND COALESCE(gm.area_id, m.area_id) = ?
                   AND COALESCE(gm.member_status, '') <> 'Withdrawn'`;
    let params: Array<string | number> = [branchId, areaId];
    where = applyGroupChoice(where, groupChoice);
    ({ where, params } = applyDateRange(where, params, dateRange, 'gm.enrollment_date'));

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_code,
         g.group_name,
         gm.ticket_number,
         m.member_name,
         gm.enrollment_date,
         gm.address_text,
         ${positionExpr} AS position
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       ${where}
       ORDER BY g.group_code ASC, gm.ticket_number ASC`,
      params
    );

    const data = rows.map((row, index) => ({
      sno: index + 1,
      groupName: row.group_code || row.group_name,
      chitNo: row.ticket_number ?? '',
      subName: row.member_name ?? '',
      enrolDate: isoDate(row.enrollment_date),
      position: row.position === 'PS' ? 'PS' : '',
      address: addressPrint ? row.address_text ?? '' : undefined,
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No members found for this area');
      return;
    }

    sendSuccess(response, {
      data,
      filters: { branchId, areaId, dateRange, groupChoice, addressPrint },
    });
  })
);

router.get(
  '/company-investment-vacant-chits',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const asOnDate = dateOrNull(request.query.date);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!asOnDate) throw AppError.validation('Date is required.');

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id,
         g.group_code,
         g.number_of_members,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, 0) AS duration,
         COALESCE(gf.monthly_subscription_amount, 0) AS monthly_inst
       FROM tblChitGroup g
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       WHERE g.branch_id = ?
         AND g.group_start_date <= ?
       ORDER BY g.group_code ASC`,
      [branchId, asOnDate]
    );

    const data = [];
    for (const group of groupRows) {
      const groupId = Number(group.group_id);
      const required = num(group.number_of_members) || 0;
      const monthly = num(group.monthly_inst);
      const chitValue = num(group.chit_value);
      const duration = num(group.duration);

      const [memberRows] = await pool.query<RowDataPacket[]>(
        `SELECT ticket_number, member_status, enrollment_date
         FROM tblChitGroupMember
         WHERE group_id = ?
           AND (enrollment_date IS NULL OR enrollment_date <= ?)`,
        [groupId, asOnDate]
      );

      const activeTickets = new Set<number>();
      const cancelledTickets = new Set<number>();
      for (const member of memberRows) {
        const ticket = Number(member.ticket_number);
        if (!Number.isInteger(ticket) || ticket < 1) continue;
        const status = String(member.member_status ?? '').toLowerCase();
        if (status === 'withdrawn' || status === 'cancelled' || status === 'removed') {
          cancelledTickets.add(ticket);
        } else {
          activeTickets.add(ticket);
        }
      }

      const vacantDirect: number[] = [];
      for (let i = 1; i <= required; i += 1) {
        if (!activeTickets.has(i) && !cancelledTickets.has(i)) vacantDirect.push(i);
      }
      const vacantCancelled = Array.from(cancelledTickets).sort((a, b) => a - b);
      const totalVacant = vacantDirect.length + vacantCancelled.length;
      if (totalVacant === 0) continue;

      const [ciRows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(MAX(installment_no), 0) AS current_inst
         FROM tblAuctionEntry
         WHERE group_id = ? AND status = 'Active' AND auction_date <= ?`,
        [groupId, asOnDate]
      );
      let currentInst = num(ciRows[0]?.current_inst);
      if (!currentInst) {
        const [paidRows] = await pool.query<RowDataPacket[]>(
          `SELECT COALESCE(MAX(installment_to), 0) AS paid_upto
           FROM tblReceipt
           WHERE group_id = ? AND status = 'Active' AND receipt_date <= ?`,
          [groupId, asOnDate]
        );
        currentInst = num(paidRows[0]?.paid_upto) || 1;
      }

      const [auctionRows] = await pool.query<RowDataPacket[]>(
        `SELECT dividend, bid_amount, bid_payable
         FROM tblAuctionEntry
         WHERE group_id = ? AND status = 'Active' AND auction_date <= ?
         ORDER BY auction_date DESC, auction_entry_id DESC
         LIMIT 1`,
        [groupId, asOnDate]
      );

      const investOnEach = monthly * currentInst;
      data.push({
        chitGroup: group.group_code,
        currentInstallment: currentInst,
        vacantDirect: vacantDirect.join(','),
        memDirect: vacantDirect.length,
        vacantCancelled: vacantCancelled.join(','),
        memCancelled: vacantCancelled.length,
        total: totalVacant,
        chitValue: `${chitValue}/${duration || 0}`,
        chitValueAmount: chitValue,
        duration,
        monthlyInst: monthly,
        investOnEach,
        totalInvestment: investOnEach * totalVacant,
        dividend: auctionRows.length ? num(auctionRows[0].dividend) : 0,
        bidAmt: auctionRows.length
          ? num(auctionRows[0].bid_amount || auctionRows[0].bid_payable)
          : 0,
      });
    }

    const totals = data.reduce(
      (acc, row) => ({
        memDirect: acc.memDirect + row.memDirect,
        memCancelled: acc.memCancelled + row.memCancelled,
        total: acc.total + row.total,
        totalInvestment: acc.totalInvestment + row.totalInvestment,
        dividend: acc.dividend + row.dividend,
        bidAmt: acc.bidAmt + row.bidAmt,
      }),
      { memDirect: 0, memCancelled: 0, total: 0, totalInvestment: 0, dividend: 0, bidAmt: 0 }
    );

    if (!data.length) {
      sendNoData(
        response,
        { data, totals, asOnDate },
        'No vacant chit investment found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      asOnDate,
      filters: { branchId, date: asOnDate },
    });
  })
);

export default router;
