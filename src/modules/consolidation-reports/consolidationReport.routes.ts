/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the consolidation report routes for the consolidation reports.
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
 * This function is used to define the boolParam type.
*/
const boolParam = (value: unknown) => value === '1' || value === 'true' || value === 1 || value === true;

/*
 * This function is used to define the num type.
*/
const num = (value: unknown) => Number(value ?? 0);

/*
 * This function is used to define the isoDate type.
*/
const isoDate = (value: unknown) => {
  if (!value) return null;
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
};

/*
 * This function is used to define the today type.
*/
const today = () => isoDate(new Date()) as string;

/*
 * This function is used to define the dayBefore type.
*/
const dayBefore = (date: string) => {
  const d = new Date(`${date}T00:00:00`);
  d.setDate(d.getDate() - 1);
  return isoDate(d) as string;
};

/** Instalments fallen due on `asOnDate`; zero before the group commences. */
const runningInst = (commencement: string | null, asOnDate: string, duration: number) => {
  if (!commencement || asOnDate < commencement) return 0;
  const start = new Date(`${commencement}T00:00:00`);
  const asOn = new Date(`${asOnDate}T00:00:00`);
  const months =
    (asOn.getFullYear() - start.getFullYear()) * 12 + (asOn.getMonth() - start.getMonth()) + 1;
  return Math.max(0, duration ? Math.min(duration, months) : months);
};

export const POSITIONS = ['NPS', 'SB', 'PS', 'SF'] as const;

/*
 * This function is used to define the Position type.
*/
export type Position = (typeof POSITIONS)[number];

const GROUP_CHOICES = ['Running', 'Closed', 'Both'] as const;

/*
 * This function is used to define the groupChoiceSql type.
*/
const groupChoiceSql = (choice: string | null) => {
  if (choice === 'Running') return ` AND g.group_status IN ('Running', 'Active', 'Open')`;
  if (choice === 'Closed') return ` AND g.group_status IN ('Closed', 'Completed', 'Terminated')`;
  return '';
};

/*
 * This function is used to define the ModeBucket type.
*/
type ModeBucket = 'cash' | 'cheque' | 'online';

/*
 * This function is used to define the modeBucket type.
*/
const modeBucket = (raw: unknown): ModeBucket => {
  const mode = String(raw ?? '').toUpperCase();
  if (mode.includes('CHEQUE') || mode.includes('DD') || mode.includes('DEMAND')) return 'cheque';
  if (
    mode.includes('RTGS') ||
    mode.includes('NEFT') ||
    mode.includes('UPI') ||
    mode.includes('ONLINE') ||
    mode.includes('TRANSFER') ||
    mode.includes('IMPS') ||
    mode.includes('BANK')
  ) {
    return 'online';
  }
  return 'cash';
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
  if (!branchId) return 'All Branches';
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT branchName FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  return rows[0]?.branchName || 'Branch';
};

/** Branch is required unless the caller explicitly asks for all branches. */
const resolveBranch = (query: Record<string, unknown>) => {
  const allBranches = boolParam(query.allBranches);
  const branchId = intOrNull(query.branchId);
  if (!allBranches && !branchId) throw AppError.validation('Branch is required.');
  return { allBranches, branchId: allBranches ? null : branchId };
};

/*
 * This function is used to define the Ticket type.
*/
type Ticket = {
  groupMemberId: number;
  groupId: number;
  groupCode: string;
  groupName: string;
  groupStatus: string;
  branchName: string;
  ticketNumber: string;
  subscriberName: string;
  phone: string;
  monthlyInst: number;
  duration: number;
  chitValue: number;
  commencementDate: string | null;
  position: Position;
};

/**
 * Loads every enrolled ticket with its position as on `asOnDate`:
 * SF = open suit file, SB = prized but prize money unpaid, PS = prized and paid, NPS = not prized.
 */
