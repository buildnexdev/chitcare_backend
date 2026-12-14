/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the outstanding report routes for the outstanding reports.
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
 * This function is used to define the monthLabel type.
*/
const monthLabel = (year: number, month: number) => {
  const names = [
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
  ];
  return `${names[month - 1]} ${year}`;
};

/*
 * This function is used to define the shiftMonth type.
*/
const shiftMonth = (year: number, month: number, delta: number) => {
  const d = new Date(year, month - 1 + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
};

const positionExpr = `CASE
  WHEN EXISTS (
    SELECT 1 FROM tblAuctionEntry ae
    WHERE ae.group_member_id = gm.group_member_id AND ae.status = 'Active'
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
       FROM tblBranch ORDER BY branchName ASC`
    );

    const groupParams: Array<string | number> = [];
    let groupSql = `SELECT group_id, group_code, group_name, branch_id, group_status
                    FROM tblChitGroup WHERE 1=1`;
    if (branchId) {
      groupSql += ` AND branch_id = ?`;
      groupParams.push(branchId);
    }
    groupSql += ` ORDER BY group_code ASC LIMIT 500`;
    const [groups] = await pool.query<RowDataPacket[]>(groupSql, groupParams);

    const agentParams: Array<string | number> = [];
    let agentSql = `SELECT a.agent_id, a.agent_code, a.agent_name, ba.branch_id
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

    const personParams: Array<string | number> = [];
    let personSql = `SELECT sc.self_chit_id, sc.branch_id, m.member_id, m.member_name, m.member_code
                     FROM tblSelfChit sc
                     INNER JOIN tblMember m ON m.member_id = sc.primary_member_id
                     WHERE sc.status = 'Active'`;
    if (branchId) {
      personSql += ` AND sc.branch_id = ?`;
      personParams.push(branchId);
    }
    personSql += ` ORDER BY m.member_name ASC LIMIT 500`;
    const [persons] = await pool.query<RowDataPacket[]>(personSql, personParams);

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
        groupStatus: row.group_status,
      })),
      agents: agents.map((row) => ({
        agentId: Number(row.agent_id),
        agentCode: row.agent_code,
        agentName: row.agent_name,
        branchId: row.branch_id ? Number(row.branch_id) : null,
      })),
      selfChitPersons: persons.map((row) => ({
        selfChitId: Number(row.self_chit_id),
        memberId: Number(row.member_id),
        memberName: row.member_name,
        memberCode: row.member_code,
        branchId: Number(row.branch_id),
      })),
      areas: areas.map((row) => ({
        areaId: Number(row.area_id),
        areaCode: row.area_code,
        areaName: row.area_name,
        branchId: Number(row.branch_id),
        city: row.city ?? '',
      })),
      groupChoices: ['Running', 'Closed', 'Both'],
      memberStatuses: ['NPS', 'PS', 'All'],
      areaCityModes: ['Agent', 'City', 'Area'],
    });
  })
);

/*
 * This function is used to define the OutstandingMember type.
*/
type OutstandingMember = {
  groupMemberId: number;
  groupId: number;
  groupCode: string;
  ticketNumber: string;
  subscriberName: string;
  position: string;
  phone: string;
  agentName: string;
  city: string;
  address: string;
  monthlyInst: number;
  duration: number;
  paidUpTo: number;
  lessAtCr: number;
  penalty: number;
  commencementDate: string | null;
  terminationDate: string | null;
  auctionDay: string | null;
  auctionTime: string | null;
  byeLawNo: string | null;
  byeLawDate: string | null;
  chitAmount: number;
  installments: number;
};

/*
 * This function is used to define the loadOutstandingMembers type.
*/
const loadOutstandingMembers = async (args: {
  branchId: number;
  asOnDate: string;
  groupId?: number | null;
  groupChoice?: string | null;
  agentId?: number | null;
  areaId?: number | null;
  memberStatus?: string | null;
  allBranches?: boolean;
  selfChitId?: number | null;
  onlyWithDues?: boolean;
}): Promise<OutstandingMember[]> => {
  const params: Array<string | number> = [];
  let where = `WHERE COALESCE(gm.member_status, '') <> 'Withdrawn'`;

  if (!args.allBranches) {
    where += ` AND g.branch_id = ?`;
    params.push(args.branchId);
  }
  if (args.groupId) {
    where += ` AND g.group_id = ?`;
    params.push(args.groupId);
  }
  if (args.groupChoice === 'Running') {
    where += ` AND g.group_status IN ('Running', 'Active', 'Open')`;
  } else if (args.groupChoice === 'Closed') {
    where += ` AND g.group_status IN ('Closed', 'Completed', 'Terminated')`;
  }
  if (args.agentId) {
    where += ` AND gm.agent_id = ?`;
    params.push(args.agentId);
  }
  if (args.areaId) {
    where += ` AND COALESCE(gm.area_id, m.area_id) = ?`;
    params.push(args.areaId);
  }
  if (args.selfChitId) {
    where += ` AND gm.member_id IN (
      SELECT scm.member_id FROM tblSelfChitMember scm WHERE scm.self_chit_id = ?
      UNION
      SELECT sc.primary_member_id FROM tblSelfChit sc WHERE sc.self_chit_id = ?
    )`;
    params.push(args.selfChitId, args.selfChitId);
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id,
       gm.group_id,
       gm.ticket_number,
       gm.address_text,
       m.member_name,
       m.mobile_number,
       g.group_code,
       g.group_start_date,
       g.group_end_date,
       g.number_of_members,
       COALESCE(gf.monthly_subscription_amount, gm.subscription_amount, 0) AS monthly_inst,
       COALESCE(gf.chit_duration_months, 0) AS duration,
       COALESCE(gf.total_chit_value, 0) AS chit_amount,
       ga.auction_day,
       ga.auction_time,
       p.pso_number AS bye_law_no,
       COALESCE(p.pso_date, g.group_start_date) AS bye_law_date,
       gc.commencement_date,
       ag.agent_name,
       ar.city,
       ${positionExpr} AS position,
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
       ) AS less_at_cr,
       (
         SELECT COALESCE(SUM(r.penalty), 0)
         FROM tblReceipt r
         WHERE r.group_member_id = gm.group_member_id
           AND r.status = 'Active'
           AND r.receipt_date <= ?
       ) AS penalty
     FROM tblChitGroupMember gm
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblMember m ON m.member_id = gm.member_id
     LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
     LEFT JOIN tblChitGroupAuction ga ON ga.group_id = g.group_id
     LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
     LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
     LEFT JOIN tblAgent ag ON ag.agent_id = gm.agent_id
     LEFT JOIN tblArea ar ON ar.area_id = COALESCE(gm.area_id, m.area_id)
     ${where}
     ORDER BY g.group_code ASC, gm.ticket_number ASC`,
    [args.asOnDate, args.asOnDate, args.asOnDate, ...params]
  );

  let members = rows.map((row) => ({
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    groupCode: row.group_code ?? '',
    ticketNumber: row.ticket_number ?? '',
    subscriberName: row.member_name ?? '',
    position: row.position ?? 'NPS',
    phone: row.mobile_number ?? '',
    agentName: row.agent_name ?? '',
    city: row.city ?? '',
    address: row.address_text ?? '',
    monthlyInst: num(row.monthly_inst),
    duration: num(row.duration) || num(row.number_of_members) || 0,
    paidUpTo: num(row.paid_up_to),
    lessAtCr: num(row.less_at_cr),
    penalty: num(row.penalty),
    commencementDate: isoDate(row.commencement_date ?? row.group_start_date),
    terminationDate: isoDate(row.group_end_date),
    auctionDay: row.auction_day ?? null,
    auctionTime: row.auction_time ? String(row.auction_time).slice(0, 5) : null,
    byeLawNo: row.bye_law_no ?? null,
    byeLawDate: isoDate(row.bye_law_date),
    chitAmount: num(row.chit_amount),
    installments: num(row.duration) || num(row.number_of_members) || 0,
  }));

  if (args.memberStatus && args.memberStatus !== 'All') {
    members = members.filter((m) => m.position === args.memberStatus);
  }

  return members;
};

