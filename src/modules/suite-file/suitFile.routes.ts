/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file routes for the suite file.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const CASE_STATUSES = [
  'Draft',
  'Filed',
  'Pending',
  'Hearing',
  'Judgment',
  'Settled',
  'Closed',
] as const;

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
 * This function is used to define the memberNameExpr type.
*/
const memberNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.member_name), ''), CONCAT('Member #', ${alias}.member_id))`;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  suitFileId: Number(row.suit_file_id),
  suitFileCode: row.suit_file_code,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  chitGroupId: Number(row.chit_group_id),
  chitGroupCode: row.chit_group_code ?? null,
  chitGroupName: row.chit_group_name ?? null,
  groupMemberId: Number(row.group_member_id),
  memberId: Number(row.member_id),
  chitNumber: row.chit_number ?? null,
  subscriberName: row.subscriber_name,
  chitReference: (() => {
    const group = row.chit_group_code ?? '';
    const chit = row.chit_number ?? '';
    if (group && chit) return `${group} - ${chit}`;
    return group || chit || '';
  })(),
  suitCauseId: row.suit_cause_id ? Number(row.suit_cause_id) : null,
  suitCauseName: row.suit_cause_name ?? null,
  courtId: row.court_id ? Number(row.court_id) : null,
  courtName: row.court_name ?? null,
  advocateId: row.advocate_id ? Number(row.advocate_id) : null,
  advocateName: row.advocate_name ?? null,
  suitNumber: row.suit_number ?? null,
  suitFileDate: row.suit_file_date ?? null,
  principalAmount: Number(row.principal_amount ?? 0),
  legalCostAmount: Number(row.legal_cost_amount ?? 0),
  incCharges: Number(row.inc_charges ?? 0),
  miscellaneous: Number(row.miscellaneous ?? 0),
  claimAmount: Number(row.claim_amount ?? 0),
  dueAmount: Number(row.due_amount ?? 0),
  paidUpTo: row.paid_up_to ?? null,
  chitAmount: Number(row.chit_amount ?? 0),
  lessPaid: Number(row.less_paid ?? 0),
  lessAtCredit: Number(row.less_at_credit ?? 0),
  previousDue: Number(row.previous_due ?? 0),
  interestAmount: Number(row.interest_amount ?? 0),
  legalNoticeDate: row.legal_notice_date ?? null,
  caseStatus: row.case_status,
  documentSuitAgreement: row.document_suit_agreement ?? null,
  documentPaymentStatement: row.document_payment_statement ?? null,
  documentLegalNotice: row.document_legal_notice ?? null,
  documentCourtFiling: row.document_court_filing ?? null,
  documentOther: row.document_other ?? null,
  legalHandoverId: row.legal_handover_id ? Number(row.legal_handover_id) : null,
  remarks: row.remarks ?? null,
  status: row.status,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const detailSelect = `
  sf.*,
  b.branchName AS branch_name,
  g.group_code AS chit_group_code,
  g.group_name AS chit_group_name,
  sc.suit_cause_name,
  c.court_name,
  a.advocate_name
`;

const detailJoins = `
  FROM tblSuitFile sf
  LEFT JOIN tblBranch b ON b.branchID = sf.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = sf.chit_group_id
  LEFT JOIN tblSuitCause sc ON sc.suit_cause_id = sf.suit_cause_id
  LEFT JOIN tblCourt c ON c.court_id = sf.court_id
  LEFT JOIN tblAdvocate a ON a.advocate_id = sf.advocate_id
