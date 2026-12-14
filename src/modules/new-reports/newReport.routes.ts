/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the new report routes for the new reports.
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

const modeExpr = `UPPER(COALESCE(r.mode, r.payment_mode, ''))`;

/*
 * This function is used to define the isCashMode type.
*/
const isCashMode = (mode: string) =>
  !mode ||
  mode.includes('CASH') ||
  mode === 'C' ||
  mode.includes('RTGS') ||
  mode.includes('NEFT') ||
  mode.includes('UPI') ||
  mode.includes('ONLINE');

/*
 * This function is used to define the isChequeMode type.
*/
const isChequeMode = (mode: string) =>
  mode.includes('CHEQUE') || mode.includes('DD') || mode.includes('DEMAND');

const positionExpr = `CASE
  WHEN EXISTS (
    SELECT 1 FROM tblAuctionEntry ae
    WHERE ae.group_member_id = gm.group_member_id AND ae.status = 'Active'
  ) THEN 'PS'
  ELSE 'NPS'
END`;

/*
 * This function is used to define the runningInstForDate type.
*/
const runningInstForDate = (commencement: string | null, asOnDate: string, duration: number) => {
  if (!commencement) return 1;
  const start = new Date(commencement);
  const asOn = new Date(asOnDate);
  const months =
    (asOn.getFullYear() - start.getFullYear()) * 12 + (asOn.getMonth() - start.getMonth()) + 1;
  return Math.max(1, Math.min(duration || months, months));
};

