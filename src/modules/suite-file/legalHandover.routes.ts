/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the legal handover routes for the suite file.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const HANDOVER_STATUSES = ['Draft', 'Submitted', 'Accepted', 'Rejected'] as const;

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
  handoverId: Number(row.handover_id),
  handoverReference: row.handover_reference,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  chitGroupId: Number(row.chit_group_id),
  chitGroupCode: row.chit_group_code ?? null,
  chitGroupName: row.chit_group_name ?? null,
  groupMemberId: Number(row.group_member_id),
  memberId: Number(row.member_id),
  chitNumber: row.chit_number ?? null,
  subscriberName: row.subscriber_name,
  chitAgreementDate: row.chit_agreement_date ?? null,
  declarationDate: row.declaration_date ?? null,
  rateOfInterest: Number(row.rate_of_interest ?? 0),
  principalOutstanding: Number(row.principal_outstanding ?? 0),
  totalDues: Number(row.total_dues ?? 0),
  totalPaidAmount: Number(row.total_paid_amount ?? 0),
  interestAmount: Number(row.interest_amount ?? 0),
  penaltyAmount: Number(row.penalty_amount ?? 0),
  otherCharges: Number(row.other_charges ?? 0),
  totalClaimAmount: Number(row.total_claim_amount ?? 0),
  handoverDate: row.handover_date ?? null,
  legalDepartmentId: row.legal_department_id ? Number(row.legal_department_id) : null,
  legalDepartmentName: row.legal_department_name ?? null,
  assignedAdvocateId: row.assigned_advocate_id ? Number(row.assigned_advocate_id) : null,
  assignedAdvocateName: row.assigned_advocate_name ?? null,
  handoverRemarks: row.handover_remarks ?? null,
  supportingDocuments: row.supporting_documents ?? null,
  handoverStatus: row.handover_status,
  installmentHistory: row.installment_snapshot_json
    ? (JSON.parse(String(row.installment_snapshot_json)) as unknown[])
    : [],
  financialSnapshot: row.financial_snapshot_json
    ? (JSON.parse(String(row.financial_snapshot_json)) as Record<string, unknown>)
    : null,
  status: row.status,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const detailSelect = `
  h.*,
  b.branchName AS branch_name,
  g.group_code AS chit_group_code,
  g.group_name AS chit_group_name,
  d.department_name AS legal_department_name,
  adv.advocate_name AS assigned_advocate_name
`;

const detailJoins = `
  FROM tblLegalHandover h
  LEFT JOIN tblBranch b ON b.branchID = h.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = h.chit_group_id
  LEFT JOIN tblDepartment d ON d.department_id = h.legal_department_id
  LEFT JOIN tblAdvocate adv ON adv.advocate_id = h.assigned_advocate_id
`;