/*
 * This function is used to define the monthHeadersFor type.
*/
const monthHeadersFor = (asOnDate: string) => {
  const asOn = new Date(asOnDate);
  const m0 = { year: asOn.getFullYear(), month: asOn.getMonth() + 1 };
  const m1 = shiftMonth(m0.year, m0.month, -1);
  const m2 = shiftMonth(m0.year, m0.month, -2);
  return {
    m0,
    m1,
    m2,
    monthHeaders: [
      monthLabel(m2.year, m2.month),
      monthLabel(m1.year, m1.month),
      monthLabel(m0.year, m0.month),
    ],
  };
};

/*
 * This function is used to define the mapMonthWiseRow type.
*/
const mapMonthWiseRow = (
  member: OutstandingMember,
  asOnDate: string,
  months: ReturnType<typeof monthHeadersFor>,
  index: number,
  extras?: { includeInst?: boolean; includeCity?: boolean; includeRinst?: boolean }
) => {
  const running = runningInstForDate(
    member.commencementDate,
    asOnDate,
    member.duration || member.installments
  );
  const unpaidFrom = member.paidUpTo + 1;
  const duesIns =
    unpaidFrom > running
      ? ''
      : unpaidFrom === running
        ? String(running)
        : `${unpaidFrom}-${running}`;
  const dueM2 = buildMonthDue(member, months.m2.year, months.m2.month, running);
  const dueM1 = buildMonthDue(member, months.m1.year, months.m1.month, running);
  const dueM0 = buildMonthDue(member, months.m0.year, months.m0.month, running);
  const dueCount = Math.max(running - member.paidUpTo, 0);
  const grossDue = dueCount * member.monthlyInst;
  const monthDues = dueM2 + dueM1 + dueM0;
  const prevDue = Math.max(grossDue - monthDues, 0);
  const netDue = Math.max(grossDue - member.lessAtCr, 0);

  return {
    sno: index + 1,
    groupCode: member.groupCode,
    chitRef: `${member.groupCode} / ${member.ticketNumber}`,
    subscriberName: member.subscriberName,
    status: member.position,
    inst: duesIns,
    prevDue,
    month1: dueM2,
    month2: dueM1,
    month3: dueM0,
    lessAtCr: member.lessAtCr,
    netDue,
    phone: member.phone,
    penalty: member.penalty,
    rinst: extras?.includeRinst === false ? undefined : running,
    cityName: member.city,
    address: member.address,
    notice: '',
  };
};

