/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the notice report routes for the notice reports.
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
 * This function is used to define the formatDisplayDate type.
*/
const formatDisplayDate = (value: string | null) =>
  value ? value.split('-').reverse().join('/') : '';

/*
 * This function is used to define the money type.
*/
const money = (value: number) =>
  Number(value || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

/*
 * This function is used to define the monthYearLabel type.
*/
const monthYearLabel = (value: string | null) => {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const names = [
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
  ];
  return `${names[d.getMonth()]} ${d.getFullYear()}`;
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
      noticeTypes: [
        'Certificate Of Posting',
        'Registered Post',
        'Book Post',
        'Courier',
        'Hand Delivery',
      ],
    });
  })
);

/*
 * This function is used to define the loadCompany type.
*/
const loadCompany = async () => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT company_name, company_address, phone_number, email_address
     FROM tblCompanySettings
     ORDER BY company_setting_id ASC
     LIMIT 1`
  );
  const row = rows[0];
  return {
    companyName: row?.company_name || 'THE BALUSSERY BENEFIT CHIT FUND PRIVATE LIMITED',
    companyAddress:
      row?.company_address ||
      'B-201, Brigade Majestic 26, 1st Main Road, Gandhi Nagar, BANGALORE',
    phoneNumber: row?.phone_number || '080-22268386, 22250735',
    emailAddress: row?.email_address || '',
  };
};

/*
 * This function is used to define the mailingHeader type.
*/
const mailingHeader = (noticeType: string) => {
  const lower = noticeType.toLowerCase();
  if (lower.includes('certificate')) return 'UNDER CERTIFICATE OF POSTING';
  if (lower.includes('book')) return 'BOOK POST';
  if (lower.includes('registered') || lower === 'p.r.l' || lower === 'prl') return 'P R L';
  return noticeType.toUpperCase();
};

/*
 * This function is used to define the shortMonth type.
*/
const shortMonth = (year: number, month: number) => {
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
 * This function is used to define the loadNoticeMembers type.
*/
const loadNoticeMembers = async (args: {
  branchId: number;
  groupId: number;
  ticketFrom?: number | null;
  ticketTo?: number | null;
  asOnDate?: string | null;
}) => {
  const params: Array<string | number> = [args.branchId, args.groupId];
  let where = `WHERE g.branch_id = ? AND g.group_id = ?
                 AND COALESCE(gm.member_status, '') NOT IN ('Withdrawn')`;

  if (args.ticketFrom != null) {
    where += ` AND CAST(gm.ticket_number AS UNSIGNED) >= ?`;
    params.push(args.ticketFrom);
  }
  if (args.ticketTo != null) {
    where += ` AND CAST(gm.ticket_number AS UNSIGNED) <= ?`;
    params.push(args.ticketTo);
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id,
       gm.ticket_number,
       gm.address_text,
       gm.member_status,
       m.member_name,
       g.group_code,
       COALESCE(gf.total_chit_value, 0) AS chit_value,
       COALESCE(gf.chit_duration_months, 0) AS duration,
       COALESCE(gf.monthly_subscription_amount, gm.subscription_amount, 0) AS monthly_inst,
       p.pso_number AS bye_law_no,
       ga.auction_day,
       ga.auction_time,
       gc.commencement_date,
       g.group_start_date,
       gr.guarantor_name,
       gr.mobile_number AS guarantor_mobile,
       (
         SELECT CONCAT_WS(', ',
           NULLIF(TRIM(ga.address_line1), ''),
           NULLIF(TRIM(ga.address_line2), ''),
           NULLIF(TRIM(ga.city), ''),
           NULLIF(TRIM(ga.district), ''),
           NULLIF(TRIM(ga.state), ''),
           NULLIF(TRIM(ga.pincode), '')
         )
         FROM tblGuarantorAddress ga
         WHERE ga.guarantor_id = gr.guarantor_id
         LIMIT 1
       ) AS guarantor_address,
       CASE
         WHEN EXISTS (
           SELECT 1 FROM tblAuctionEntry ae
           WHERE ae.group_member_id = gm.group_member_id AND ae.status = 'Active'
         ) THEN 'PS'
         ELSE 'NPS'
       END AS position,
       (
         SELECT COALESCE(MAX(r.installment_to), 0)
         FROM tblReceipt r
         WHERE r.group_member_id = gm.group_member_id AND r.status = 'Active'
       ) AS paid_up_to,
       (
         SELECT COALESCE(SUM(r.less_at_cr), 0)
         FROM tblReceipt r
         WHERE r.group_member_id = gm.group_member_id AND r.status = 'Active'
       ) AS less_at_cr,
       (
         SELECT COALESCE(SUM(r.penalty), 0)
         FROM tblReceipt r
         WHERE r.group_member_id = gm.group_member_id AND r.status = 'Active'
       ) AS penalty,
       (
         SELECT MIN(ae.auction_date)
         FROM tblAuctionEntry ae
         WHERE ae.group_id = g.group_id AND ae.status = 'Active'
       ) AS first_auction_date
     FROM tblChitGroupMember gm
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblMember m ON m.member_id = gm.member_id
     LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
     LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
     LEFT JOIN tblChitGroupAuction ga ON ga.group_id = g.group_id
     LEFT JOIN tblGroupCommencement gc ON gc.group_id = g.group_id
     LEFT JOIN tblGuarantor gr ON gr.guarantor_id = gm.guarantor_id
     ${where}
     ORDER BY CAST(gm.ticket_number AS UNSIGNED) ASC, gm.ticket_number ASC`,
    params
  );

  return rows;
};