/*
 * This function is used to define the generateReference type.
*/
const generateReference = async () => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblLegalHandover`
  );
  return `LH${String(Number(rows[0]?.total ?? 0) + 1).padStart(3, '0')}`;
};

/*
 * This function is used to define the buildFinancePreview type.
*/
const buildFinancePreview = async (groupMemberId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       gm.group_member_id, gm.group_id, gm.member_id, gm.ticket_number, gm.enrollment_date,
       gm.subscription_amount, gm.member_status,
       ${memberNameExpr('m')} AS subscriber_name,
       g.branch_id, g.group_code, g.group_name, g.group_start_date,
       f.total_chit_value, f.monthly_subscription_amount, f.chit_duration_months,
       f.late_payment_penalty,
       (
         SELECT CONCAT_WS(', ',
           NULLIF(TRIM(ma.address_line1), ''),
           NULLIF(TRIM(ma.address_line2), ''),
           NULLIF(TRIM(ma.city), ''),
           NULLIF(TRIM(ma.district), ''),
           NULLIF(TRIM(ma.state), ''),
           NULLIF(TRIM(ma.pincode), '')
         )
         FROM tblMemberAddress ma
         WHERE ma.member_id = m.member_id
         ORDER BY CASE
           WHEN LOWER(ma.address_type) = 'current' THEN 1
           WHEN LOWER(ma.address_type) = 'residential' THEN 2
           ELSE 3
         END, ma.address_id ASC
         LIMIT 1
       ) AS member_address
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
  const totalDues = monthly * months;
  // Collection posting not wired yet — paid amount defaults to 0; installments illustrative empty.
  const totalPaidAmount = 0;
  const principalOutstanding = Math.max(0, totalDues - totalPaidAmount);
  const penaltyAmount = Number(row.late_payment_penalty ?? 0);
  const flAmount = Number(row.total_chit_value ?? totalDues);
  const paidInstallments = 0;
  const runningInstallment = Math.min(months, Math.max(1, paidInstallments + 1));
  const installmentHistory = Array.from({ length: Math.min(months, 12) }, (_, index) => ({
    installment: index + 1,
    dueAmount: monthly,
    paidAmount: 0,
    balance: monthly,
    status: 'Pending',
  }));

  const enrollment = row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null;
  const monthLabel = enrollment
    ? new Date(enrollment).toLocaleString('en-IN', { month: 'short', year: 'numeric' })
    : '';

  return {
    groupMemberId: Number(row.group_member_id),
    groupId: Number(row.group_id),
    memberId: Number(row.member_id),
    branchId: Number(row.branch_id),
    chitNumber: row.ticket_number ?? null,
    subscriberName: String(row.subscriber_name),
    memberAddress: row.member_address ? String(row.member_address) : null,
    chitAgreementDate: row.enrollment_date ?? row.group_start_date ?? null,
    chitGroupCode: row.group_code,
    chitGroupName: row.group_name,
    monthlySubscription: monthly,
    chitDurationMonths: months,
    totalChitValue: flAmount,
    principalOutstanding,
    totalDues,
    totalPaidAmount,
    penaltyAmount,
    interestAmount: 0,
    runningInstallment:
      months > 0
        ? `${runningInstallment}${monthLabel ? ` (${monthLabel})` : ''}`
        : null,
    paidUpTo: paidInstallments > 0 ? String(paidInstallments) : null,
    payable: totalDues,
    paid: totalPaidAmount,
    balance: principalOutstanding,
    flAmount,
    principalAmount: flAmount || principalOutstanding,
    dueFrom: null as string | null,
    dueDays: null as number | null,
    installmentHistory,
  };
};

router.use(requireAuthentication);

router.get(
  '/lookups/group-members',
  asyncHandler(async (request, response) => {
    const groupId = intOrNull(request.query.groupId);
    if (!groupId) throw AppError.validation('groupId is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         gm.group_member_id, gm.ticket_number, gm.member_id, gm.enrollment_date,
         gm.subscription_amount, gm.member_status,
         ${memberNameExpr('m')} AS subscriber_name,
         m.member_code
       FROM tblChitGroupMember gm
       INNER JOIN tblMember m ON m.member_id = gm.member_id
       WHERE gm.group_id = ?
       ORDER BY gm.ticket_number ASC, gm.group_member_id ASC`,
      [groupId]
    );

    const data = rows.map((row) => ({
      groupMemberId: Number(row.group_member_id),
      memberId: Number(row.member_id),
      memberCode: row.member_code ?? null,
      chitNumber: row.ticket_number ?? null,
      subscriberName: row.subscriber_name,
      enrollmentDate: row.enrollment_date ?? null,
      subscriptionAmount: Number(row.subscription_amount ?? 0),
      memberStatus: row.member_status,
    }));

    if (data.length === 0) {
      sendNoData(response, { data }, 'No subscribers found for chit group');
      return;
    }
    sendSuccess(response, { data });
  })
);