/*
 * This function is used to define the applyDateRangeFilter type.
*/
const applyDateRangeFilter = (
  where: string,
  params: Array<string | number>,
  dateRange: string | null,
  column: string,
  fromDate?: string | null,
  toDate?: string | null
) => {
  if (fromDate && toDate) {
    return {
      where: `${where} AND ${column} BETWEEN ? AND ?`,
      params: [...params, fromDate, toDate],
    };
  }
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

/*
 * This function is used to define the loadCompany type.
*/
const loadCompany = async () => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT company_name, company_address, phone_number
     FROM tblCompanySettings ORDER BY company_setting_id ASC LIMIT 1`
  );
  const row = rows[0];
  return {
    companyName: row?.company_name || 'CHIT FUND PVT. LTD',
    companyAddress: row?.company_address || '',
    phoneNumber: row?.phone_number || '',
  };
};

/*
 * This function is used to define the loadBranchName type.
*/
const loadBranchName = async (branchId: number | null) => {
  if (!branchId) return 'Branch';
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT branchName FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  return rows[0]?.branchName || 'Branch';
};

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);

    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );

    const agentParams: Array<string | number> = [];
    let agentSql = `SELECT DISTINCT a.agent_id, a.agent_code, a.agent_name
                    FROM tblAgent a
                    INNER JOIN tblAgentBranchAssignment ba
                      ON ba.agent_id = a.agent_id AND ba.is_current = 1
                         AND ba.collection_responsibility = 1
                    WHERE a.agent_status = 'Active'`;
    if (branchId) {
      agentSql += ` AND ba.branch_id = ?`;
      agentParams.push(branchId);
    }
    agentSql += ` ORDER BY a.agent_name ASC LIMIT 500`;
    const [agents] = await pool.query<RowDataPacket[]>(agentSql, agentParams);

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
      })),
      agents: agents.map((row) => ({
        agentId: Number(row.agent_id),
        agentCode: row.agent_code,
        agentName: row.agent_name,
      })),
      dateRanges: ['All', 'Current Month', 'Current Year'],
      collectionModes: ['ALL', 'Cash', 'Cheque', 'RTGS/NEFT'],
      groupStatuses: ['Running', 'Closed', 'Both'],
      personTypes: ['Member', 'Agent', 'Guarantor', 'Staff'],
      reportOrders: ['Receipts', 'Subscriber', 'Chit Ref', 'Tr No'],
    });
  })
);

router.get(
  '/member-wise-outstanding',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const memberId = intOrNull(request.query.memberId);
    const memberName = strOrNull(request.query.memberName);
    const groupStatus = strOrNull(request.query.groupStatus) ?? 'Both';
    const asOnDate = dateOrNull(request.query.asOnDate) ?? new Date().toISOString().slice(0, 10);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!memberId && !memberName) throw AppError.validation('Member name or id is required.');

    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const memberParams: Array<string | number> = [];
    let memberWhere = `WHERE m.status = 'Active'`;
    if (memberId) {
      memberWhere += ` AND m.member_id = ?`;
      memberParams.push(memberId);
    } else if (memberName) {
      memberWhere += ` AND m.member_name LIKE ?`;
      memberParams.push(`%${memberName}%`);
    }

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT m.member_id, m.member_name, m.member_code,
              COALESCE(ma.address_line1, '') AS address_line1,
              COALESCE(ma.city, '') AS city
       FROM tblMember m
       LEFT JOIN tblMemberAddress ma ON ma.member_id = m.member_id AND ma.address_type = 'Present'
       ${memberWhere}
       ORDER BY m.member_name ASC
       LIMIT 5`,
      memberParams
    );

    if (!memberRows.length) {
      sendNoData(
        response,
        { company, branchName, memberName: memberName ?? '', data: [], totals: {} },
        'Member not found'
      );
      return;
    }

    const member = memberRows[0];
    const resolvedMemberId = Number(member.member_id);
    const memberAddress = [member.address_line1, member.city].filter(Boolean).join(', ');

    const gmParams: Array<string | number> = [asOnDate, asOnDate, branchId, resolvedMemberId];
    let gmWhere = `WHERE g.branch_id = ? AND gm.member_id = ?
                     AND COALESCE(gm.member_status, '') <> 'Withdrawn'`;
    if (groupStatus === 'Running') {
      gmWhere += ` AND g.group_status IN ('Running', 'Active', 'Open')`;
    } else if (groupStatus === 'Closed') {
      gmWhere += ` AND g.group_status IN ('Closed', 'Completed', 'Terminated')`;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id,
         gm.ticket_number,
         g.group_code,
         UPPER(COALESCE(g.chit_type, 'MONTHLY')) AS chit_type,
         COALESCE(ar.area_name, ar.area_code, '') AS area_name,
         ${positionExpr} AS position,
         COALESCE(gf.monthly_subscription_amount, gm.subscription_amount, 0) AS monthly_inst,
         COALESCE(gf.chit_duration_months, g.number_of_members, 0) AS duration,
         gc.commencement_date,
         (
           SELECT COALESCE(MAX(r.installment_to), 0)
           FROM tblReceipt r
           WHERE r.group_member_id = gm.group_member_id
             AND r.status = 'Active'
             AND r.receipt_date <= ?
         ) AS paid_up_to,
         (
           SELECT COALESCE(SUM(r.less_at_cr), 0)
           FROM tblReceipt r
           WHERE r.group_member_id = gm.group_member_id
             AND r.status = 'Active'
             AND r.receipt_date <= ?
         ) AS less_at_cr
       FROM tblChitGroupMember gm
       INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
       LEFT JOIN tblArea ar ON ar.area_id = COALESCE(gm.area_id, m.area_id)
       ${gmWhere}
       ORDER BY g.group_code ASC, gm.ticket_number ASC`,
      gmParams
    );

    const data = rows.map((row, idx) => {
      const duration = num(row.duration) || 1;
      const commencement = isoDate(row.commencement_date);
      const running = runningInstForDate(commencement, asOnDate, duration);
      const paidUpTo = num(row.paid_up_to);
      const monthlyInst = num(row.monthly_inst);
      const dueInst = Math.max(running - paidUpTo, 0);
      const dueCount = dueInst;
      const grossDue = dueCount * monthlyInst;
      const unpaidFrom = paidUpTo + 1;
      const currentDue =
        unpaidFrom <= running && paidUpTo < running ? monthlyInst : 0;
      const prevDue = Math.max(grossDue - currentDue, 0);
      const netDue = Math.max(grossDue - num(row.less_at_cr), 0);
      const dcBal = num(row.less_at_cr);

      return {
        sno: idx + 1,
        ticketNumber: row.ticket_number ?? '',
        type: String(row.chit_type || 'MONTHLY').includes('DAILY') ? 'DAILY' : 'MONTHLY',
        ca: row.area_name ?? '',
        groupCode: row.group_code ?? '',
        prized: row.position ?? 'NPS',
        dueInst,
        prevDue,
        currentDue,
        netDue,
        dcBal,
        totDue: netDue + dcBal,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        prevDue: acc.prevDue + row.prevDue,
        currentDue: acc.currentDue + row.currentDue,
        netDue: acc.netDue + row.netDue,
        dcBal: acc.dcBal + row.dcBal,
        totDue: acc.totDue + row.totDue,
      }),
      { prevDue: 0, currentDue: 0, netDue: 0, dcBal: 0, totDue: 0 }
    );

    sendSuccess(response, {
      company,
      branchName,
      memberName: member.member_name,
      memberAddress,
      asOnDate,
      data,
      totals,
    });
  })
);

router.get(
  '/collection-agent-summary',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const collectionAgentName = strOrNull(request.query.collectionAgentName);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? isoDate(new Date().toISOString());

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!fromDate) throw AppError.validation('From Date is required.');

    const branchName = await loadBranchName(branchId);

    let where = `WHERE r.branch_id = ? AND r.status = 'Active'`;
    let params: Array<string | number> = [branchId];
    ({ where, params } = applyDateRangeFilter(where, params, null, 'r.receipt_date', fromDate, toDate));

    if (collectionAgentName) {
      where += ` AND ag.agent_name LIKE ?`;
      params.push(`%${collectionAgentName}%`);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         COALESCE(ag.agent_name, 'Unassigned') AS agent_name,
         r.receipt_amount,
         UPPER(COALESCE(g.chit_type, 'MONTHLY')) AS chit_type,
         ${modeExpr} AS mode_value
       FROM tblReceipt r
       LEFT JOIN tblAgent ag ON ag.agent_id = r.collection_agent_id
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       ${where}`,
      params
    );

    type AgentBucket = {
      agentName: string;
      dailyCash: number;
      monthlyCash: number;
      dailyCheque: number;
      monthlyCheque: number;
    };

    const map = new Map<string, AgentBucket>();

    for (const row of rows) {
      const key = row.agent_name ?? 'Unassigned';
      if (!map.has(key)) {
        map.set(key, {
          agentName: key,
          dailyCash: 0,
          monthlyCash: 0,
          dailyCheque: 0,
          monthlyCheque: 0,
        });
      }
      const bucket = map.get(key)!;
      const amount = num(row.receipt_amount);
      const mode = String(row.mode_value ?? '');
      const chitType = String(row.chit_type ?? '');
      const isDaily = chitType.includes('DAILY');
      if (isChequeMode(mode)) {
        if (isDaily) bucket.dailyCheque += amount;
        else bucket.monthlyCheque += amount;
      } else if (isCashMode(mode)) {
        if (isDaily) bucket.dailyCash += amount;
        else bucket.monthlyCash += amount;
      } else {
        if (isDaily) bucket.dailyCash += amount;
        else bucket.monthlyCash += amount;
      }
    }

    const cashRows = [...map.values()].map((row, idx) => ({
      sno: idx + 1,
      agentName: row.agentName,
      daily: row.dailyCash,
      monthly: row.monthlyCash,
      total: row.dailyCash + row.monthlyCash,
    }));

    const chequeRows = [...map.values()].map((row, idx) => ({
      sno: idx + 1,
      agentName: row.agentName,
      daily: row.dailyCheque,
      monthly: row.monthlyCheque,
      total: row.dailyCheque + row.monthlyCheque,
    }));

    const sumCash = cashRows.reduce(
      (acc, row) => ({
        daily: acc.daily + row.daily,
        monthly: acc.monthly + row.monthly,
        total: acc.total + row.total,
      }),
      { daily: 0, monthly: 0, total: 0 }
    );

    const sumCheque = chequeRows.reduce(
      (acc, row) => ({
        daily: acc.daily + row.daily,
        monthly: acc.monthly + row.monthly,
        total: acc.total + row.total,
      }),
      { daily: 0, monthly: 0, total: 0 }
    );

    sendSuccess(response, {
      branchName,
      fromDate,
      toDate,
      cashRows,
      chequeRows,
      cashTotals: sumCash,
      chequeTotals: sumCheque,
      comparison: {
        dailyCash: sumCash.daily,
        monthlyCash: sumCash.monthly,
        totalCash: sumCash.total,
        dailyCheque: sumCheque.daily,
        monthlyCheque: sumCheque.monthly,
        totalCheque: sumCheque.total,
      },
      grandTotal: sumCash.total + sumCheque.total,
    });
  })
);