/*
 * This function is used to define the loadDividends type.
*/
const loadDividends = async (groupId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT installment_no, dividend
     FROM tblAuctionEntry
     WHERE group_id = ? AND status = 'Active'
     ORDER BY auction_entry_id ASC`,
    [groupId]
  );
  const map = new Map<number, number>();
  for (const row of rows) map.set(num(row.installment_no), num(row.dividend));
  return map;
};

/*
 * This function is used to define the buildDueLines type.
*/
const buildDueLines = (args: {
  paidUpTo: number;
  running: number;
  monthly: number;
  commencement: string | null;
  dividends: Map<number, number>;
}) => {
  const lines: Array<{
    installment: number;
    month: string;
    subscription: number;
    dividend: number;
    netDue: number;
  }> = [];
  for (let inst = args.paidUpTo + 1; inst <= args.running; inst += 1) {
    const dividend = args.dividends.get(inst) ?? 0;
    let month = `Inst ${inst}`;
    if (args.commencement) {
      const d = new Date(args.commencement);
      d.setMonth(d.getMonth() + (inst - 1));
      month = shortMonth(d.getFullYear(), d.getMonth() + 1);
    }
    lines.push({
      installment: inst,
      month,
      subscription: args.monthly,
      dividend,
      netDue: Math.max(args.monthly - dividend, 0),
    });
  }
  return lines;
};

/*
 * This function is used to define the formatDueTable type.
*/
const formatDueTable = (lines: Array<{ installment: number; month: string; subscription: number; dividend: number; netDue: number }>) => {
  if (!lines.length) return 'Installment  month      subscription  dividend  Net Due\n(none)';
  const header = 'Installment  month      subscription  dividend  Net Due';
  const rows = lines.map(
    (l) =>
      `${String(l.installment).padEnd(12)}${l.month.padEnd(11)}${money(l.subscription).padStart(
        12
      )}  ${money(l.dividend).padStart(8)}  ${money(l.netDue)}`
  );
  return [header, ...rows].join('\n');
};

router.get(
  '/first-auction-letter',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const members = await loadNoticeMembers({ branchId, groupId, ticketFrom, ticketTo });

    const letters = members.map((row) => {
      const name = row.member_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const auctionDate =
        isoDate(row.first_auction_date) ||
        isoDate(row.commencement_date) ||
        isoDate(row.group_start_date) ||
        noticeDate;
      const auctionTime = row.auction_time
        ? String(row.auction_time).slice(0, 5)
        : 'as scheduled';
      const paidUpTo = num(row.paid_up_to);
      const balance = Math.max(num(row.monthly_inst) - 0, num(row.monthly_inst));
      const mailing =
        noticeType.toLowerCase().includes('certificate')
          ? 'UNDER CERTIFICATE OF POSTING'
          : noticeType.toUpperCase();

      const text = [
        mailing,
        '',
        `To`,
        `${name}`,
        `${chitRef}`,
        `${row.address_text || ''}`,
        '',
        `FROM ${company.companyName}`,
        company.companyAddress,
        `Phone: ${company.phoneNumber}`,
        '',
        '------------------------------',
        'FIRST AUCTION INTIMATION LETTER',
        '------------------------------',
        '',
        `Date: ${formatDisplayDate(noticeDate)}`,
        '',
        `Dear ${name},`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(num(row.chit_value))}, Months— ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        `We wish to inform you that the first auction of the above series will be held on ${formatDisplayDate(
          auctionDate
        )} at ${auctionTime}. Subsequent auctions will ordinarily be held on every ${
          row.auction_day || 'scheduled'
        } of the month at the same time.`,
        '',
        `To be eligible for allotment, please pay the balance sum of Rs. ${money(
          balance
        )} on or before the auction date. You are invited to participate in the first or subsequent auctions.`,
        '',
        'Thanking You,',
        'Yours Faithfully,',
        `For ${company.companyName}`,
        '',
        'Manager/Accountant',
      ]
        .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
        .join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        auctionDate,
        auctionTime,
        chitValue: num(row.chit_value),
        duration: num(row.duration),
        byeLawNo: row.bye_law_no ?? '',
        balanceDue: balance,
        paidUpTo,
        letterText: text,
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No members found for notice');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: { branchId, groupId, ticketFrom, ticketTo, noticeDate, noticeType },
    });
  })
);

router.get(
  '/no-auction-letter',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const members = await loadNoticeMembers({ branchId, groupId, ticketFrom, ticketTo });

    const letters = members.map((row) => {
      const name = row.member_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const companyInst = num(row.paid_up_to) + 1;
      const monthText = monthYearLabel(noticeDate);
      const installment = num(row.monthly_inst);
      const mailing =
        noticeType.toLowerCase().includes('certificate')
          ? 'UNDER CERTIFICATE OF POSTING'
          : noticeType.toUpperCase();

      const text = [
        mailing,
        '',
        `To`,
        `${row.group_code} / ${row.ticket_number}, ${name}`,
        `${row.address_text || ''}`,
        '',
        company.companyName,
        company.companyAddress,
        `Phone: ${company.phoneNumber}`,
        '',
        '------------------------------',
        'NO AUCTION INTIMATION LETTER',
        '------------------------------',
        '',
        `Date: ${formatDisplayDate(noticeDate)}`,
        '',
        `Dear ${name},`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(num(row.chit_value))}, Months- ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        `We wish to inform you that the company has, in pursuance with rule No. VI of the Agreement of chit, decided to draw its chit in the above mentioned series of which you are a member, in the month of ${monthText} (Installment No. ${companyInst}). Accordingly there would be no auction for the said series in the month of ${monthText}.`,
        '',
        `Hence, we request you to send your installment for the month of ${monthText} in full i.e. Rs. ${money(
          installment
        )} before ${formatDisplayDate(noticeDate)}.`,
        '',
        'Thanking You,',
        `Yours faithfully for ${company.companyName}`,
        '',
        'Manager/Accountant',
        '',
        mailing,
      ]
        .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
        .join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        companyInstallment: companyInst,
        monthYear: monthText,
        installmentAmount: installment,
        chitValue: num(row.chit_value),
        duration: num(row.duration),
        byeLawNo: row.bye_law_no ?? '',
        letterText: text,
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No members found for notice');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: { branchId, groupId, ticketFrom, ticketTo, noticeDate, noticeType },
    });
  })
);

router.get(
  '/open-auction-letter',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const auctionDate =
      dateOrNull(request.query.auctionDate) ?? noticeDate;
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const members = await loadNoticeMembers({ branchId, groupId, ticketFrom, ticketTo });
    const mailing = mailingHeader(noticeType);

    const letters = members.map((row) => {
      const name = row.member_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const balance = num(row.monthly_inst);
      const auctionTime = row.auction_time ? String(row.auction_time).slice(0, 5) : 'AM';
      const text = [
        mailing,
        '',
        `To`,
        `${name}`,
        `${chitRef}`,
        `${row.address_text || ''}`,
        '',
        `FROM ${company.companyName}`,
        company.companyAddress,
        `Phone: ${company.phoneNumber}`,
        '',
        '------------------------------',
        'OPEN AUCTION INTIMATION LETTER',
        '------------------------------',
        '',
        `Dear ${name}`,
        `Date: ${formatDisplayDate(noticeDate)}`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(num(row.chit_value))}, Months - ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        `We are glad to inform you, there are no bid offers in your above Chit Group. Therefore the open auction of the group will be held on ${formatDisplayDate(
          auctionDate
        )} at ${auctionTime}. You are requested to participate in the auction. And we request you to pay the balance sum of Rs. ${money(
          balance
        )} on or before ${formatDisplayDate(
          auctionDate
        )}. You are welcome to participate in Open auction.`,
        '',
        'Thanking You,',
        `Yours faithfully for ${company.companyName}`,
        '',
        'Manager/Accountant',
      ].join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        auctionDate,
        letterText: text,
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No members found for notice');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: { branchId, groupId, ticketFrom, ticketTo, noticeDate, auctionDate, noticeType },
    });
  })
);

router.get(
  '/year-ending-notice',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const dueDate = dateOrNull(request.query.dueDate) ?? noticeDate;
    const incidentalCharges = Number(request.query.incidentalCharges ?? 0) || 0;
    const noticeType = strOrNull(request.query.noticeType) ?? 'Book Post';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const members = await loadNoticeMembers({
      branchId,
      groupId,
      ticketFrom,
      ticketTo,
      asOnDate: dueDate,
    });
    const dividends = await loadDividends(groupId);
    const mailing = mailingHeader(noticeType);
    const fyLabel = `March-${String(dueDate).slice(0, 4)}`;

    const letters = members.map((row) => {
      const name = row.member_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const commencement = isoDate(row.commencement_date ?? row.group_start_date);
      const running = runningInstForDate(
        commencement,
        dueDate!,
        num(row.duration)
      );
      const paidUpTo = num(row.paid_up_to);
      const lines = buildDueLines({
        paidUpTo,
        running,
        monthly: num(row.monthly_inst),
        commencement,
        dividends,
      });
      const currentDue = lines.reduce((s, l) => s + l.netDue, 0);
      const previousDues = 0;
      const penalty = num(row.penalty);
      const lessAtCr = num(row.less_at_cr);
      const grandTotal = previousDues + currentDue + penalty + incidentalCharges - lessAtCr;

      const text = [
        mailing,
        '',
        `To`,
        `${chitRef}`,
        `${name}`,
        `${row.address_text || ''}`,
        '',
        `FROM: ${company.companyName}`,
        company.companyAddress,
        `Phone: ${company.phoneNumber}`,
        '',
        '------------------------------',
        'Year Ending Notice',
        '------------------------------',
        '',
        `Dear Mr. ${name}`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(num(row.chit_value))}, Months- ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        `As you are aware that 31st March is our Financial Year ending, and being a member of above mentioned chit group, you are requested to clear off your chit dues upto ${fyLabel} instalments as shown hereunder, for which we shall be very grateful to you.`,
        '',
        formatDueTable(lines),
        '',
        `Previous Dues: ${money(previousDues)}`,
        `Penalty: ${money(penalty)}`,
        `Incidental Charges: ${money(incidentalCharges)}`,
        `Less Amount at Credit: ${money(lessAtCr)}`,
        `Grand Total: ${money(grandTotal)}`,
        '',
        `Please clear the above dues on or before ${formatDisplayDate(dueDate)}.`,
        'We hope that you will co-operate in this regard as in the previous years.',
        '',
        `Yours faithfully for ${company.companyName}`,
        'Manager/Accountant',
      ].join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        letterText: text,
        grandTotal,
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No members found for notice');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: {
        branchId,
        groupId,
        ticketFrom,
        ticketTo,
        noticeDate,
        dueDate,
        incidentalCharges,
        noticeType,
      },
    });
  })
);

router.get(
  '/cheque-return-letter',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const chequeNo = strOrNull(request.query.chequeNo);
    const receiptNo = strOrNull(request.query.receiptNo);
    const chargeAmount = Number(request.query.chargeAmount ?? 0) || 0;
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chequeNo) throw AppError.validation('Cheque No is required.');

    const company = await loadCompany();
    const mailing = mailingHeader(noticeType);

    const params: Array<string | number> = [branchId, chequeNo];
    let where = `WHERE r.branch_id = ?
                   AND r.cheque_number = ?
                   AND COALESCE(r.status, 'Active') <> 'Cancelled'
                   AND COALESCE(r.cheque_number, '') <> ''`;
    if (receiptNo && receiptNo.toUpperCase() !== 'ALL' && receiptNo !== '--ALL--') {
      where += ` AND (
        CONCAT(COALESCE(r.receipt_series,''), '/', COALESCE(r.receipt_no,'')) = ?
        OR r.receipt_number = ?
        OR r.receipt_no = ?
      )`;
      params.push(receiptNo, receiptNo, receiptNo);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         r.receipt_date,
         r.receipt_series,
         r.receipt_no,
         r.receipt_number,
         r.cheque_number,
         r.cheque_date,
         r.cheque_bank,
         r.cheque_place,
         COALESCE(r.cheque_amount, r.receipt_amount, 0) AS cheque_amount,
         r.cheque_status,
         COALESCE(r.subscriber_name, m.member_name) AS subscriber_name,
         COALESCE(gm.address_text, '') AS address_text,
         g.group_code,
         COALESCE(r.ticket_number, gm.ticket_number) AS ticket_number,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, 0) AS duration,
         p.pso_number AS bye_law_no
       FROM tblReceipt r
       LEFT JOIN tblChitGroup g ON g.group_id = r.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = r.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       ${where}
       ORDER BY r.receipt_date DESC, r.receipt_id DESC
       LIMIT 20`,
      params
    );

    const letters = rows.map((row) => {
      const name = row.subscriber_name || 'Member';
      const chitRef = `${row.group_code || ''} / ${row.ticket_number || ''}`.trim();
      const receiptDisplay =
        row.receipt_series && row.receipt_no
          ? `${row.receipt_series} / ${row.receipt_no}`
          : row.receipt_number || row.receipt_no || '';
      const text = [
        mailing,
        '',
        `To`,
        `${chitRef}`,
        `*${name}`,
        `${row.address_text || ''}`,
        '',
        `FROM ${company.companyName}`,
        company.companyAddress,
        '',
        '------------------------------',
        'NOTICE REGARDING YOUR CHEQUE RETURN',
        '------------------------------',
        '',
        `Dear ${name}`,
        `Date: ${formatDisplayDate(noticeDate)}`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(num(row.chit_value))}, Month:- ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        `We regret to inform that your cheque No: ${row.cheque_number} dated : ${formatDisplayDate(
          isoDate(row.cheque_date)
        )} for Rs. ${money(num(row.cheque_amount))} drawn on Bank: ${
          row.cheque_bank || ''
        } towards subscription to the above Chit : ${chitRef} has been return by the bank with an endorsement I/F Kindly arrange payment of the amount of the cheque in cash or demand draft together with penalty and bank charges of Rs. ${money(
          chargeAmount
        )} immediately on receipts of this letter.`,
        '',
        `Please note that our Official Receipt No. ${receiptDisplay}, Date: ${formatDisplayDate(
          isoDate(row.receipt_date)
        )} issued in this regard stands cancelled. Hence forth payment of subscription may please be made either in cash or by D.D. only.`,
        '',
        'Please note that under the provision of Section 138B of negotiable Instruments Act we can/will initiate legal proceedings against you if you fail to pay the dishonoured cheque amount with in a WEEK from the date of this notice.',
        '',
        'We request your immediate response.',
        'Thanking You,',
        `Yours faithfully for ${company.companyName}`,
        'Manager/Accountant',
      ].join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        letterText: text,
        receiptNo: receiptDisplay,
        chequeNo: row.cheque_number ?? '',
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No cheque return records found');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: { branchId, chequeNo, receiptNo, chargeAmount, noticeDate, noticeType },
    });
  })
);