router.get(
  '/lookups/finance-preview',
  asyncHandler(async (request, response) => {
    const groupMemberId = intOrNull(request.query.groupMemberId);
    if (!groupMemberId) throw AppError.validation('groupMemberId is required.');
    const rate = numOrZero(request.query.rateOfInterest);
    const preview = await buildFinancePreview(groupMemberId);
    const interestAmount = Number(((preview.principalOutstanding * rate) / 100).toFixed(2));
    const otherCharges = 0;
    const totalClaimAmount = Number(
      (
        preview.principalOutstanding +
        interestAmount +
        preview.penaltyAmount +
        otherCharges
      ).toFixed(2)
    );
    sendSuccess(response, {
      ...preview,
      rateOfInterest: rate,
      interestAmount,
      otherCharges,
      totalClaimAmount,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const chitGroupId = intOrNull(request.query.chitGroupId);
    const handoverStatus =
      typeof request.query.handoverStatus === 'string'
        ? request.query.handoverStatus.trim()
        : '';
    const dateFrom =
      typeof request.query.dateFrom === 'string' ? request.query.dateFrom.trim() : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(200, Math.max(1, Number(request.query.pageSize ?? 50) || 50));
    const offset = (page - 1) * pageSize;

    const filters = [`h.status = 'Active'`, 'h.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(h.handover_reference LIKE ? OR h.subscriber_name LIKE ? OR h.chit_number LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like);
    }
    if (branchId) {
      filters.push('h.branch_id = ?');
      params.push(branchId);
    }
    if (chitGroupId) {
      filters.push('h.chit_group_id = ?');
      params.push(chitGroupId);
    }
    if (handoverStatus) {
      filters.push('h.handover_status = ?');
      params.push(handoverStatus);
    }
    if (dateFrom) {
      filters.push('DATE(COALESCE(h.handover_date, h.created_at)) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('DATE(COALESCE(h.handover_date, h.created_at)) <= ?');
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
       ORDER BY h.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
      handoverStatuses: HANDOVER_STATUSES,
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No legal handovers found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:handoverId',
  asyncHandler(async (request, response) => {
    const handoverId = Number(request.params.handoverId);
    if (!Number.isInteger(handoverId) || handoverId < 1) {
      throw AppError.invalid('Invalid handoverId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ${detailSelect} ${detailJoins} WHERE h.handover_id = ? AND h.isPublish = 1 LIMIT 1`,
      [handoverId]
    );
    if (!rows[0]) throw AppError.notFound('Legal handover not found.');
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
    const handoverStatus = emptyToNull(body.handoverStatus) ?? 'Draft';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!chitGroupId) throw AppError.validation('Chit group is required.');
    if (!groupMemberId) throw AppError.validation('Chit number / subscriber is required.');
    if (
      !HANDOVER_STATUSES.includes(handoverStatus as (typeof HANDOVER_STATUSES)[number])
    ) {
      throw AppError.validation('Invalid handover status.');
    }

    const preview = await buildFinancePreview(groupMemberId);
    if (preview.groupId !== chitGroupId || preview.branchId !== branchId) {
      throw AppError.validation('Subscriber does not belong to the selected branch/group.');
    }

    const rateOfInterest = numOrZero(body.rateOfInterest);
    const interestAmount =
      body.interestAmount !== undefined && body.interestAmount !== null && body.interestAmount !== ''
        ? numOrZero(body.interestAmount)
        : Number(((preview.principalOutstanding * rateOfInterest) / 100).toFixed(2));
    const otherCharges = numOrZero(body.otherCharges);
    const penaltyAmount =
      body.penaltyAmount !== undefined && body.penaltyAmount !== null && body.penaltyAmount !== ''
        ? numOrZero(body.penaltyAmount)
        : preview.penaltyAmount;
    const principalOutstanding =
      body.principalOutstanding !== undefined &&
      body.principalOutstanding !== null &&
      body.principalOutstanding !== ''
        ? numOrZero(body.principalOutstanding)
        : preview.principalOutstanding;
    const totalDues =
      body.totalDues !== undefined && body.totalDues !== null && body.totalDues !== ''
        ? numOrZero(body.totalDues)
        : preview.totalDues;
    const totalPaidAmount =
      body.totalPaidAmount !== undefined &&
      body.totalPaidAmount !== null &&
      body.totalPaidAmount !== ''
        ? numOrZero(body.totalPaidAmount)
        : preview.totalPaidAmount;
    const totalClaimAmount = Number(
      (principalOutstanding + interestAmount + penaltyAmount + otherCharges).toFixed(2)
    );

    if (handoverStatus !== 'Draft' && handoverStatus !== 'Rejected') {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT handover_id, handover_reference FROM tblLegalHandover
         WHERE chit_group_id = ? AND group_member_id = ?
           AND status = 'Active'
           AND handover_status IN ('Submitted', 'Accepted')
         LIMIT 1`,
        [chitGroupId, groupMemberId]
      );
      if (dup[0]) {
        throw AppError.exists(
          `Active handover ${dup[0].handover_reference} already exists for this case.`
        );
      }
    }

    const handoverReference = emptyToNull(body.handoverReference) ?? (await generateReference());
    const financialSnapshot = {
      rateOfInterest,
      principalOutstanding,
      totalDues,
      totalPaidAmount,
      interestAmount,
      penaltyAmount,
      otherCharges,
      totalClaimAmount,
      capturedAt: new Date().toISOString(),
    };
    const installmentSnapshot =
      Array.isArray(body.installmentHistory) && body.installmentHistory.length > 0
        ? body.installmentHistory
        : preview.installmentHistory;

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblLegalHandover (
         handover_reference, branch_id, chit_group_id, group_member_id, member_id, chit_number,
         subscriber_name, chit_agreement_date, declaration_date, rate_of_interest,
         principal_outstanding, total_dues, total_paid_amount, interest_amount, penalty_amount,
         other_charges, total_claim_amount, handover_date, legal_department_id,
         assigned_advocate_id, handover_remarks, supporting_documents, handover_status,
         financial_snapshot_json, installment_snapshot_json, status, created_by,
         createdBy, isActive, isPublish
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?, 1, 1)`,
      [
        handoverReference,
        branchId,
        chitGroupId,
        groupMemberId,
        preview.memberId,
        emptyToNull(body.chitNumber) ?? preview.chitNumber,
        emptyToNull(body.subscriberName) ?? preview.subscriberName,
        emptyToNull(body.chitAgreementDate) ?? preview.chitAgreementDate,
        emptyToNull(body.declarationDate),
        rateOfInterest,
        principalOutstanding,
        totalDues,
        totalPaidAmount,
        interestAmount,
        penaltyAmount,
        otherCharges,
        totalClaimAmount,
        emptyToNull(body.handoverDate),
        intOrNull(body.legalDepartmentId),
        intOrNull(body.assignedAdvocateId),
        emptyToNull(body.handoverRemarks),
        emptyToNull(body.supportingDocuments),
        handoverStatus,
        JSON.stringify(financialSnapshot),
        JSON.stringify(installmentSnapshot),
        request.user?.userId ?? null,
        request.user?.userId ?? null,
      ]
    );

    sendSuccess(
      response,
      { handoverId: Number(result.insertId), handoverReference },
      'Legal handover saved'
    );
  })
);

router.put(
  '/:handoverId',
  asyncHandler(async (request, response) => {
    const handoverId = Number(request.params.handoverId);
    if (!Number.isInteger(handoverId) || handoverId < 1) {
      throw AppError.invalid('Invalid handoverId.');
    }
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblLegalHandover WHERE handover_id = ? AND isPublish = 1 LIMIT 1`,
      [handoverId]
    );
    if (!existingRows[0]) throw AppError.notFound('Legal handover not found.');
    const existing = existingRows[0];
    const body = request.body as Record<string, unknown>;

    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const chitGroupId = intOrNull(body.chitGroupId) ?? Number(existing.chit_group_id);
    const groupMemberId = intOrNull(body.groupMemberId) ?? Number(existing.group_member_id);
    const handoverStatus =
      emptyToNull(body.handoverStatus) ?? String(existing.handover_status);

    if (
      !HANDOVER_STATUSES.includes(handoverStatus as (typeof HANDOVER_STATUSES)[number])
    ) {
      throw AppError.validation('Invalid handover status.');
    }

    const preview = await buildFinancePreview(groupMemberId);
    const rateOfInterest = numOrZero(
      body.rateOfInterest !== undefined ? body.rateOfInterest : existing.rate_of_interest
    );
    const principalOutstanding = numOrZero(
      body.principalOutstanding !== undefined
        ? body.principalOutstanding
        : existing.principal_outstanding
    );
    const totalDues = numOrZero(
      body.totalDues !== undefined ? body.totalDues : existing.total_dues
    );
    const totalPaidAmount = numOrZero(
      body.totalPaidAmount !== undefined ? body.totalPaidAmount : existing.total_paid_amount
    );
    const interestAmount = numOrZero(
      body.interestAmount !== undefined ? body.interestAmount : existing.interest_amount
    );
    const penaltyAmount = numOrZero(
      body.penaltyAmount !== undefined ? body.penaltyAmount : existing.penalty_amount
    );
    const otherCharges = numOrZero(
      body.otherCharges !== undefined ? body.otherCharges : existing.other_charges
    );
    const totalClaimAmount = Number(
      (principalOutstanding + interestAmount + penaltyAmount + otherCharges).toFixed(2)
    );

    if (handoverStatus !== 'Draft' && handoverStatus !== 'Rejected') {
      const [dup] = await pool.query<RowDataPacket[]>(
        `SELECT handover_id, handover_reference FROM tblLegalHandover
         WHERE chit_group_id = ? AND group_member_id = ?
           AND status = 'Active'
           AND handover_status IN ('Submitted', 'Accepted')
           AND handover_id <> ?
         LIMIT 1`,
        [chitGroupId, groupMemberId, handoverId]
      );
      if (dup[0]) {
        throw AppError.exists(
          `Active handover ${dup[0].handover_reference} already exists for this case.`
        );
      }
    }

    const shouldSnapshot =
      handoverStatus === 'Submitted' ||
      handoverStatus === 'Accepted' ||
      String(existing.handover_status) === 'Draft';

    const financialSnapshot = shouldSnapshot
      ? JSON.stringify({
          rateOfInterest,
          principalOutstanding,
          totalDues,
          totalPaidAmount,
          interestAmount,
          penaltyAmount,
          otherCharges,
          totalClaimAmount,
          capturedAt: new Date().toISOString(),
        })
      : existing.financial_snapshot_json;

    const installmentSnapshot = shouldSnapshot
      ? JSON.stringify(
          Array.isArray(body.installmentHistory) && body.installmentHistory.length > 0
            ? body.installmentHistory
            : preview.installmentHistory
        )
      : existing.installment_snapshot_json;

    await pool.query(
      `UPDATE tblLegalHandover SET
         branch_id = ?, chit_group_id = ?, group_member_id = ?, member_id = ?, chit_number = ?,
         subscriber_name = ?, chit_agreement_date = ?, declaration_date = ?, rate_of_interest = ?,
         principal_outstanding = ?, total_dues = ?, total_paid_amount = ?, interest_amount = ?,
         penalty_amount = ?, other_charges = ?, total_claim_amount = ?, handover_date = ?,
         legal_department_id = ?, assigned_advocate_id = ?, handover_remarks = ?,
         supporting_documents = ?, handover_status = ?, financial_snapshot_json = ?,
         installment_snapshot_json = ?, updatedBy = ?
       WHERE handover_id = ?`,
      [
        branchId,
        chitGroupId,
        groupMemberId,
        preview.memberId,
        emptyToNull(body.chitNumber) ?? preview.chitNumber,
        emptyToNull(body.subscriberName) ?? preview.subscriberName,
        emptyToNull(body.chitAgreementDate) ?? preview.chitAgreementDate,
        emptyToNull(body.declarationDate),
        rateOfInterest,
        principalOutstanding,
        totalDues,
        totalPaidAmount,
        interestAmount,
        penaltyAmount,
        otherCharges,
        totalClaimAmount,
        emptyToNull(body.handoverDate),
        intOrNull(body.legalDepartmentId),
        intOrNull(body.assignedAdvocateId),
        emptyToNull(body.handoverRemarks),
        emptyToNull(body.supportingDocuments),
        handoverStatus,
        financialSnapshot,
        installmentSnapshot,
        request.user?.userId ?? null,
        handoverId,
      ]
    );

    sendSuccess(response, { handoverId }, 'Legal handover updated');
  })
);

router.patch(
  '/:handoverId/status',
  asyncHandler(async (request, response) => {
    const handoverId = Number(request.params.handoverId);
    if (!Number.isInteger(handoverId) || handoverId < 1) {
      throw AppError.invalid('Invalid handoverId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT handover_id, status FROM tblLegalHandover WHERE handover_id = ? LIMIT 1`,
      [handoverId]
    );
    if (!rows[0]) throw AppError.notFound('Legal handover not found.');
    const next = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    await pool.query(`UPDATE tblLegalHandover SET status = ? WHERE handover_id = ?`, [
      next,
      handoverId,
    ]);
    sendSuccess(response, { handoverId, status: next }, 'Status updated');
  })
);

router.delete(
  '/:handoverId',
  asyncHandler(async (request, response) => {
    const handoverId = Number(request.params.handoverId);
    if (!Number.isInteger(handoverId) || handoverId < 1) {
      throw AppError.invalid('Invalid handoverId.');
    }
    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFile
       WHERE legal_handover_id = ? AND status = 'Active' AND isPublish = 1`,
      [handoverId]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation('Cannot delete a handover that is linked to an active suit file.');
    }
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblLegalHandover
       SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?
       WHERE handover_id = ? AND isPublish = 1`,
      [request.user?.userId ?? null, handoverId]
    );
    if (!result.affectedRows) throw AppError.notFound('Legal handover not found.');
    sendSuccess(response, { handoverId }, 'Legal handover deleted');
  })
);

export default router;