const loadTickets = async (args: {
  branchId: number | null;
  asOnDate: string;
  groupChoice: string | null;
  groupId?: number | null;
}): Promise<Ticket[]> => {
  const params: Array<string | number> = [args.asOnDate, args.asOnDate, args.asOnDate];
  let where = `WHERE COALESCE(gm.member_status, '') <> 'Withdrawn'`;
  if (args.branchId) {
    where += ` AND g.branch_id = ?`;
    params.push(args.branchId);
  }
  if (args.groupId) {
    where += ` AND g.group_id = ?`;
    params.push(args.groupId);
  }
  where += groupChoiceSql(args.groupChoice);

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id,
       gm.group_id,
       gm.ticket_number,
       COALESCE(m.member_name, '') AS member_name,
       COALESCE(gm.mobile_number, m.mobile_number, '') AS phone,
       g.group_code,
       g.group_name,
       g.group_status,
       g.group_start_date,
       g.number_of_members,
       COALESCE(b.branchName, '') AS branch_name,
       COALESCE(gf.monthly_subscription_amount, gm.subscription_amount, 0) AS monthly_inst,
       COALESCE(gf.chit_duration_months, 0) AS duration,
       COALESCE(gf.total_chit_value, 0) AS chit_value,
       gc.commencement_date,
       EXISTS (
         SELECT 1 FROM tblSuitFile sf
         WHERE sf.group_member_id = gm.group_member_id
           AND sf.status = 'Active'
           AND sf.case_status NOT IN ('Draft', 'Settled', 'Closed')
           AND COALESCE(sf.suit_file_date, DATE(sf.created_at)) <= ?
       ) AS is_suit,
       (
         SELECT ae.auction_entry_id FROM tblAuctionEntry ae
         WHERE ae.group_member_id = gm.group_member_id
           AND ae.status = 'Active'
           AND ae.auction_date <= ?
         ORDER BY ae.auction_date DESC
         LIMIT 1
       ) AS auction_entry_id,
       EXISTS (
         SELECT 1 FROM tblBidPayment bp
         INNER JOIN tblAuctionEntry ae2 ON ae2.auction_entry_id = bp.auction_entry_id
         WHERE ae2.group_member_id = gm.group_member_id
           AND bp.status = 'Active'
           AND COALESCE(NULLIF(bp.paid_amt, 0), bp.amount, 0) > 0
           AND bp.payment_date <= ?
       ) AS prize_paid
     FROM tblChitGroupMember gm
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblBranch b ON b.branchID = g.branch_id
     LEFT JOIN tblMember m ON m.member_id = gm.member_id
     LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
     LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
     ${where}
     ORDER BY g.group_code ASC, gm.ticket_number ASC`,
    params
  );

  return rows.map((row) => {
    const prized = row.auction_entry_id != null;
    const position: Position = num(row.is_suit)
      ? 'SF'
      : prized
        ? num(row.prize_paid)
          ? 'PS'
          : 'SB'
        : 'NPS';
    return {
      groupMemberId: Number(row.group_member_id),
      groupId: Number(row.group_id),
      groupCode: row.group_code ?? '',
      groupName: row.group_name ?? '',
      groupStatus: row.group_status ?? '',
      branchName: row.branch_name ?? '',
      ticketNumber: row.ticket_number ?? '',
      subscriberName: row.member_name ?? '',
      phone: row.phone ?? '',
      monthlyInst: num(row.monthly_inst),
      duration: num(row.duration) || num(row.number_of_members),
      chitValue: num(row.chit_value),
      commencementDate: isoDate(row.commencement_date ?? row.group_start_date),
      position,
    };
  });
};

/*
 * This function is used to define the ReceiptAgg type.
*/
type ReceiptAgg = { paidUpTo: number; lessAtCr: number; amount: number };

/** Instalments paid, dividend credit and amount received per ticket, up to `toDate` (and from `fromDate`). */
const loadReceiptAggregates = async (
  ticketIds: number[],
  toDate: string,
  fromDate?: string | null
): Promise<Map<number, ReceiptAgg>> => {
  const map = new Map<number, ReceiptAgg>();
  if (!ticketIds.length) return map;
  const params: Array<string | number> = [toDate];
  let where = `WHERE r.status = 'Active' AND r.receipt_date <= ? AND r.group_member_id IN (?)`;
  if (fromDate) {
    where += ` AND r.receipt_date >= ?`;
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT r.group_member_id,
            COALESCE(MAX(r.installment_to), 0) AS paid_up_to,
            COALESCE(SUM(r.less_at_cr), 0) AS less_at_cr,
            COALESCE(SUM(r.receipt_amount), 0) AS amount
     FROM tblReceipt r
     ${where}
     GROUP BY r.group_member_id`,
    fromDate ? [...params, ticketIds, fromDate] : [...params, ticketIds]
  );
  for (const row of rows) {
    map.set(Number(row.group_member_id), {
      paidUpTo: num(row.paid_up_to),
      lessAtCr: num(row.less_at_cr),
      amount: num(row.amount),
    });
  }
  return map;
};