/*
 * This function is used to define the sumMonthRows type.
*/
const sumMonthRows = (
  rows: Array<{
    prevDue: number;
    month1: number;
    month2: number;
    month3: number;
    lessAtCr: number;
    netDue: number;
    penalty: number;
  }>
) =>
  rows.reduce(
    (acc, row) => ({
      prevDue: acc.prevDue + row.prevDue,
      month1: acc.month1 + row.month1,
      month2: acc.month2 + row.month2,
      month3: acc.month3 + row.month3,
      lessAtCr: acc.lessAtCr + row.lessAtCr,
      netDue: acc.netDue + row.netDue,
      penalty: acc.penalty + row.penalty,
    }),
    { prevDue: 0, month1: 0, month2: 0, month3: 0, lessAtCr: 0, netDue: 0, penalty: 0 }
  );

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
 * This function is used to define the buildMonthDue type.
*/
const buildMonthDue = (
  member: OutstandingMember,
  year: number,
  month: number,
  runningInst: number
) => {
  // Approximate installment index from commencement
  if (!member.commencementDate || !member.monthlyInst) return 0;
  const start = new Date(member.commencementDate);
  const instNo =
    (year - start.getFullYear()) * 12 + (month - (start.getMonth() + 1)) + 1;
  if (instNo < 1 || instNo > runningInst) return 0;
  if (instNo <= member.paidUpTo) return 0;
  return member.monthlyInst;
};