router.get(
  '/persons-report',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'All';
    const typesRaw = strOrNull(request.query.types) ?? strOrNull(request.query.types);
    const typesList = (typesRaw ?? 'All')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const includeAll = !typesList.length || typesList.some((t) => t.toLowerCase() === 'all');

    type PersonRow = {
      personName: string;
      address: string;
      code: string;
      soDo: string;
      phone: string;
      activity: string;
    };

    const data: PersonRow[] = [];

    if (includeAll || typesList.includes('Member')) {
      let where = `WHERE m.status = 'Active'`;
      let params: Array<string | number> = [];
      if (branchId) {
        where += ` AND m.branch_id = ?`;
        params.push(branchId);
      }
      ({ where, params } = applyDateRangeFilter(
        where,
        params,
        dateRange,
        'COALESCE(m.registration_date, m.created_at)'
      ));
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT m.member_name, m.member_code, m.father_husband_name, m.mobile_number,
                CONCAT_WS(', ', ma.address_line1, ma.city) AS address_text
         FROM tblMember m
         LEFT JOIN tblMemberAddress ma ON ma.member_id = m.member_id AND ma.address_type = 'Present'
         ${where}
         ORDER BY m.member_name ASC
         LIMIT 5000`,
        params
      );
      for (const row of rows) {
        data.push({
          personName: row.member_name ?? '',
          address: row.address_text ?? '',
          code: row.member_code ?? '',
          soDo: row.father_husband_name ?? '',
          phone: row.mobile_number ?? '',
          activity: 'M',
        });
      }
    }

    if (includeAll || typesList.includes('Agent')) {
      let where = `WHERE a.agent_status = 'Active'`;
      let params: Array<string | number> = [];
      if (branchId) {
        where += ` AND EXISTS (
          SELECT 1 FROM tblAgentBranchAssignment ba
          WHERE ba.agent_id = a.agent_id AND ba.is_current = 1 AND ba.branch_id = ?
        )`;
        params.push(branchId);
      }
      ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'a.joining_date'));
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT a.agent_name, a.agent_code, a.father_husband_name, a.mobile_number,
                CONCAT_WS(', ', addr.address_line1, addr.city) AS address_text
         FROM tblAgent a
         LEFT JOIN tblAgentAddress addr ON addr.agent_id = a.agent_id
         ${where}
         ORDER BY a.agent_name ASC
         LIMIT 3000`,
        params
      );
      for (const row of rows) {
        data.push({
          personName: row.agent_name ?? '',
          address: row.address_text ?? '',
          code: row.agent_code ?? '',
          soDo: row.father_husband_name ?? '',
          phone: row.mobile_number ?? '',
          activity: 'A',
        });
      }
    }

    if (includeAll || typesList.includes('Guarantor')) {
      let where = `WHERE g.guarantor_status = 'Active'`;
      let params: Array<string | number> = [];
      if (branchId) {
        where += ` AND (g.branch_id = ? OR g.branch_id IS NULL)`;
        params.push(branchId);
      }
      ({ where, params } = applyDateRangeFilter(where, params, dateRange, 'g.created_at'));
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT g.guarantor_name, g.guarantor_code, g.father_husband_name, g.mobile_number,
                CONCAT_WS(', ', addr.address_line1, addr.city) AS address_text
         FROM tblGuarantor g
         LEFT JOIN tblGuarantorAddress addr ON addr.guarantor_id = g.guarantor_id
         ${where}
         ORDER BY g.guarantor_name ASC
         LIMIT 3000`,
        params
      );
      for (const row of rows) {
        data.push({
          personName: row.guarantor_name ?? '',
          address: row.address_text ?? '',
          code: row.guarantor_code ?? '',
          soDo: row.father_husband_name ?? '',
          phone: row.mobile_number ?? '',
          activity: 'G',
        });
      }
    }

    if (includeAll || typesList.includes('Staff')) {
      let where = `WHERE (u.Role IS NULL OR u.Role <> 'Admin')`;
      let params: Array<string | number> = [];
      if (branchId) {
        where += ` AND u.branchID = ?`;
        params.push(branchId);
      }
      ({ where, params } = applyDateRangeFilter(
        where,
        params,
        dateRange,
        'COALESCE(od.joiningDate, u.UpdatedAt)'
      ));
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(od.employeeName, u.FullName, u.firstName) AS person_name,
                COALESCE(od.employeeID, u.employeeCode, '') AS emp_code,
                COALESCE(u.fatherName, '') AS father_name,
                COALESCE(u.city, '') AS city,
                u.PhoneNumber AS phone
         FROM tblUser u
         LEFT JOIN tblUserOfficialDetails od ON od.userID = u.UserId
         ${where}
         ORDER BY person_name ASC
         LIMIT 2000`,
        params
      );
      for (const row of rows) {
        data.push({
          personName: row.person_name ?? '',
          address: row.city ?? '',
          code: row.emp_code ?? '',
          soDo: row.father_name ?? '',
          phone: row.phone ?? '',
          activity: 'S',
        });
      }
    }

    data.sort((a, b) => a.personName.localeCompare(b.personName));

    if (!data.length) {
      sendNoData(response, { data }, 'No persons found');
      return;
    }

    sendSuccess(response, { data });
  })
);