/*
 * This function is used to define the dueNoticeHandler type.
*/
const dueNoticeHandler = (kind: 'ucpl' | 'prl' | 'prlg' | 'final-reminder') =>
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const defaultsGreaterThan = Number(request.query.defaultsGreaterThan ?? 3) || 3;
    const incidentalCharges = Number(request.query.incidentalCharges ?? 25) || 0;
    const postIncCharges = String(request.query.postIncCharges ?? '') === '1';
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const members = await loadNoticeMembers({
      branchId,
      groupId,
      ticketFrom,
      ticketTo,
      asOnDate: noticeDate,
    });
    const dividends = await loadDividends(groupId);
    const mailing = mailingHeader(noticeType);
    const appliedInc = postIncCharges ? incidentalCharges : incidentalCharges;

    let filtered = members.filter((row) => {
      const commencement = isoDate(row.commencement_date ?? row.group_start_date);
      const running = runningInstForDate(commencement, noticeDate!, num(row.duration));
      const defaults = Math.max(running - num(row.paid_up_to), 0);
      return defaults >= defaultsGreaterThan;
    });

    if (kind === 'ucpl') {
      filtered = filtered.filter((row) => row.position === 'NPS');
    } else if (kind === 'prlg') {
      filtered = filtered.filter((row) => row.position === 'PS');
    }

    const titles: Record<typeof kind, string> = {
      ucpl: 'U C P L',
      prl: 'P R L',
      prlg: 'P R L G',
      'final-reminder': 'FINAL REMAINDER TO GUARANTOR',
    };

    const letters = filtered.map((row) => {
      const name = row.member_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const commencement = isoDate(row.commencement_date ?? row.group_start_date);
      const running = runningInstForDate(commencement, noticeDate!, num(row.duration));
      const paidUpTo = num(row.paid_up_to);
      const lines = buildDueLines({
        paidUpTo,
        running,
        monthly: num(row.monthly_inst),
        commencement,
        dividends,
      });
      const currentDue = lines.reduce((s, l) => s + l.netDue, 0);
      const previousDues =
        kind === 'prl' || kind === 'prlg' ? Math.max(currentDue - (lines[0]?.netDue ?? 0), 0) : 0;
      const penalty = num(row.penalty);
      const lessAtCr = num(row.less_at_cr);
      const totalDue =
        (kind === 'prl' || kind === 'prlg' ? previousDues + currentDue : currentDue) +
        penalty +
        appliedInc -
        lessAtCr;

      const recipientName =
        kind === 'final-reminder' ? row.guarantor_name || name : name;
      const recipientAddress =
        kind === 'final-reminder'
          ? row.guarantor_address || row.address_text || ''
          : row.address_text || '';

      let body = '';
      if (kind === 'ucpl') {
        body = `We regret to note that you have not paid the subscription installments falling in arrears as intimated earlier. You are hereby requested to remit the dues as detailed below immediately.`;
      } else if (kind === 'prl') {
        body = `We find that you have been ignoring our intimation cards regarding overdue payments. You are requested to clear the dues immediately as detailed below.`;
      } else if (kind === 'prlg') {
        body = `You have ignored our registered letters regarding overdue installments. Legal action will be taken with our Legal Adviser against you and your guarantors if payment is not made within a week.`;
      } else {
        body = `This is the final remainder to guarantor. The subscriber ${name} has stopped payments after ${paidUpTo} installments. As guarantor you are liable for the entire due amount. Legal action (filing a suite) will be initiated if payment is not received by ${formatDisplayDate(
          noticeDate
        )}.`;
      }

      const warnings =
        kind === 'prl' || kind === 'prlg'
          ? [
              '',
              '1. Guarantors will be informed of the default.',
              '2. The account may be handed over to our legal advisor.',
              '3. Further participation / benefits may be withheld until dues are cleared.',
            ]
          : [];

      const text = [
        kind === 'final-reminder' || kind === 'ucpl' ? mailing : titles[kind],
        '',
        `To`,
        kind === 'final-reminder' ? `SRI ${recipientName}` : `${chitRef}`,
        kind === 'final-reminder' ? '' : recipientName,
        recipientAddress,
        '',
        `FROM: ${company.companyName}`,
        company.companyAddress,
        `Phone: ${company.phoneNumber}`,
        '',
        '------------------------------',
        titles[kind],
        `Date: ${formatDisplayDate(noticeDate)}`,
        '------------------------------',
        '',
        `Dear ${kind === 'final-reminder' ? 'Sir' : `Mr. ${name}`}`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(num(row.chit_value))}, Months- ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        body,
        '',
        kind === 'final-reminder' ? 'PARTICULARS OF ARREARS' : '',
        formatDueTable(lines),
        '',
        `Previous Dues: ${money(previousDues)}`,
        `Penalty: ${money(penalty)}`,
        `Incidental Charges: ${money(appliedInc)}`,
        `Less Amount at Credit: ${money(lessAtCr)}`,
        `Total ${kind === 'ucpl' ? 'Payable Amount' : 'Due'}: ${money(totalDue)}`,
        ...warnings,
        '',
        `Yours faithfully for ${company.companyName}`,
        'Manager/Accountant',
      ]
        .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
        .join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: recipientAddress,
        mailingHeader: mailing,
        noticeDate,
        letterText: text,
        totalDue,
        position: row.position,
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No default members found for notice');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: {
        branchId,
        groupId,
        ticketFrom,
        ticketTo,
        noticeDate,
        defaultsGreaterThan,
        incidentalCharges: appliedInc,
        noticeType,
        kind,
      },
    });
  });