const emptyAgg: ReceiptAgg = { paidUpTo: 0, lessAtCr: 0, amount: 0 };

/*
 * This function is used to define the TicketDues type.
*/
type TicketDues = {
  running: number;
  paidUpTo: number;
  dueInst: number;
  demand: number;
  paid: number;
  lessAtCr: number;
  outstanding: number;
};

/*
 * This function is used to define the ticketDues type.
*/
const ticketDues = (ticket: Ticket, agg: ReceiptAgg, asOnDate: string): TicketDues => {
  const running = runningInst(ticket.commencementDate, asOnDate, ticket.duration);
  const paidUpTo = agg.paidUpTo;
  const dueInst = Math.max(running - paidUpTo, 0);
  const demand = running * ticket.monthlyInst;
  const paid = Math.min(paidUpTo, running) * ticket.monthlyInst;
  const outstanding = Math.max(dueInst * ticket.monthlyInst - agg.lessAtCr, 0);
  return { running, paidUpTo, dueInst, demand, paid, lessAtCr: agg.lessAtCr, outstanding };
};

router.get(
  '/lookups',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID AS branch_id, branchName AS branch_name, branchCode AS branch_code
       FROM tblBranch ORDER BY branchName ASC`
    );
    const groupParams: Array<string | number> = [];
    let groupSql = `SELECT group_id, group_code, group_name, branch_id FROM tblChitGroup WHERE 1=1`;
    if (branchId) {
      groupSql += ` AND branch_id = ?`;
      groupParams.push(branchId);
    }
    groupSql += ` ORDER BY group_code ASC LIMIT 1000`;
    const [groups] = await pool.query<RowDataPacket[]>(groupSql, groupParams);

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
      groupChoices: GROUP_CHOICES,
      positions: POSITIONS,
    });
  })
);

/**
 * Group-wise consolidation. Without `position` every ticket is included and broken down by
 * position; with `position` only that class of subscribers is summarised.
 */
router.get(
  '/group-wise',
  asyncHandler(async (request, response) => {
    const { branchId } = resolveBranch(request.query);
    const asOnDate = dateOrNull(request.query.asOnDate) ?? today();
    const groupChoice = strOrNull(request.query.groupChoice) ?? 'Running';
    const positionRaw = strOrNull(request.query.position)?.toUpperCase() ?? null;
    const position = positionRaw && (POSITIONS as readonly string[]).includes(positionRaw)
      ? (positionRaw as Position)
      : null;
    const withDetails = boolParam(request.query.withDetails);

    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    let tickets = await loadTickets({ branchId, asOnDate, groupChoice });
    if (position) tickets = tickets.filter((t) => t.position === position);
    const aggs = await loadReceiptAggregates(
      tickets.map((t) => t.groupMemberId),
      asOnDate
    );

    type PositionCell = { count: number; outstanding: number };
    const emptyPositions = () =>
      Object.fromEntries(POSITIONS.map((p) => [p, { count: 0, outstanding: 0 }])) as Record<
        Position,
        PositionCell
      >;

    const groups = new Map<
      number,
      {
        groupId: number;
        groupCode: string;
        groupName: string;
        branchName: string;
        commencementDate: string | null;
        chitValue: number;
        monthlyInst: number;
        duration: number;
        runningInst: number;
        tickets: number;
        defaulters: number;
        dueInst: number;
        demand: number;
        paid: number;
        lessAtCr: number;
        outstanding: number;
        positions: Record<Position, PositionCell>;
        members: Array<Record<string, unknown>>;
      }
    >();

    for (const ticket of tickets) {
      const dues = ticketDues(ticket, aggs.get(ticket.groupMemberId) ?? emptyAgg, asOnDate);
      let g = groups.get(ticket.groupId);
      if (!g) {
        g = {
          groupId: ticket.groupId,
          groupCode: ticket.groupCode,
          groupName: ticket.groupName,
          branchName: ticket.branchName,
          commencementDate: ticket.commencementDate,
          chitValue: ticket.chitValue,
          monthlyInst: ticket.monthlyInst,
          duration: ticket.duration,
          runningInst: dues.running,
          tickets: 0,
          defaulters: 0,
          dueInst: 0,
          demand: 0,
          paid: 0,
          lessAtCr: 0,
          outstanding: 0,
          positions: emptyPositions(),
          members: [],
        };
        groups.set(ticket.groupId, g);
      }
      g.tickets += 1;
      if (dues.outstanding > 0) g.defaulters += 1;
      g.dueInst += dues.dueInst;
      g.demand += dues.demand;
      g.paid += dues.paid;
      g.lessAtCr += dues.lessAtCr;
      g.outstanding += dues.outstanding;
      g.positions[ticket.position].count += 1;
      g.positions[ticket.position].outstanding += dues.outstanding;
      if (withDetails) {
        g.members.push({
          ticketNumber: ticket.ticketNumber,
          subscriberName: ticket.subscriberName,
          phone: ticket.phone,
          position: ticket.position,
          paidUpTo: dues.paidUpTo,
          dueInst: dues.dueInst,
          demand: dues.demand,
          paid: dues.paid,
          lessAtCr: dues.lessAtCr,
          outstanding: dues.outstanding,
        });
      }
    }

    const data = [...groups.values()].map((g, idx) => ({
      sno: idx + 1,
      ...g,
      members: withDetails ? g.members : undefined,
    }));

    const totals = data.reduce(
      (acc, g) => {
        acc.tickets += g.tickets;
        acc.defaulters += g.defaulters;
        acc.dueInst += g.dueInst;
        acc.demand += g.demand;
        acc.paid += g.paid;
        acc.lessAtCr += g.lessAtCr;
        acc.outstanding += g.outstanding;
        for (const p of POSITIONS) {
          acc.positions[p].count += g.positions[p].count;
          acc.positions[p].outstanding += g.positions[p].outstanding;
        }
        return acc;
      },
      {
        tickets: 0,
        defaulters: 0,
        dueInst: 0,
        demand: 0,
        paid: 0,
        lessAtCr: 0,
        outstanding: 0,
        positions: emptyPositions(),
      }
    );

    const payload = { company, branchName, asOnDate, groupChoice, position, data, totals };
    if (!data.length) {
      sendNoData(response, payload, 'No groups found for the selected filters');
      return;
    }
    sendSuccess(response, payload);
  })
);

/**
 * Group trial balance built from chit transactions: subscriptions received (credit) against
 * prize money paid and foreman commission (debit); the balance is the group fund held.
 */
router.get(
  '/group-trial-balance',
  asyncHandler(async (request, response) => {
    const { branchId } = resolveBranch(request.query);
    const asOnDate = dateOrNull(request.query.asOnDate) ?? today();
    const groupChoice = strOrNull(request.query.groupChoice) ?? 'Running';

    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const params: Array<string | number> = [asOnDate, asOnDate, asOnDate, asOnDate, asOnDate];
    let where = `WHERE 1=1`;
    if (branchId) {
      where += ` AND g.branch_id = ?`;
      params.push(branchId);
    }
    where += groupChoiceSql(groupChoice);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id,
         g.group_code,
         g.group_name,
         COALESCE(b.branchName, '') AS branch_name,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         (
           SELECT COALESCE(SUM(r.receipt_amount), 0) FROM tblReceipt r
           WHERE r.group_id = g.group_id AND r.status = 'Active' AND r.receipt_date <= ?
         ) AS subscriptions,
         (
           SELECT COALESCE(SUM(r.less_at_cr), 0) FROM tblReceipt r
           WHERE r.group_id = g.group_id AND r.status = 'Active' AND r.receipt_date <= ?
         ) AS dividend_credit,
         (
           SELECT COALESCE(SUM(COALESCE(NULLIF(bp.paid_amt, 0), bp.amount, 0)), 0) FROM tblBidPayment bp
           WHERE bp.group_id = g.group_id AND bp.status = 'Active' AND bp.payment_date <= ?
         ) AS prize_paid,
         (
           SELECT COALESCE(SUM(ae.company_commission), 0) FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active' AND ae.auction_date <= ?
         ) AS commission,
         (
           SELECT COALESCE(SUM(COALESCE(NULLIF(ae.net_payable, 0), ae.bid_payable, 0)), 0)
           FROM tblAuctionEntry ae
           WHERE ae.group_id = g.group_id AND ae.status = 'Active' AND ae.auction_date <= ?
         ) AS prize_payable
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       ${where}
       ORDER BY g.group_code ASC`,
      params
    );

    const data = rows
      .map((row) => {
        const subscriptions = num(row.subscriptions);
        const dividendCredit = num(row.dividend_credit);
        const prizePaid = num(row.prize_paid);
        const commission = num(row.commission);
        const prizePayable = num(row.prize_payable);
        const credit = subscriptions + dividendCredit;
        const debit = prizePaid + commission;
        return {
          groupId: Number(row.group_id),
          groupCode: row.group_code ?? '',
          groupName: row.group_name ?? '',
          branchName: row.branch_name ?? '',
          chitValue: num(row.chit_value),
          subscriptions,
          dividendCredit,
          prizePaid,
          commission,
          prizePending: Math.max(prizePayable - prizePaid, 0),
          debit,
          credit,
          balance: credit - debit,
        };
      })
      .filter((r) => r.debit || r.credit || r.prizePending)
      .map((r, idx) => ({ sno: idx + 1, ...r }));

    const totals = data.reduce(
      (acc, r) => ({
        subscriptions: acc.subscriptions + r.subscriptions,
        dividendCredit: acc.dividendCredit + r.dividendCredit,
        prizePaid: acc.prizePaid + r.prizePaid,
        commission: acc.commission + r.commission,
        prizePending: acc.prizePending + r.prizePending,
        debit: acc.debit + r.debit,
        credit: acc.credit + r.credit,
        balance: acc.balance + r.balance,
      }),
      {
        subscriptions: 0,
        dividendCredit: 0,
        prizePaid: 0,
        commission: 0,
        prizePending: 0,
        debit: 0,
        credit: 0,
        balance: 0,
      }
    );

    const payload = { company, branchName, asOnDate, groupChoice, data, totals };
    if (!data.length) {
      sendNoData(response, payload, 'No group transactions found');
      return;
    }
    sendSuccess(response, payload);
  })
);