router.get(
  '/subscriber-daily-account-copy',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const subscriberName = strOrNull(request.query.subscriberName);
    const fromDate = dateOrNull(request.query.fromDate);
    const toDate = dateOrNull(request.query.toDate) ?? isoDate(new Date().toISOString());

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!subscriberName) throw AppError.validation('Subscriber name is required.');
    if (!fromDate) throw AppError.validation('From Date is required.');

    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_date,
         COALESCE(r.receipt_no, r.receipt_number, '') AS rec_no,
         COALESCE(r.receipt_amount, 0) AS amount,
         COALESCE(g.group_name, g.group_code, r.chit_group_name, '') AS group_name
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       WHERE r.branch_id = ?
         AND r.status = 'Active'
         AND r.receipt_date BETWEEN ? AND ?
         AND COALESCE(r.subscriber_name, '') LIKE ?
       ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
      [branchId, fromDate, toDate, `%${subscriberName}%`]
    );

    let running = 0;
    const data = rows.map((row, idx) => {
      const amountCollection = num(row.amount);
      running += amountCollection;
      return {
        sno: idx + 1,
        rectDate: isoDate(row.receipt_date),
        recNo: row.rec_no ?? '',
        amountCollection,
        groupName: row.group_name ?? '',
        balanceAmount: running,
      };
    });

    const totals = {
      amountCollection: data.reduce((s, r) => s + r.amountCollection, 0),
      balanceAmount: running,
    };

    sendSuccess(response, {
      company,
      branchName,
      subscriberName,
      fromDate,
      toDate,
      data,
      totals,
    });
  })
);