router.get('/ucpl', dueNoticeHandler('ucpl'));
router.get('/prl', dueNoticeHandler('prl'));
router.get('/prlg', dueNoticeHandler('prlg'));
router.get('/final-reminder', dueNoticeHandler('final-reminder'));

router.get(
  '/mrcl',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const defaultsGreaterThan = Number(request.query.defaultsGreaterThan ?? 3) || 3;
    const incidentalCharges = Number(request.query.incidentalCharges ?? 25) || 0;
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const mailing = mailingHeader(noticeType);

    const params: Array<string | number> = [branchId, groupId];
    let where = `WHERE rem.branch_id = ? AND rem.group_id = ? AND rem.status = 'Active'`;
    if (ticketFrom != null) {
      where += ` AND CAST(rem.ticket_number AS UNSIGNED) >= ?`;
      params.push(ticketFrom);
    }
    if (ticketTo != null) {
      where += ` AND CAST(rem.ticket_number AS UNSIGNED) <= ?`;
      params.push(ticketTo);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         rem.ticket_number,
         rem.subscriber_name,
         rem.removal_date,
         rem.subscription_amount,
         rem.charges,
         rem.boc,
         rem.net_payable,
         g.group_code,
         COALESCE(gf.total_chit_value, 0) AS chit_value,
         COALESCE(gf.chit_duration_months, 0) AS duration,
         p.pso_number AS bye_law_no,
         gm.address_text,
         rem.paid_up_to
       FROM tblMemberRemoval rem
       INNER JOIN tblChitGroup g ON g.group_id = rem.group_id
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = rem.group_member_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       ${where}
       ORDER BY CAST(rem.ticket_number AS UNSIGNED) ASC`,
      params
    );

    const letters = rows.map((row) => {
      const name = row.subscriber_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const chitValue = num(row.chit_value);
      const damage = chitValue * 0.05;
      const paid = num(row.subscription_amount);
      const oldCharges = num(row.charges) + num(row.boc);
      const deductions = damage + incidentalCharges + oldCharges;
      const netDue = paid - deductions;

      const text = [
        mailing,
        '',
        `To`,
        `${chitRef}`,
        `${name}`,
        `${row.address_text || ''}`,
        '',
        `FROM: ${company.companyName}`,
        company.companyAddress,
        `Phone: ${company.phoneNumber}`,
        '',
        '------------------------------',
        'M R C L',
        `Date: ${formatDisplayDate(noticeDate)}`,
        '------------------------------',
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(chitValue)}, Months- ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}.`,
        '',
        `Dear Mr. ${name}, As you have not paid the arrears we were constrained to remove you from membership on ${formatDisplayDate(
          isoDate(row.removal_date)
        )}. Please note that this is a confirmation notice of your removal from membership. Please further note that a sum of Rs. ${money(
          Math.abs(netDue)
        )} is due to us as detailed below payable on the termination of the chit or as per provisions of the A.P Chit Funds Act.`,
        '',
        `Actual amount paid by you: Rs. ${money(paid)}`,
        'Less:',
        `  5% of the chit amount towards damages for breach of contract: Rs. ${money(damage)}`,
        `  Incidental Charges: Rs. ${money(incidentalCharges)}`,
        `  Old Charges: Rs. ${money(oldCharges)}`,
        `  Subtotal: ${money(deductions)}`,
        `Net amount due to us: Rs. ${money(netDue)}`,
        '',
        `Yours faithfully for ${company.companyName}`,
        'Manager/Accountant',
      ].join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        letterText: text,
        defaultsGreaterThan,
      };
    });

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No removal confirmation records found');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: {
        branchId,
        groupId,
        ticketFrom,
        ticketTo,
        noticeDate,
        defaultsGreaterThan,
        incidentalCharges,
        noticeType,
      },
    });
  })
);