router.get(
  '/group-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const asOnDate = dateOrNull(request.query.date);
    const groupChoice = strOrNull(request.query.groupChoice) ?? 'Both';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!asOnDate) throw AppError.validation('Date is required.');

    const members = await loadOutstandingMembers({
      branchId,
      asOnDate,
      groupId,
      groupChoice,
    });

    const groupsMap = new Map<
      number,
      {
        groupId: number;
        groupCode: string;
        commencementDate: string | null;
        terminationDate: string | null;
        members: Array<Record<string, unknown>>;
      }
    >();

    for (const member of members) {
      const running = runningInstForDate(
        member.commencementDate,
        asOnDate,
        member.duration || member.installments
      );
      const unpaidFrom = member.paidUpTo + 1;
      const duesIns =
        unpaidFrom > running
          ? ''
          : unpaidFrom === running
            ? String(running)
            : `${unpaidFrom}-${running}`;
      const dueCount = Math.max(running - member.paidUpTo, 0);
      const netDue = Math.max(dueCount * member.monthlyInst - member.lessAtCr, 0);
      const currentDue =
        unpaidFrom <= running && member.paidUpTo < running ? member.monthlyInst : 0;
      const prevDue = Math.max(netDue - currentDue, 0);

      const row = {
        chitNo: member.ticketNumber,
        subName: member.subscriberName,
        status: member.position,
        duesIns,
        prevDue,
        currentDue,
        netDue,
        dcBalance: 0,
        agentCity: member.agentName || member.city || '',
      };

      let group = groupsMap.get(member.groupId);
      if (!group) {
        group = {
          groupId: member.groupId,
          groupCode: member.groupCode,
          commencementDate: member.commencementDate,
          terminationDate: member.terminationDate,
          members: [],
        };
        groupsMap.set(member.groupId, group);
      }
      group.members.push(row);
    }

    const groups = Array.from(groupsMap.values());
    if (!groups.length) {
      sendNoData(
        response,
        { groups, reportDate: asOnDate },
        'No outstanding records found'
      );
      return;
    }

    sendSuccess(response, {
      groups,
      reportDate: asOnDate,
      filters: { branchId, groupId, date: asOnDate, groupChoice },
    });
  })
);

router.get(
  '/agent-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const asOnDate = dateOrNull(request.query.date);
    const memberStatus = strOrNull(request.query.memberStatus) ?? 'All';
    const allBranches = String(request.query.allBranches ?? '') === '1';
    const printAddress = String(request.query.printAddress ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Collection agent is required.');
    if (!asOnDate) throw AppError.validation('Date is required.');

    const asOn = new Date(asOnDate);
    const m0 = { year: asOn.getFullYear(), month: asOn.getMonth() + 1 };
    const m1 = shiftMonth(m0.year, m0.month, -1);
    const m2 = shiftMonth(m0.year, m0.month, -2);
    const monthHeaders = [
      monthLabel(m2.year, m2.month),
      monthLabel(m1.year, m1.month),
      monthLabel(m0.year, m0.month),
    ];

    const members = await loadOutstandingMembers({
      branchId,
      asOnDate,
      agentId,
      memberStatus,
      allBranches,
    });

    const data = members.map((member, index) => {
      const running = runningInstForDate(
        member.commencementDate,
        asOnDate,
        member.duration || member.installments
      );
      const unpaidFrom = member.paidUpTo + 1;
      const duesIns =
        unpaidFrom > running
          ? ''
          : unpaidFrom === running
            ? String(running)
            : `${unpaidFrom}-${running}`;
      const dueM2 = buildMonthDue(member, m2.year, m2.month, running);
      const dueM1 = buildMonthDue(member, m1.year, m1.month, running);
      const dueM0 = buildMonthDue(member, m0.year, m0.month, running);
      const dueCount = Math.max(running - member.paidUpTo, 0);
      const grossDue = dueCount * member.monthlyInst;
      const monthDues = dueM2 + dueM1 + dueM0;
      const prevDue = Math.max(grossDue - monthDues, 0);
      const netDue = Math.max(grossDue - member.lessAtCr, 0);

      return {
        sno: index + 1,
        chitRef: `${member.groupCode}/${member.ticketNumber}`,
        subscriberName: member.subscriberName,
        status: member.position,
        inst: duesIns,
        prevDue,
        month1: dueM2,
        month2: dueM1,
        month3: dueM0,
        lessAtCr: member.lessAtCr,
        netDue,
        phone: member.phone,
        penalty: member.penalty,
        rinst: running,
        address: printAddress ? member.address : undefined,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        prevDue: acc.prevDue + row.prevDue,
        month1: acc.month1 + row.month1,
        month2: acc.month2 + row.month2,
        month3: acc.month3 + row.month3,
        lessAtCr: acc.lessAtCr + row.lessAtCr,
        netDue: acc.netDue + row.netDue,
        penalty: acc.penalty + row.penalty,
      }),
      { prevDue: 0, month1: 0, month2: 0, month3: 0, lessAtCr: 0, netDue: 0, penalty: 0 }
    );

    if (!data.length) {
      sendNoData(
        response,
        { data, totals, monthHeaders },
        'No agent outstanding found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      monthHeaders,
      filters: { branchId, agentId, date: asOnDate, memberStatus, allBranches, printAddress },
    });
  })
);