router.get(
  '/advance-receipt-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const date = dateOrNull(request.query.date);
    const reportOrder = strOrNull(request.query.reportOrder) ?? 'Receipts';
    const collectionMode = strOrNull(request.query.collectionMode) ?? 'ALL';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!date) throw AppError.validation('Date is required.');

    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    let where = `WHERE r.branch_id = ?
                   AND r.receipt_date = ?
                   AND r.status = 'Active'
                   AND (
                     UPPER(COALESCE(r.receipt_type,'')) LIKE '%ADVANCE%'
                     OR COALESCE(r.future_amount, 0) > 0
                     OR UPPER(COALESCE(r.adjusted_from,'')) LIKE '%ADVANCE%'
                   )`;
    const params: Array<string | number> = [branchId, date];

    if (collectionMode && collectionMode !== 'ALL') {
      if (collectionMode.toLowerCase() === 'cash') {
        where += ` AND (${modeExpr} LIKE '%CASH%' OR ${modeExpr} = '' OR ${modeExpr} = 'C')`;
      } else if (collectionMode.toLowerCase() === 'cheque') {
        where += ` AND (${modeExpr} LIKE '%CHEQUE%' OR ${modeExpr} LIKE '%DD%')`;
      } else if (collectionMode.toLowerCase().includes('rtgs')) {
        where += ` AND (${modeExpr} LIKE '%RTGS%' OR ${modeExpr} LIKE '%NEFT%')`;
      }
    }

    const orderBy =
      reportOrder === 'Tr No'
        ? 'r.tr_no ASC, r.receipt_id ASC'
        : reportOrder === 'Subscriber'
          ? 'r.subscriber_name ASC, r.receipt_id ASC'
          : 'r.receipt_id ASC';

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.tr_no,
         COALESCE(r.receipt_no, r.receipt_number, '') AS rec_no,
         ${modeExpr} AS mode_value,
         r.subscriber_name,
         r.receipt_amount
       FROM tblReceipt r
       ${where}
       ORDER BY ${orderBy}`,
      params
    );

    const data = rows.map((row, idx) => {
      const amount = num(row.receipt_amount);
      const mode = String(row.mode_value ?? '').toUpperCase();
      const cash = isCashMode(mode) && !mode.includes('RTGS') && !mode.includes('NEFT') ? amount : 0;
      const rtgsNeft = mode.includes('RTGS') || mode.includes('NEFT') ? amount : 0;
      const cheque = isChequeMode(mode) ? amount : 0;
      return {
        sno: idx + 1,
        trNo: row.tr_no ?? '',
        recNo: row.rec_no ?? '',
        mode: mode || 'CASH',
        subscriberName: row.subscriber_name ?? '',
        cash: cash || (!cheque && !rtgsNeft ? amount : cash),
        cheque,
        rtgsNeft,
        amount,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        cash: acc.cash + row.cash,
        cheque: acc.cheque + row.cheque,
        rtgsNeft: acc.rtgsNeft + row.rtgsNeft,
        grand: acc.grand + row.amount,
      }),
      { cash: 0, cheque: 0, rtgsNeft: 0, grand: 0 }
    );

    sendSuccess(response, {
      company,
      branchName,
      date,
      data,
      totals,
    });
  })
);

router.get(
  '/advance-receipt-adjustments',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const subscriberName = strOrNull(request.query.subscriberName);
    const uptoDate = dateOrNull(request.query.uptoDate) ?? isoDate(new Date().toISOString());

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!subscriberName) throw AppError.validation('Subscriber name is required.');

    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_date,
         COALESCE(r.receipt_no, r.receipt_number, '') AS rec_no,
         r.receipt_amount,
         r.future_amount,
         r.adjusted_from,
         r.adjusted_to,
         r.receipt_type
       FROM tblReceipt r
       WHERE r.branch_id = ?
         AND r.status = 'Active'
         AND r.receipt_date <= ?
         AND COALESCE(r.subscriber_name, '') LIKE ?
         AND (
           UPPER(COALESCE(r.receipt_type,'')) LIKE '%ADVANCE%'
           OR COALESCE(r.future_amount, 0) <> 0
           OR UPPER(COALESCE(r.adjusted_from,'')) LIKE '%ADVANCE%'
           OR UPPER(COALESCE(r.adjusted_to,'')) LIKE '%ADVANCE%'
           OR (COALESCE(r.receipt_amount, 0) = 0 AND COALESCE(r.future_amount, 0) > 0)
         )
       ORDER BY r.receipt_date ASC, r.receipt_id ASC`,
      [branchId, uptoDate, `%${subscriberName}%`]
    );

    let balance = 0;
    const data = rows.map((row, idx) => {
      const type = String(row.receipt_type ?? '').toUpperCase();
      const isPureAdjust =
        num(row.receipt_amount) === 0 &&
        (num(row.future_amount) > 0 ||
          String(row.adjusted_from ?? '').length > 0 ||
          String(row.adjusted_to ?? '').length > 0);

      const amtCollection = isPureAdjust
        ? 0
        : num(row.receipt_amount) ||
          (type.includes('ADVANCE') ? num(row.future_amount) : 0);
      const amtAdjustment = isPureAdjust
        ? num(row.future_amount) || num(row.receipt_amount)
        : num(row.future_amount) > 0 && type.includes('ADJ')
          ? num(row.future_amount)
          : String(row.adjusted_to ?? '').length
            ? num(row.receipt_amount) || num(row.future_amount)
            : 0;

      balance += amtCollection - amtAdjustment;

      const adjustDetails = [row.adjusted_from, row.adjusted_to]
        .filter((v) => v != null && String(v).trim())
        .join(' → ');

      return {
        sno: idx + 1,
        receiptDate: isoDate(row.receipt_date),
        receiptNo: row.rec_no ?? '',
        amtCollection,
        amtAdjustment,
        balanceAmount: balance,
        adjustDetails,
        highlight: amtCollection === 0 && amtAdjustment > 0,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        amtCollection: acc.amtCollection + row.amtCollection,
        amtAdjustment: acc.amtAdjustment + row.amtAdjustment,
        balanceAmount: row.balanceAmount,
      }),
      { amtCollection: 0, amtAdjustment: 0, balanceAmount: 0 }
    );

    sendSuccess(response, {
      company,
      branchName,
      subscriberName,
      uptoDate,
      data,
      totals,
    });
  })
);

export default router;