router.get(
  '/legal-notice',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const defaultsGreaterThan = Number(request.query.defaultsGreaterThan ?? 3) || 3;
    const incidentalCharges = Number(request.query.incidentalCharges ?? 25) || 0;
    const rateOfInterest = Number(request.query.rateOfInterest ?? 36) || 0;
    const dueDays = Number(request.query.dueDays ?? 20) || 20;
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';
    const postIncCharges = String(request.query.postIncCharges ?? '1') !== '0';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const mailing = mailingHeader(noticeType);
    const members = await loadNoticeMembers({ branchId, groupId, ticketFrom, ticketTo });
    const dividends = await loadDividends(groupId);
    const appliedInc = postIncCharges ? incidentalCharges : 0;

    const [auctionRows] = await pool.query<RowDataPacket[]>(
      `SELECT ae.group_member_id, ae.auction_date, ae.bid_amount, ae.bid_payable, ae.chit_value,
              ae.prized_subscriber_name, ae.ticket_number
       FROM tblAuctionEntry ae
       WHERE ae.group_id = ? AND ae.status = 'Active'
       ORDER BY ae.auction_date ASC`,
      [groupId]
    );
    const auctionByMember = new Map<number, RowDataPacket>();
    for (const row of auctionRows) {
      const key = Number(row.group_member_id || 0);
      if (key && !auctionByMember.has(key)) auctionByMember.set(key, row);
    }

    const [guarantorRows] = await pool.query<RowDataPacket[]>(
      `SELECT gm.group_member_id, gr.guarantor_name,
              (
                SELECT CONCAT_WS(', ',
                  NULLIF(TRIM(ga.address_line1), ''),
                  NULLIF(TRIM(ga.address_line2), ''),
                  NULLIF(TRIM(ga.city), ''),
                  NULLIF(TRIM(ga.state), ''),
                  NULLIF(TRIM(ga.pincode), '')
                )
                FROM tblGuarantorAddress ga
                WHERE ga.guarantor_id = gr.guarantor_id
                LIMIT 1
              ) AS guarantor_address
       FROM tblChitGroupMember gm
       LEFT JOIN tblGuarantor gr ON gr.guarantor_id = gm.guarantor_id
       WHERE gm.group_id = ?`,
      [groupId]
    );
    const guarantorByMember = new Map<number, RowDataPacket>();
    for (const row of guarantorRows) {
      guarantorByMember.set(Number(row.group_member_id), row);
    }

    const letters = members
      .map((row) => {
        const commencement = isoDate(row.commencement_date ?? row.group_start_date);
        const running = runningInstForDate(commencement, noticeDate!, num(row.duration));
        const paidUpTo = num(row.paid_up_to);
        const defaults = Math.max(running - paidUpTo, 0);
        if (defaults <= defaultsGreaterThan) return null;

        const lines = buildDueLines({
          paidUpTo,
          running,
          monthly: num(row.monthly_inst),
          commencement,
          dividends,
        });
        const balance = lines.reduce((s, l) => s + l.netDue, 0) + appliedInc;
        const interest = balance * (rateOfInterest / 100) * (dueDays / 365);
        const name = row.member_name || 'Member';
        const chitRef = `${row.group_code} / ${row.ticket_number}`;
        const auction = auctionByMember.get(Number(row.group_member_id));
        const g = guarantorByMember.get(Number(row.group_member_id));

        const parties = [
          `1. ${name}${row.address_text ? `, ${row.address_text}` : ''}`,
        ];
        if (g?.guarantor_name) {
          parties.push(
            `2. ${g.guarantor_name}${g.guarantor_address ? `, ${g.guarantor_address}` : ''} (Surety)`
          );
        }

        const text = [
          mailing,
          '',
          `To`,
          `${name}`,
          `${row.address_text || ''}`,
          '',
          `FROM: ${company.companyName}`,
          company.companyAddress,
          `Phone: ${company.phoneNumber}`,
          '',
          '------------------------------',
          'LEGAL NOTICE',
          `Date: ${formatDisplayDate(noticeDate)}`,
          '------------------------------',
          '',
          ...parties,
          '',
          `Under instructions from my client ${company.companyName}, I hereby issue this legal notice.`,
          '',
          `You, ${name}, are a member of Chit Series ${row.group_code}, Ticket No. ${row.ticket_number}, for Rs. ${money(
            num(row.chit_value)
          )}, monthly subscription Rs. ${money(num(row.monthly_inst))} for ${num(row.duration)} months.`,
          auction
            ? `Auction was held on ${formatDisplayDate(isoDate(auction.auction_date))} and prize amount was / is payable thereafter.`
            : 'You have defaulted on subscription installments despite several demands.',
          '',
          `You have paid only ${paidUpTo} installment(s). Outstanding balance is Rs. ${money(
            balance
          )} besides interest @ ${rateOfInterest}% p.a. for ${dueDays} days (Rs. ${money(
            interest
          )}) and incidental charges Rs. ${money(appliedInc)}.`,
          '',
          `You and your sureties are jointly and severally liable. Unless the entire amount is paid within ${dueDays} days of this notice, my client will initiate legal proceedings / suit for recovery at your risk as to costs.`,
          '',
          `Yours faithfully for ${company.companyName}`,
          'Manager / Legal Advisor',
        ].join('\n');

        return {
          ticketNumber: row.ticket_number ?? '',
          subscriberName: name,
          chitReference: chitRef,
          address: row.address_text ?? '',
          mailingHeader: mailing,
          noticeDate,
          letterText: text,
          totalDue: balance + interest,
        };
      })
      .filter(Boolean);

    if (!letters.length) {
      sendNoData(response, { letters, company }, 'No legal notice members found');
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: {
        branchId,
        groupId,
        noticeDate,
        defaultsGreaterThan,
        incidentalCharges: appliedInc,
        rateOfInterest,
        dueDays,
        noticeType,
      },
    });
  })
);