router.get(
  '/self-chit-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const selfChitId = intOrNull(request.query.selfChitId);
    const asOnDate = dateOrNull(request.query.date);
    const memberStatus = strOrNull(request.query.memberStatus) ?? 'All';
    const allBranches = String(request.query.allBranches ?? '') === '1';
    const printAddress = String(request.query.printAddress ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!selfChitId) throw AppError.validation('Person name is required.');
    if (!asOnDate) throw AppError.validation('Date is required.');

    const asOn = new Date(asOnDate);
    const m0 = { year: asOn.getFullYear(), month: asOn.getMonth() + 1 };
    const m1 = shiftMonth(m0.year, m0.month, -1);
    const m2 = shiftMonth(m0.year, m0.month, -2);
    const monthHeaders = [
      monthLabel(m2.year, m2.month),
      monthLabel(m1.year, m1.month),
      monthLabel(m0.year, m0.month),
    ];

    const members = await loadOutstandingMembers({
      branchId,
      asOnDate,
      selfChitId,
      memberStatus,
      allBranches,
    });

    const data = members.map((member, index) => {
      const running = runningInstForDate(
        member.commencementDate,
        asOnDate,
        member.duration || member.installments
      );
      const unpaidFrom = member.paidUpTo + 1;
      const duesIns =
        unpaidFrom > running
          ? ''
          : unpaidFrom === running
            ? String(running)
            : `${unpaidFrom}-${running}`;
      const dueM2 = buildMonthDue(member, m2.year, m2.month, running);
      const dueM1 = buildMonthDue(member, m1.year, m1.month, running);
      const dueM0 = buildMonthDue(member, m0.year, m0.month, running);
      const dueCount = Math.max(running - member.paidUpTo, 0);
      const grossDue = dueCount * member.monthlyInst;
      const monthDues = dueM2 + dueM1 + dueM0;
      const prevDue = Math.max(grossDue - monthDues, 0);
      const netDue = Math.max(grossDue - member.lessAtCr, 0);

      return {
        sno: index + 1,
        chitRef: `${member.groupCode} / ${member.ticketNumber}`,
        subscriberName: member.subscriberName,
        status: member.position,
        inst: duesIns,
        prevDue,
        month1: dueM2,
        month2: dueM1,
        month3: dueM0,
        lessAtCr: member.lessAtCr,
        netDue,
        phone: member.phone,
        penalty: member.penalty,
        rinst: running,
        address: printAddress ? member.address : undefined,
      };
    });

    const breakup = {
      nps: data.filter((r) => r.status === 'NPS').reduce((s, r) => s + r.netDue, 0),
      sb: 0,
      ps: data.filter((r) => r.status === 'PS').reduce((s, r) => s + r.netDue, 0),
      sf: 0,
    };
    const breakupTotal = breakup.nps + breakup.sb + breakup.ps + breakup.sf;

    const totals = data.reduce(
      (acc, row) => ({
        prevDue: acc.prevDue + row.prevDue,
        month1: acc.month1 + row.month1,
        month2: acc.month2 + row.month2,
        month3: acc.month3 + row.month3,
        lessAtCr: acc.lessAtCr + row.lessAtCr,
        netDue: acc.netDue + row.netDue,
        penalty: acc.penalty + row.penalty,
      }),
      { prevDue: 0, month1: 0, month2: 0, month3: 0, lessAtCr: 0, netDue: 0, penalty: 0 }
    );

    if (!data.length) {
      sendNoData(
        response,
        { data, totals, monthHeaders, breakup: { ...breakup, total: breakupTotal } },
        'No self chit outstanding found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      monthHeaders,
      breakup: { ...breakup, total: breakupTotal },
      filters: { branchId, selfChitId, date: asOnDate, memberStatus, allBranches, printAddress },
    });
  })
);