/*
 * This function is used to define the loadPeriodReceipts type.
*/
const loadPeriodReceipts = async (args: {
  branchId: number | null;
  fromDate: string;
  toDate: string;
  groupId?: number | null;
}) => {
  const params: Array<string | number> = [args.fromDate, args.toDate];
  let where = `WHERE r.status = 'Active' AND r.receipt_date BETWEEN ? AND ?
                 AND r.group_id IS NOT NULL`;
  if (args.branchId) {
    where += ` AND r.branch_id = ?`;
    params.push(args.branchId);
  }
  if (args.groupId) {
    where += ` AND r.group_id = ?`;
    params.push(args.groupId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT r.receipt_date, r.group_id, r.group_member_id, r.receipt_amount,
            COALESCE(r.penalty, 0) + COALESCE(r.inc_charge, 0) + COALESCE(r.verif_charge, 0)
              + COALESCE(r.other_charges, 0) + COALESCE(r.bank_charges, 0) AS charges,
            COALESCE(r.mode, r.payment_mode, '') AS mode,
            g.group_code, g.group_name, COALESCE(b.branchName, '') AS branch_name
     FROM tblReceipt r
     INNER JOIN tblChitGroup g ON g.group_id = r.group_id
     LEFT JOIN tblBranch b ON b.branchID = g.branch_id
     ${where}
     ORDER BY r.receipt_date ASC, g.group_code ASC`,
    params
  );
  return rows;
};

/*
 * This function is used to define the periodFilters type.
*/
const periodFilters = (query: Record<string, unknown>) => {
  const fromDate = dateOrNull(query.fromDate);
  const toDate = dateOrNull(query.toDate) ?? today();
  if (!fromDate) throw AppError.validation('From date is required.');
  if (fromDate > toDate) throw AppError.validation('From date must be on or before To date.');
  return { fromDate, toDate };
};

/*
 * This function is used to define the ModeTotals type.
*/
type ModeTotals = { receipts: number; cash: number; cheque: number; online: number; charges: number; total: number };

/*
 * This function is used to define the emptyModeTotals type.
*/
const emptyModeTotals = (): ModeTotals => ({ receipts: 0, cash: 0, cheque: 0, online: 0, charges: 0, total: 0 });

/*
 * This function is used to define the addReceipt type.
*/
const addReceipt = (acc: ModeTotals, row: RowDataPacket) => {
  const amount = num(row.receipt_amount);
  acc.receipts += 1;
  acc[modeBucket(row.mode)] += amount;
  acc.charges += num(row.charges);
  acc.total += amount;
};

router.get(
  '/collection',
  asyncHandler(async (request, response) => {
    const { branchId } = resolveBranch(request.query);
    const { fromDate, toDate } = periodFilters(request.query);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const rows = await loadPeriodReceipts({ branchId, fromDate, toDate });

    const groups = new Map<
      number,
      ModeTotals & { groupId: number; groupCode: string; groupName: string; branchName: string; tickets: Set<number> }
    >();
    const totals = emptyModeTotals();
    for (const row of rows) {
      const groupId = Number(row.group_id);
      let g = groups.get(groupId);
      if (!g) {
        g = {
          ...emptyModeTotals(),
          groupId,
          groupCode: row.group_code ?? '',
          groupName: row.group_name ?? '',
          branchName: row.branch_name ?? '',
          tickets: new Set<number>(),
        };
        groups.set(groupId, g);
      }
      addReceipt(g, row);
      addReceipt(totals, row);
      if (row.group_member_id) g.tickets.add(Number(row.group_member_id));
    }

    const data = [...groups.values()]
      .sort((a, b) => a.groupCode.localeCompare(b.groupCode))
      .map(({ tickets, ...g }, idx) => ({ sno: idx + 1, ...g, ticketsPaid: tickets.size }));

    const payload = {
      company,
      branchName,
      fromDate,
      toDate,
      data,
      totals: { ...totals, ticketsPaid: data.reduce((n, g) => n + g.ticketsPaid, 0) },
    };
    if (!data.length) {
      sendNoData(response, payload, 'No collections in the selected period');
      return;
    }
    sendSuccess(response, payload);
  })
);

router.get(
  '/day-to-day',
  asyncHandler(async (request, response) => {
    const { branchId } = resolveBranch(request.query);
    const { fromDate, toDate } = periodFilters(request.query);
    const groupId = intOrNull(request.query.groupId);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);
    const rows = await loadPeriodReceipts({ branchId, fromDate, toDate, groupId });

    const days = new Map<string, ModeTotals & { date: string; groups: Set<number> }>();
    const totals = emptyModeTotals();
    for (const row of rows) {
      const date = isoDate(row.receipt_date) as string;
      let d = days.get(date);
      if (!d) {
        d = { ...emptyModeTotals(), date, groups: new Set<number>() };
        days.set(date, d);
      }
      addReceipt(d, row);
      addReceipt(totals, row);
      d.groups.add(Number(row.group_id));
    }

    let cumulative = 0;
    const data = [...days.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map(({ groups, ...d }, idx) => {
        cumulative += d.total;
        return { sno: idx + 1, ...d, groupCount: groups.size, cumulative };
      });

    const payload = {
      company,
      branchName,
      fromDate,
      toDate,
      data,
      totals: { ...totals, days: data.length, average: data.length ? totals.total / data.length : 0 },
    };
    if (!data.length) {
      sendNoData(response, payload, 'No collections in the selected period');
      return;
    }
    sendSuccess(response, payload);
  })
);

/**
 * Recovery analysis: arrears at the start of the period plus instalments falling due in it,
 * against what was collected in the period.
 */
router.get(
  '/recovery-analysis',
  asyncHandler(async (request, response) => {
    const { branchId } = resolveBranch(request.query);
    const { fromDate, toDate } = periodFilters(request.query);
    const groupChoice = strOrNull(request.query.groupChoice) ?? 'Running';
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const tickets = await loadTickets({ branchId, asOnDate: toDate, groupChoice });
    const ids = tickets.map((t) => t.groupMemberId);
    const openingDate = dayBefore(fromDate);
    const [beforeAggs, closingAggs, periodAggs] = await Promise.all([
      loadReceiptAggregates(ids, openingDate),
      loadReceiptAggregates(ids, toDate),
      loadReceiptAggregates(ids, toDate, fromDate),
    ]);

    const groups = new Map<
      number,
      {
        groupId: number;
        groupCode: string;
        groupName: string;
        branchName: string;
        tickets: number;
        openingArrears: number;
        currentDemand: number;
        totalDemand: number;
        collected: number;
        closingArrears: number;
      }
    >();

    for (const ticket of tickets) {
      const runningOpen = runningInst(ticket.commencementDate, openingDate, ticket.duration);
      const runningClose = runningInst(ticket.commencementDate, toDate, ticket.duration);
      const paidOpen = (beforeAggs.get(ticket.groupMemberId) ?? emptyAgg).paidUpTo;
      const paidClose = (closingAggs.get(ticket.groupMemberId) ?? emptyAgg).paidUpTo;
      const openingArrears = Math.max(runningOpen - paidOpen, 0) * ticket.monthlyInst;
      const currentDemand = Math.max(runningClose - runningOpen, 0) * ticket.monthlyInst;
      const closingArrears = Math.max(runningClose - paidClose, 0) * ticket.monthlyInst;
      const collected = (periodAggs.get(ticket.groupMemberId) ?? emptyAgg).amount;

      let g = groups.get(ticket.groupId);
      if (!g) {
        g = {
          groupId: ticket.groupId,
          groupCode: ticket.groupCode,
          groupName: ticket.groupName,
          branchName: ticket.branchName,
          tickets: 0,
          openingArrears: 0,
          currentDemand: 0,
          totalDemand: 0,
          collected: 0,
          closingArrears: 0,
        };
        groups.set(ticket.groupId, g);
      }
      g.tickets += 1;
      g.openingArrears += openingArrears;
      g.currentDemand += currentDemand;
      g.totalDemand += openingArrears + currentDemand;
      g.collected += collected;
      g.closingArrears += closingArrears;
    }

    const pct = (collected: number, demand: number) =>
      demand > 0 ? Math.round((collected / demand) * 10000) / 100 : collected > 0 ? 100 : 0;

    const data = [...groups.values()]
      .filter((g) => g.totalDemand || g.collected || g.closingArrears)
      .map((g, idx) => ({ sno: idx + 1, ...g, recoveryPct: pct(g.collected, g.totalDemand) }));

    const sums = data.reduce(
      (acc, g) => ({
        tickets: acc.tickets + g.tickets,
        openingArrears: acc.openingArrears + g.openingArrears,
        currentDemand: acc.currentDemand + g.currentDemand,
        totalDemand: acc.totalDemand + g.totalDemand,
        collected: acc.collected + g.collected,
        closingArrears: acc.closingArrears + g.closingArrears,
      }),
      { tickets: 0, openingArrears: 0, currentDemand: 0, totalDemand: 0, collected: 0, closingArrears: 0 }
    );

    const payload = {
      company,
      branchName,
      fromDate,
      toDate,
      groupChoice,
      data,
      totals: { ...sums, recoveryPct: pct(sums.collected, sums.totalDemand) },
    };
    if (!data.length) {
      sendNoData(response, payload, 'No demand or collections in the selected period');
      return;
    }
    sendSuccess(response, payload);
  })
);

/** Groups commenced in the period, with the auctions conducted in them up to the To date. */
router.get(
  '/auction-turnover',
  asyncHandler(async (request, response) => {
    const { branchId } = resolveBranch(request.query);
    const { fromDate, toDate } = periodFilters(request.query);
    const company = await loadCompany();
    const branchName = await loadBranchName(branchId);

    const params: Array<string | number> = [toDate, toDate, fromDate, toDate];
    let where = `WHERE COALESCE(gc.commencement_date, g.group_start_date) BETWEEN ? AND ?`;
    if (branchId) {
      where += ` AND g.branch_id = ?`;
      params.push(branchId);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.group_id,
         g.group_code,
         g.group_name,
         g.number_of_members,
         COALESCE(b.branchName, '') AS branch_name,
         COALESCE(gc.commencement_date, g.group_start_date) AS commencement_date,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, g.number_of_members, 0) AS duration,
         (
           SELECT COUNT(*) FROM tblChitGroupMember gm
           WHERE gm.group_id = g.group_id AND COALESCE(gm.member_status, '') <> 'Withdrawn'
         ) AS enrolled,
         a.auctions,
         a.turnover,
         a.bid_amount,
         a.commission,
         a.dividend,
         a.prize_payable,
         a.last_auction,
         (
           SELECT COALESCE(SUM(COALESCE(NULLIF(bp.paid_amt, 0), bp.amount, 0)), 0) FROM tblBidPayment bp
           WHERE bp.group_id = g.group_id AND bp.status = 'Active' AND bp.payment_date <= ?
         ) AS prize_paid
       FROM tblChitGroup g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
       LEFT JOIN (
         SELECT ae.group_id,
                COUNT(*) AS auctions,
                COALESCE(SUM(ae.chit_value), 0) AS turnover,
                COALESCE(SUM(ae.bid_amount), 0) AS bid_amount,
                COALESCE(SUM(ae.company_commission), 0) AS commission,
                COALESCE(SUM(ae.dividend), 0) AS dividend,
                COALESCE(SUM(COALESCE(NULLIF(ae.net_payable, 0), ae.bid_payable, 0)), 0) AS prize_payable,
                MAX(ae.auction_date) AS last_auction
         FROM tblAuctionEntry ae
         WHERE ae.status = 'Active' AND ae.auction_date <= ?
         GROUP BY ae.group_id
       ) a ON a.group_id = g.group_id
       ${where}
       ORDER BY commencement_date ASC, g.group_code ASC`,
      params
    );

    const data = rows.map((row, idx) => ({
      sno: idx + 1,
      groupId: Number(row.group_id),
      groupCode: row.group_code ?? '',
      groupName: row.group_name ?? '',
      branchName: row.branch_name ?? '',
      commencementDate: isoDate(row.commencement_date),
      chitValue: num(row.chit_value),
      duration: num(row.duration),
      members: num(row.number_of_members),
      enrolled: num(row.enrolled),
      auctions: num(row.auctions),
      lastAuction: isoDate(row.last_auction),
      turnover: num(row.turnover),
      bidAmount: num(row.bid_amount),
      commission: num(row.commission),
      dividend: num(row.dividend),
      prizePayable: num(row.prize_payable),
      prizePaid: num(row.prize_paid),
    }));

    const totals = data.reduce(
      (acc, r) => ({
        chitValue: acc.chitValue + r.chitValue,
        enrolled: acc.enrolled + r.enrolled,
        auctions: acc.auctions + r.auctions,
        turnover: acc.turnover + r.turnover,
        bidAmount: acc.bidAmount + r.bidAmount,
        commission: acc.commission + r.commission,
        dividend: acc.dividend + r.dividend,
        prizePayable: acc.prizePayable + r.prizePayable,
        prizePaid: acc.prizePaid + r.prizePaid,
      }),
      {
        chitValue: 0,
        enrolled: 0,
        auctions: 0,
        turnover: 0,
        bidAmount: 0,
        commission: 0,
        dividend: 0,
        prizePayable: 0,
        prizePaid: 0,
      }
    );

    const payload = { company, branchName, fromDate, toDate, data, totals };
    if (!data.length) {
      sendNoData(response, payload, 'No groups commenced in the selected period');
      return;
    }
    sendSuccess(response, payload);
  })
);

export default router;