`;

/*
 * This function is used to define the generateCode type.
*/
const generateCode = async () => {
  const [rows] = await pool.query<RowDataPacket[]>(`SELECT COUNT(*) AS total FROM tblSuitFile`);
  return `SF${String(Number(rows[0]?.total ?? 0) + 1).padStart(3, '0')}`;
};

/*
 * This function is used to define the loadSubscriber type.
*/
const loadSubscriber = async (groupMemberId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number, gm.subscription_amount,
       ${memberNameExpr('m')} AS subscriber_name,
       g.branch_id,
       f.total_chit_value, f.monthly_subscription_amount, f.chit_duration_months
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     LEFT JOIN tblChitGroupFinancial f ON f.group_id = g.group_id
     WHERE gm.group_member_id = ?
     LIMIT 1`,
    [groupMemberId]
  );
  if (!rows[0]) throw AppError.notFound('Chit subscriber not found.');
  const row = rows[0];
  const months = Number(row.chit_duration_months ?? 0) || 0;
  const monthly = Number(row.subscription_amount ?? row.monthly_subscription_amount ?? 0);
  const chitAmount = Number(row.total_chit_value ?? monthly * months);
  const lessPaid = 0;
  const lessAtCredit = 0;
  const previousDue = 0;
  const principalAmount = Math.max(0, chitAmount - lessPaid - lessAtCredit);
  return {
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    memberId: Number(row.member_id),
    branchId: Number(row.branch_id),
    chitNumber: row.ticket_number ?? null,
    subscriberName: String(row.subscriber_name),
    chitAmount,
    lessPaid,
    lessAtCredit,
    previousDue,
    principalAmount,
  };
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const chitGroupId = intOrNull(request.query.chitGroupId);
    const caseStatus =
      typeof request.query.caseStatus === 'string' ? request.query.caseStatus.trim() : '';
    const dateFrom =
      typeof request.query.dateFrom === 'string' ? request.query.dateFrom.trim() : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = [`sf.status = 'Active'`, 'sf.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(sf.suit_file_code LIKE ? OR sf.subscriber_name LIKE ? OR sf.suit_number LIKE ? OR sf.chit_number LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (branchId) {
      filters.push('sf.branch_id = ?');
      params.push(branchId);
    }
    if (chitGroupId) {
      filters.push('sf.chit_group_id = ?');
      params.push(chitGroupId);
    }
    if (caseStatus) {
      filters.push('sf.case_status = ?');
      params.push(caseStatus);
    }
    if (dateFrom) {
      filters.push('DATE(COALESCE(sf.suit_file_date, sf.created_at)) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('DATE(COALESCE(sf.suit_file_date, sf.created_at)) <= ?');
      params.push(dateTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total ${detailJoins} WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect} ${detailJoins}
       WHERE ${where}
       ORDER BY sf.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      caseStatuses: CASE_STATUSES,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No suit files found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:suitFileId',
  asyncHandler(async (request, response) => {
    const suitFileId = Number(request.params.suitFileId);
    if (!Number.isInteger(suitFileId) || suitFileId < 1) {
      throw AppError.invalid('Invalid suitFileId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect} ${detailJoins} WHERE sf.suit_file_id = ? AND sf.isPublish = 1 LIMIT 1`,
      [suitFileId]
    );
    if (!rows[0]) throw AppError.notFound('Suit file not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const chitGroupId = intOrNull(body.chitGroupId);
    const groupMemberId = intOrNull(body.groupMemberId);
    const caseStatus = emptyToNull(body.caseStatus) ?? 'Draft';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chitGroupId) throw AppError.validation('Chit group is required.');
    if (!groupMemberId) throw AppError.validation('Chit number / subscriber is required.');
    if (!CASE_STATUSES.includes(caseStatus as (typeof CASE_STATUSES)[number])) {
      throw AppError.validation('Invalid case status.');
    }

    const subscriber = await loadSubscriber(groupMemberId);
    if (subscriber.groupId !== chitGroupId || subscriber.branchId !== branchId) {
      throw AppError.validation('Subscriber does not belong to the selected branch/group.');
    }

    const principalAmount =
      body.principalAmount !== undefined && body.principalAmount !== ''
        ? numOrZero(body.principalAmount)
        : subscriber.principalAmount;
    const legalCostAmount = numOrZero(body.legalCostAmount);
    const incCharges = numOrZero(body.incCharges);
    const miscellaneous = numOrZero(body.miscellaneous);
    const interestAmount = numOrZero(body.interestAmount);
    const lessPaid =
      body.lessPaid !== undefined && body.lessPaid !== ''
        ? numOrZero(body.lessPaid)
        : subscriber.lessPaid;
    const lessAtCredit =
      body.lessAtCredit !== undefined && body.lessAtCredit !== ''
        ? numOrZero(body.lessAtCredit)
        : subscriber.lessAtCredit;
    const previousDue =
      body.previousDue !== undefined && body.previousDue !== ''
        ? numOrZero(body.previousDue)
        : subscriber.previousDue;
    const chitAmount =
      body.chitAmount !== undefined && body.chitAmount !== ''
        ? numOrZero(body.chitAmount)
        : subscriber.chitAmount;
    const computedClaim = Number(
      (
        principalAmount +
        legalCostAmount +
        incCharges +
        miscellaneous +
        interestAmount
      ).toFixed(2)
    );
    const claimAmount =
      body.claimAmount !== undefined && body.claimAmount !== ''
        ? numOrZero(body.claimAmount)
        : computedClaim;
    const dueAmount = Number(Math.max(0, claimAmount - lessPaid - lessAtCredit).toFixed(2));

    const suitFileCode = emptyToNull(body.suitFileCode) ?? (await generateCode());

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblSuitFile (
         suit_file_code, branch_id, chit_group_id, group_member_id, member_id, chit_number,
         subscriber_name, suit_cause_id, court_id, advocate_id, suit_number, suit_file_date,
         principal_amount, legal_cost_amount, inc_charges, miscellaneous, claim_amount, due_amount,
         paid_up_to, chit_amount, less_paid, less_at_credit, previous_due, interest_amount,
         legal_notice_date, case_status, document_suit_agreement, document_payment_statement,
         document_legal_notice, document_court_filing, document_other, legal_handover_id, remarks,
         status, created_by, createdBy, isActive, isPublish
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?, 1, 1)`,
      [
        suitFileCode,
        branchId,
        chitGroupId,
        groupMemberId,
        subscriber.memberId,
        emptyToNull(body.chitNumber) ?? subscriber.chitNumber,
        emptyToNull(body.subscriberName) ?? subscriber.subscriberName,
        intOrNull(body.suitCauseId),
        intOrNull(body.courtId),
        intOrNull(body.advocateId),
        emptyToNull(body.suitNumber),
        emptyToNull(body.suitFileDate),
        principalAmount,
        legalCostAmount,
        incCharges,
        miscellaneous,
        claimAmount,
        dueAmount,
        emptyToNull(body.paidUpTo),
        chitAmount,
        lessPaid,
        lessAtCredit,
        previousDue,
        interestAmount,
        emptyToNull(body.legalNoticeDate),
        caseStatus,
        emptyToNull(body.documentSuitAgreement),
        emptyToNull(body.documentPaymentStatement),
        emptyToNull(body.documentLegalNotice),
        emptyToNull(body.documentCourtFiling),
        emptyToNull(body.documentOther),
        intOrNull(body.legalHandoverId),
        emptyToNull(body.remarks),
        request.user?.userId ?? null,
        request.user?.userId ?? null,
      ]
    );

    sendSuccess(
      response,
      { suitFileId: Number(result.insertId), suitFileCode },
      'Suit file saved'
    );
  })
);

router.put(
  '/:suitFileId',
  asyncHandler(async (request, response) => {
    const suitFileId = Number(request.params.suitFileId);
    if (!Number.isInteger(suitFileId) || suitFileId < 1) {
      throw AppError.invalid('Invalid suitFileId.');
    }
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblSuitFile WHERE suit_file_id = ? AND isPublish = 1 LIMIT 1`,
      [suitFileId]
    );
    if (!existingRows[0]) throw AppError.notFound('Suit file not found.');
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;

    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const chitGroupId = intOrNull(body.chitGroupId) ?? Number(existing.chit_group_id);
    const groupMemberId = intOrNull(body.groupMemberId) ?? Number(existing.group_member_id);
    const caseStatus = emptyToNull(body.caseStatus) ?? String(existing.case_status);

    if (!CASE_STATUSES.includes(caseStatus as (typeof CASE_STATUSES)[number])) {
      throw AppError.validation('Invalid case status.');
    }

    const subscriber = await loadSubscriber(groupMemberId);
    const principalAmount = numOrZero(
      body.principalAmount !== undefined ? body.principalAmount : existing.principal_amount
    );
    const legalCostAmount = numOrZero(
      body.legalCostAmount !== undefined ? body.legalCostAmount : existing.legal_cost_amount
    );
    const incCharges = numOrZero(
      body.incCharges !== undefined ? body.incCharges : existing.inc_charges
    );
    const miscellaneous = numOrZero(
      body.miscellaneous !== undefined ? body.miscellaneous : existing.miscellaneous
    );
    const interestAmount = numOrZero(
      body.interestAmount !== undefined ? body.interestAmount : existing.interest_amount
    );
    const lessPaid = numOrZero(
      body.lessPaid !== undefined ? body.lessPaid : existing.less_paid
    );
    const lessAtCredit = numOrZero(
      body.lessAtCredit !== undefined ? body.lessAtCredit : existing.less_at_credit
    );
    const previousDue = numOrZero(
      body.previousDue !== undefined ? body.previousDue : existing.previous_due
    );
    const chitAmount = numOrZero(
      body.chitAmount !== undefined ? body.chitAmount : existing.chit_amount
    );
    const computedClaim = Number(
      (
        principalAmount +
        legalCostAmount +
        incCharges +
        miscellaneous +
        interestAmount
      ).toFixed(2)
    );
    const claimAmount =
      body.claimAmount !== undefined && body.claimAmount !== ''
        ? numOrZero(body.claimAmount)
        : computedClaim;
    const dueAmount = Number(Math.max(0, claimAmount - lessPaid - lessAtCredit).toFixed(2));

    await pool.query(
      `UPDATE tblSuitFile SET
         branch_id = ?, chit_group_id = ?, group_member_id = ?, member_id = ?, chit_number = ?,
         subscriber_name = ?, suit_cause_id = ?, court_id = ?, advocate_id = ?, suit_number = ?,
         suit_file_date = ?, principal_amount = ?, legal_cost_amount = ?, inc_charges = ?,
         miscellaneous = ?, claim_amount = ?, due_amount = ?, paid_up_to = ?, chit_amount = ?,
         less_paid = ?, less_at_credit = ?, previous_due = ?, interest_amount = ?,
         legal_notice_date = ?, case_status = ?, document_suit_agreement = ?,
         document_payment_statement = ?, document_legal_notice = ?, document_court_filing = ?,
         document_other = ?, legal_handover_id = ?, remarks = ?, updatedBy = ?
       WHERE suit_file_id = ?`,
      [
        branchId,
        chitGroupId,
        groupMemberId,
        subscriber.memberId,
        emptyToNull(body.chitNumber) ?? subscriber.chitNumber,
        emptyToNull(body.subscriberName) ?? subscriber.subscriberName,
        intOrNull(body.suitCauseId),
        intOrNull(body.courtId),
        intOrNull(body.advocateId),
        emptyToNull(body.suitNumber),
        emptyToNull(body.suitFileDate),
        principalAmount,
        legalCostAmount,
        incCharges,
        miscellaneous,
        claimAmount,
        dueAmount,
        emptyToNull(body.paidUpTo),
        chitAmount,
        lessPaid,
        lessAtCredit,
        previousDue,
        interestAmount,
        body.legalNoticeDate !== undefined
          ? emptyToNull(body.legalNoticeDate)
          : (existing.legal_notice_date ?? null),
        caseStatus,
        emptyToNull(body.documentSuitAgreement),
        emptyToNull(body.documentPaymentStatement),
        emptyToNull(body.documentLegalNotice),
        emptyToNull(body.documentCourtFiling),
        emptyToNull(body.documentOther),
        intOrNull(body.legalHandoverId),
        emptyToNull(body.remarks),
        request.user?.userId ?? null,
        suitFileId,
      ]
    );

    sendSuccess(response, { suitFileId }, 'Suit file updated');
  })
);

router.patch(
  '/:suitFileId/status',
  asyncHandler(async (request, response) => {
    const suitFileId = Number(request.params.suitFileId);
    if (!Number.isInteger(suitFileId) || suitFileId < 1) {
      throw AppError.invalid('Invalid suitFileId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT suit_file_id, status FROM tblSuitFile WHERE suit_file_id = ? LIMIT 1`,
      [suitFileId]
    );
    if (!rows[0]) throw AppError.notFound('Suit file not found.');
    const next = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    await pool.query(`UPDATE tblSuitFile SET status = ? WHERE suit_file_id = ?`, [
      next,
      suitFileId,
    ]);
    sendSuccess(response, { suitFileId, status: next }, 'Status updated');
  })
);

router.delete(
  '/:suitFileId',
  asyncHandler(async (request, response) => {
    const suitFileId = Number(request.params.suitFileId);
    if (!Number.isInteger(suitFileId) || suitFileId < 1) {
      throw AppError.invalid('Invalid suitFileId.');
    }
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSuitFile
       SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?
       WHERE suit_file_id = ? AND isPublish = 1`,
      [request.user?.userId ?? null, suitFileId]
    );
    if (!result.affectedRows) throw AppError.notFound('Suit file not found.');
    sendSuccess(response, { suitFileId }, 'Suit file deleted');
  })
);

export default router;