router.get(
  '/group-wise-month',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const dueDate = dateOrNull(request.query.dueDate ?? request.query.date);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!dueDate) throw AppError.validation('Due date is required.');

    const members = await loadOutstandingMembers({
      branchId,
      asOnDate: dueDate,
      groupId,
    });

    if (!members.length) {
      sendNoData(response, { header: null, data: [], totals: null }, 'No outstanding found');
      return;
    }

    const first = members[0];
    const asOn = new Date(dueDate);
    const m0 = { year: asOn.getFullYear(), month: asOn.getMonth() + 1 };
    const m1 = shiftMonth(m0.year, m0.month, -1);
    const m2 = shiftMonth(m0.year, m0.month, -2);
    const monthHeaders = [
      monthLabel(m2.year, m2.month),
      monthLabel(m1.year, m1.month),
      monthLabel(m0.year, m0.month),
    ];
    const running = runningInstForDate(
      first.commencementDate,
      dueDate,
      first.duration || first.installments
    );

    const header = {
      groupName: first.groupCode,
      auctionDay: first.auctionDay,
      auctionTime: first.auctionTime,
      chitAmount: first.chitAmount,
      runningInst: `${running} (${monthLabel(m0.year, m0.month).toUpperCase()})`,
      byeLawNo: first.byeLawNo,
      installments: first.installments,
      termDate: first.terminationDate,
      byeLawDate: first.byeLawDate,
      commencementDate: first.commencementDate,
      reportDate: new Date().toISOString(),
    };

    const data = members.map((member, index) => {
      const run = runningInstForDate(
        member.commencementDate,
        dueDate,
        member.duration || member.installments
      );
      const unpaidFrom = member.paidUpTo + 1;
      const dueInst =
        unpaidFrom > run
          ? ''
          : unpaidFrom === run
            ? String(run)
            : `${unpaidFrom}-${run}`;
      const dueM2 = buildMonthDue(member, m2.year, m2.month, run);
      const dueM1 = buildMonthDue(member, m1.year, m1.month, run);
      const dueM0 = buildMonthDue(member, m0.year, m0.month, run);
      const dueCount = Math.max(run - member.paidUpTo, 0);
      const grossDue = dueCount * member.monthlyInst;
      const monthDues = dueM2 + dueM1 + dueM0;
      const prevDue = Math.max(grossDue - monthDues, 0);
      const netDue = Math.max(grossDue - member.lessAtCr, 0);

      return {
        sno: index + 1,
        tkt: member.ticketNumber,
        subscriberName: member.subscriberName,
        status: member.position,
        dueInst,
        prevDue,
        month1: dueM2,
        month2: dueM1,
        month3: dueM0,
        lessAtCr: member.lessAtCr,
        netDue,
        phone: member.phone,
        penalty: member.penalty,
      };
    });

    const totals = data.reduce(
      (acc, row) => ({
        prevDue: acc.prevDue + row.prevDue,
        month1: acc.month1 + row.month1,
        month2: acc.month2 + row.month2,
        month3: acc.month3 + row.month3,
        lessAtCr: acc.lessAtCr + row.lessAtCr,
        netDue: acc.netDue + row.netDue,
        penalty: acc.penalty + row.penalty,
      }),
      { prevDue: 0, month1: 0, month2: 0, month3: 0, lessAtCr: 0, netDue: 0, penalty: 0 }
    );

    const positionBreakup = {
      nps: data.filter((r) => r.status === 'NPS').reduce((s, r) => s + r.netDue, 0),
      sb: 0,
      ps: data.filter((r) => r.status === 'PS').reduce((s, r) => s + r.netDue, 0),
      sf: 0,
    };

    sendSuccess(response, {
      header,
      data,
      totals,
      monthHeaders,
      positionBreakup: {
        ...positionBreakup,
        total: positionBreakup.nps + positionBreakup.ps + positionBreakup.sb + positionBreakup.sf,
      },
      filters: { branchId, groupId, dueDate },
    });
  })
);

router.get(
  '/business-agent-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const asOnDate = dateOrNull(request.query.date);
    const memberStatus = strOrNull(request.query.memberStatus) ?? 'All';
    const allBranches = String(request.query.allBranches ?? '') === '1';
    const printAddress = String(request.query.printAddress ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Business agent is required.');
    if (!asOnDate) throw AppError.validation('Date is required.');

    const months = monthHeadersFor(asOnDate);
    const members = await loadOutstandingMembers({
      branchId,
      asOnDate,
      agentId,
      memberStatus,
      allBranches,
    });

    const data = members.map((member, index) => {
      const row = mapMonthWiseRow(member, asOnDate, months, index);
      return {
        ...row,
        address: printAddress ? member.address : undefined,
      };
    });

    const groupsMap = new Map<string, typeof data>();
    for (const row of data) {
      const list = groupsMap.get(row.groupCode) ?? [];
      list.push(row);
      groupsMap.set(row.groupCode, list);
    }

    const groups = Array.from(groupsMap.entries()).map(([groupCode, rows]) => ({
      groupCode,
      rows,
      subtotal: sumMonthRows(rows),
    }));

    const totals = sumMonthRows(data);

    if (!data.length) {
      sendNoData(
        response,
        { data, groups, totals, monthHeaders: months.monthHeaders },
        'No business agent outstanding found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      groups,
      totals,
      monthHeaders: months.monthHeaders,
      filters: { branchId, agentId, date: asOnDate, memberStatus, allBranches, printAddress },
    });
  })
);