/*
 * This function is used to define the specimenHandler type.
*/
const specimenHandler = (kind: 'a' | 'b') =>
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const ticketFrom = intOrNull(request.query.ticketFrom);
    const ticketTo = intOrNull(request.query.ticketTo);
    const noticeDate = dateOrNull(request.query.noticeDate) ?? isoDate(new Date().toISOString());
    const formADate = dateOrNull(request.query.formADate);
    const daysAfterAuction = Number(request.query.daysAfterAuction ?? 15) || 15;
    const noticeType = strOrNull(request.query.noticeType) ?? 'Certificate Of Posting';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');

    const company = await loadCompany();
    const mailing = mailingHeader(noticeType);

    const qParams: Array<string | number> = [branchId, groupId, noticeDate!, daysAfterAuction];
    let where = `WHERE ae.branch_id = ? AND ae.group_id = ? AND ae.status = 'Active'
               AND ae.auction_date <= DATE_SUB(?, INTERVAL ? DAY)`;
    if (ticketFrom != null) {
      where += ` AND CAST(ae.ticket_number AS UNSIGNED) >= ?`;
      qParams.push(ticketFrom);
    }
    if (ticketTo != null) {
      where += ` AND CAST(ae.ticket_number AS UNSIGNED) <= ?`;
      qParams.push(ticketTo);
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         ae.ticket_number,
         ae.auction_date,
         ae.chit_value,
         ae.bid_amount,
         ae.bid_payable,
         ae.prized_subscriber_name,
         ae.bidder_name,
         g.group_code,
         COALESCE(gf.chit_duration_months, 0) AS duration,
         p.pso_number AS bye_law_no,
         m.member_name,
         gm.address_text,
         sfs.submission_date,
         sfa.approval_date
       FROM tblAuctionEntry ae
       INNER JOIN tblChitGroup g ON g.group_id = ae.group_id
       LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = g.group_id
       LEFT JOIN tblPso p ON p.group_id = g.group_id AND p.is_active = 1
       LEFT JOIN tblChitGroupMember gm ON gm.group_member_id = ae.group_member_id
       LEFT JOIN tblMember m ON m.member_id = gm.member_id
       LEFT JOIN tblSuretyFormSubmission sfs
         ON sfs.group_id = ae.group_id
        AND sfs.ticket_number = ae.ticket_number
        AND sfs.status = 'Active'
       LEFT JOIN tblSuretyFormApproval sfa
         ON sfa.group_id = ae.group_id
        AND sfa.ticket_number = ae.ticket_number
        AND sfa.status = 'Active'
       ${where}
         AND sfs.submission_id IS NULL
       ORDER BY CAST(ae.ticket_number AS UNSIGNED) ASC`,
      qParams
    );

    const title = kind === 'a' ? 'SPECIMEN - A' : 'SPECIMEN - B';
    const letters = rows.map((row) => {
      const name = row.prized_subscriber_name || row.member_name || row.bidder_name || 'Member';
      const chitRef = `${row.group_code} / ${row.ticket_number}`;
      const prize = num(row.chit_value);
      const discount = num(row.bid_amount);
      const auctionDate = isoDate(row.auction_date);

      const bodyA = `You became a prized Subscriber for Rs. ${money(
        prize
      )} with a discount of Rs. ${money(
        discount
      )} on the above ticket in the auction held on ${formatDisplayDate(
        auctionDate
      )}. You have not so far suggested the names of sureties or offered other acceptable security to enable you to draw the prized amount. We shall be glad if you will, in your own interests arrange to draw the prized amount by offering acceptable security.`;

      const bodyB = [
        `You became a prized Subscriber for Rs. ${money(prize)} with a discount of Rs. ${money(
          discount
        )} on the above ticket in the auction held on ${formatDisplayDate(auctionDate)}. Inspite of our reminder letter dated ${formatDisplayDate(
          formADate || noticeDate
        )} You have not so far drawn the prize amount.`,
        '',
        `In the above circumstances, asper the provisions of the A.P. Chitfund Act, the prize amount has been deposited in an approved bank in Current Account and you will be eligible to draw this amount only if your sureties are acceptable to us and when you choose to draw the prize Amount. Please also note that no interest shall be allowed on this amount. Further instalments payable by you, if any, outstanding will have to be deducted from this amount at the time of payment and you will be liable for any short fall of the subscriptions after adjusting the prize amount.`,
        '',
        'Please also note that:',
        'a. You have not submitted the sureties so far',
        'b. The sureties submitted by you are not acceptable. You are therefore advised to offer acceptable security and draw the prize amount.',
        'c. The surety form was sent to central office for prior approval',
        'd. The surety submitted by you are under verification',
        'e. The document was sent to Central Office for approval & payment will be made if approved',
        'f. Your document returned from Central Office required sureties',
      ].join('\n');

      const text = [
        kind === 'a' ? mailing : title,
        '',
        kind === 'a' ? 'To' : '',
        kind === 'a' ? chitRef : '',
        kind === 'a' ? `Mr. ${name}` : '',
        kind === 'a' ? `${row.address_text || ''}` : '',
        kind === 'a' ? '' : '',
        kind === 'a' ? `FROM: ${company.companyName}` : '',
        kind === 'a' ? company.companyAddress : '',
        kind === 'a' ? `Phone: ${company.phoneNumber}` : '',
        kind === 'a' ? '' : '',
        '------------------------------',
        title,
        `Date : ${formatDisplayDate(noticeDate)}`,
        '------------------------------',
        '',
        `Dear Mr. ${name}`,
        '',
        `Ref: Chit No. ${chitRef}, Rs. ${money(prize)}, Months- ${num(
          row.duration
        )}, Bye-Law No. ${row.bye_law_no || ''}`,
        '',
        kind === 'a' ? bodyA : bodyB,
        '',
        `for ${company.companyName}`,
        'Manager/Accountant',
      ]
        .filter((line, idx, arr) => !(line === '' && arr[idx - 1] === ''))
        .join('\n');

      return {
        ticketNumber: row.ticket_number ?? '',
        subscriberName: name,
        chitReference: chitRef,
        address: row.address_text ?? '',
        mailingHeader: mailing,
        noticeDate,
        letterText: text,
      };
    });

    if (!letters.length) {
      sendNoData(
        response,
        { letters, company },
        kind === 'a' ? 'No Specimen A members found' : 'No Specimen B members found'
      );
      return;
    }

    sendSuccess(response, {
      letters,
      company,
      filters: {
        branchId,
        groupId,
        noticeDate,
        formADate,
        daysAfterAuction,
        noticeType,
        kind,
      },
    });
  });

router.get('/specimen-a', specimenHandler('a'));
router.get('/specimen-b', specimenHandler('b'));

router.get(
  '/notices-issued-summary',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE p.branch_id = ? AND p.status = 'Active'`;
    const params: Array<string | number> = [branchId];
    const range = dateRange.toLowerCase();
    if (range === 'current month' || range === 'this month') {
      where += ` AND COALESCE(p.notice_date, p.transaction_date) >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`;
    } else if (range === 'current year' || range === 'this year') {
      where += ` AND COALESCE(p.notice_date, p.transaction_date) >= DATE_FORMAT(CURDATE(), '%Y-01-01')`;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT charge_name, notice_date, COUNT(*) AS issue_count, SUM(amount) AS amount
       FROM (
         SELECT 'Bank Charge' AS charge_name, COALESCE(p.notice_date, p.transaction_date) AS notice_date,
                p.bank_charge AS amount
         FROM tblPenalty p ${where} AND COALESCE(p.bank_charge, 0) > 0
         UNION ALL
         SELECT 'Inc Charge', COALESCE(p.notice_date, p.transaction_date), p.others_amount
         FROM tblPenalty p ${where} AND COALESCE(p.others_amount, 0) > 0
         UNION ALL
         SELECT 'PRL', COALESCE(p.notice_date, p.transaction_date), p.prl_amount
         FROM tblPenalty p ${where} AND COALESCE(p.prl_amount, 0) > 0
         UNION ALL
         SELECT 'UCPL', COALESCE(p.notice_date, p.transaction_date), p.ucpl_amount
         FROM tblPenalty p ${where} AND COALESCE(p.ucpl_amount, 0) > 0
         UNION ALL
         SELECT 'MRCL', COALESCE(p.notice_date, p.transaction_date), p.mrcl_amount
         FROM tblPenalty p ${where} AND COALESCE(p.mrcl_amount, 0) > 0
       ) x
       GROUP BY charge_name, notice_date
       ORDER BY notice_date ASC, charge_name ASC`,
      [...params, ...params, ...params, ...params, ...params]
    );

    const data = rows.map((row, idx) => ({
      sno: idx + 1,
      chargeName: row.charge_name,
      noOfIssues: num(row.issue_count),
      noticeDate: isoDate(row.notice_date),
      amount: num(row.amount),
    }));

    if (!data.length) {
      sendNoData(response, { data }, 'No notices issued summary found');
      return;
    }

    sendSuccess(response, { data, filters: { branchId, dateRange } });
  })
);

router.get(
  '/notices-issued-register',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const penalty = strOrNull(request.query.penalty) ?? 'All';
    const dateRange = strOrNull(request.query.dateRange) ?? 'Current Year';
    if (!branchId) throw AppError.validation('Branch is required.');

    let where = `WHERE p.branch_id = ? AND p.status = 'Active'`;
    const params: Array<string | number> = [branchId];
    const range = dateRange.toLowerCase();
    if (range === 'current month' || range === 'this month') {
      where += ` AND COALESCE(p.notice_date, p.transaction_date) >= DATE_FORMAT(CURDATE(), '%Y-%m-01')`;
    } else if (range === 'current year' || range === 'this year') {
      where += ` AND COALESCE(p.notice_date, p.transaction_date) >= DATE_FORMAT(CURDATE(), '%Y-01-01')`;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         p.notice_type,
         p.notice_date,
         p.transaction_date,
         p.ticket_number,
         p.member_name,
         p.bank_charge,
         p.prl_amount,
         p.others_amount,
         p.ucpl_amount,
         p.mrcl_amount,
         p.total_amount,
         g.group_code
       FROM tblPenalty p
       LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
       ${where}
       ORDER BY COALESCE(p.notice_date, p.transaction_date) ASC, p.penalty_id ASC`,
      params
    );

    const chargePairs = (row: RowDataPacket) => {
      const pairs: Array<{ chargeName: string; amount: number }> = [];
      if (num(row.bank_charge) > 0) pairs.push({ chargeName: 'Bank Charge', amount: num(row.bank_charge) });
      if (num(row.others_amount) > 0) pairs.push({ chargeName: 'Inc Charge', amount: num(row.others_amount) });
      if (num(row.prl_amount) > 0) pairs.push({ chargeName: 'PRL', amount: num(row.prl_amount) });
      if (num(row.ucpl_amount) > 0) pairs.push({ chargeName: 'UCPL', amount: num(row.ucpl_amount) });
      if (num(row.mrcl_amount) > 0) pairs.push({ chargeName: 'MRCL', amount: num(row.mrcl_amount) });
      if (!pairs.length && num(row.total_amount) > 0) {
        pairs.push({ chargeName: row.notice_type || 'Notice Charge', amount: num(row.total_amount) });
      }
      return pairs;
    };

    const data: Array<{
      sno: number;
      chargeName: string;
      noticeDate: string | null;
      chitReference: string;
      subscriberName: string;
      chargeValue: number;
    }> = [];

    for (const row of rows) {
      for (const pair of chargePairs(row)) {
        if (penalty !== 'All' && pair.chargeName.toLowerCase() !== penalty.toLowerCase()) continue;
        data.push({
          sno: data.length + 1,
          chargeName: pair.chargeName,
          noticeDate: isoDate(row.notice_date ?? row.transaction_date),
          chitReference: `${row.group_code || ''} / ${row.ticket_number || ''}`.trim(),
          subscriberName: row.member_name || '',
          chargeValue: pair.amount,
        });
      }
    }

    if (!data.length) {
      sendNoData(response, { data }, 'No notices issued register found');
      return;
    }

    sendSuccess(response, {
      data,
      filters: { branchId, penalty, dateRange },
      penalties: ['All', 'Bank Charge', 'Inc Charge', 'PRL', 'UCPL', 'MRCL'],
    });
  })
);

export default router;