router.get(
  '/area-wise',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const areaId = intOrNull(request.query.areaId);
    const asOnDate = dateOrNull(request.query.date);
    const memberStatus = strOrNull(request.query.memberStatus) ?? 'All';
    const allBranches = String(request.query.allBranches ?? '') === '1';
    const printAddress = String(request.query.printAddress ?? '') === '1';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!areaId) throw AppError.validation('Area is required.');
    if (!asOnDate) throw AppError.validation('Date is required.');

    const months = monthHeadersFor(asOnDate);
    const members = await loadOutstandingMembers({
      branchId,
      asOnDate,
      areaId,
      memberStatus,
      allBranches,
    });

    const data = members.map((member, index) => {
      const row = mapMonthWiseRow(member, asOnDate, months, index);
      return {
        ...row,
        address: printAddress ? member.address : undefined,
      };
    });

    const groupsMap = new Map<string, typeof data>();
    for (const row of data) {
      const list = groupsMap.get(row.groupCode) ?? [];
      list.push(row);
      groupsMap.set(row.groupCode, list);
    }

    const groups = Array.from(groupsMap.entries()).map(([groupCode, rows]) => ({
      groupCode,
      rows,
      subtotal: sumMonthRows(rows),
    }));

    const totals = sumMonthRows(data);

    if (!data.length) {
      sendNoData(
        response,
        { data, groups, totals, monthHeaders: months.monthHeaders },
        'No area outstanding found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      groups,
      totals,
      monthHeaders: months.monthHeaders,
      filters: { branchId, areaId, date: asOnDate, memberStatus, allBranches, printAddress },
    });
  })
);

router.get(
  '/agent-default-statement',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const agentId = intOrNull(request.query.agentId);
    const asOnDate = dateOrNull(request.query.uptoDate ?? request.query.date);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!agentId) throw AppError.validation('Agent name is required.');
    if (!asOnDate) throw AppError.validation('Upto date is required.');

    const [agentRows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_name FROM tblAgent WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );

    const members = await loadOutstandingMembers({
      branchId,
      asOnDate,
      agentId,
    });

    const data = members
      .map((member, index) => {
        const running = runningInstForDate(
          member.commencementDate,
          asOnDate,
          member.duration || member.installments
        );
        const unpaidFrom = member.paidUpTo + 1;
        const duesIns =
          unpaidFrom > running
            ? ''
            : unpaidFrom === running
              ? String(running)
              : `${unpaidFrom}-${running}`;
        const dueCount = Math.max(running - member.paidUpTo, 0);
        const netDue = Math.max(dueCount * member.monthlyInst - member.lessAtCr, 0);
        return {
          sno: index + 1,
          chitRef: `${member.groupCode}-${member.ticketNumber}`,
          subscriberName: member.subscriberName,
          inst: duesIns,
          netDue,
          penalty: member.penalty,
          address: member.address,
        };
      })
      .filter((row) => row.netDue > 0 || row.penalty > 0);

    data.forEach((row, index) => {
      row.sno = index + 1;
    });

    const totals = data.reduce(
      (acc, row) => ({
        netDue: acc.netDue + row.netDue,
        penalty: acc.penalty + row.penalty,
      }),
      { netDue: 0, penalty: 0 }
    );

    if (!data.length) {
      sendNoData(
        response,
        {
          data,
          totals,
          meta: {
            zone: agentRows[0]?.agent_name ?? '',
            groups: 'Both',
            order: 'NAME',
            reportOptions: 'Including Last Installment',
          },
        },
        'No default statement records found'
      );
      return;
    }

    sendSuccess(response, {
      data,
      totals,
      meta: {
        zone: agentRows[0]?.agent_name ?? '',
        groups: 'Both',
        order: 'NAME',
        reportOptions: 'Including Last Installment',
      },
      filters: { branchId, agentId, uptoDate: asOnDate },
    });
  })
);

export default router;
