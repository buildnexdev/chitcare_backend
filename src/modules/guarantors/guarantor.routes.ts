/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the guarantor routes for the guarantors.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { nextBranchScopedCode } from '../../shared/branchCode';
import { encryptField, lastDigits, maskAadhaar, maskPan } from '../../shared/fieldEncryption';

const router = Router();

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
 * This function is used to define the numOrNull type.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/*
 * This function is used to define the dateOrNull type.
*/
const dateOrNull = (value: unknown) => emptyToNull(value);

const RELATIONSHIPS = [
  'Father',
  'Mother',
  'Husband / Wife',
  'Brother / Sister',
  'Relative',
  'Friend',
  'Business Partner',
  'Other',
] as const;

/*
 * This function is used to define the generateGuarantorCode type.
*/
const generateGuarantorCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblGuarantor WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `GR-${year}-${String(next).padStart(4, '0')}`;
};

const META_START = '---GUARANTOR_META---';
const META_END = '---END_GUARANTOR_META---';

/*
 * This function is used to define the parseGuarantorMeta type.
*/
const parseGuarantorMeta = (remarks: unknown) => {
  const raw = typeof remarks === 'string' ? remarks : '';
  const start = raw.indexOf(META_START);
  const end = raw.indexOf(META_END);
  if (start < 0 || end < 0 || end <= start) return {} as Record<string, unknown>;
  try {
    return JSON.parse(raw.slice(start + META_START.length, end).trim()) as Record<string, unknown>;
  } catch {
    return {} as Record<string, unknown>;
  }
};

/*
 * This function is used to define the activityFromMeta type.
*/
const activityFromMeta = (meta: Record<string, unknown>) => {
  const flags: string[] = [];
  if (meta.introducedAsMember) flags.push('M');
  if (meta.introducedAsGuarantor) flags.push('G');
  if (meta.introducedAsAgent) flags.push('A');
  if (meta.introducedAsStaff) flags.push('S');
  if (!flags.length && meta.introducedAsAll) return 'M, G, A, S';
  return flags.join(', ') || 'G';
};

/*
 * This function is used to define the mapListRow type.
*/
const mapListRow = (row: RowDataPacket) => {
  const meta = parseGuarantorMeta(row.remarks);
  return {
    guarantorId: Number(row.guarantor_id),
    guarantorCode: row.guarantor_code,
    guarantorName: row.guarantor_name,
    guarantorType: row.guarantor_type,
    mobileNumber: row.mobile_number,
    fatherHusbandName: row.father_husband_name ?? null,
    place: row.place_city ?? row.city ?? null,
    branchId: row.branch_id ? Number(row.branch_id) : null,
    branchName: row.branch_name ?? null,
    branchCode: row.branch_code ?? null,
    panMasked: maskPan(null, row.pan_last4),
    kycStatus: row.kyc_status ?? 'Pending',
    verificationStatus: row.verification_status ?? 'Pending',
    linkedMembers: Number(row.linked_members ?? 0),
    activeGuarantees: Number(row.active_guarantees ?? 0),
    totalGuaranteeAmount: Number(row.total_guarantee_amount ?? 0),
    guarantorStatus: row.guarantor_status,
    createdAt: row.created_at ?? null,
    activity: activityFromMeta(meta),
    remarks: row.remarks ?? null,
  };
};

/*
 * This function is used to define the mapMapping type.
*/
const mapMapping = (row: RowDataPacket) => ({
  mappingId: Number(row.mapping_id),
  guarantorId: Number(row.guarantor_id),
  memberId: Number(row.member_id),
  memberCode: row.member_code ?? null,
  memberName: row.member_name ?? null,
  chitGroupId: Number(row.chit_group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  ticketId: row.ticket_id ? Number(row.ticket_id) : null,
  ticketNumber: row.ticket_number ?? null,
  relationship: row.relationship,
  guaranteeAmount: Number(row.guarantee_amount),
  guaranteeDate: row.guarantee_date,
  mappingStatus: row.mapping_status,
  approvedBy: row.approved_by ? Number(row.approved_by) : null,
  approvedAt: row.approved_at ?? null,
  remarks: row.remarks ?? null,
});

/*
 * This function is used to define the writeVerificationHistory type.
*/
const writeVerificationHistory = async (
  connection: PoolConnection,
  guarantorId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblGuarantorVerificationHistory
       (guarantor_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [guarantorId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  guarantorId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblGuarantorStatusHistory
       (guarantor_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [guarantorId, fromStatus, toStatus, remarks, changedBy]
  );
};

/*
 * This function is used to define the upsertChildren type.
*/
const upsertChildren = async (
  connection: PoolConnection,
  guarantorId: number,
  body: Record<string, unknown>
) => {
  const address = (body.address ?? {}) as Record<string, unknown>;
  await connection.query(`DELETE FROM tblGuarantorAddress WHERE guarantor_id = ?`, [guarantorId]);
  await connection.query(
    `INSERT INTO tblGuarantorAddress (
       guarantor_id, address_line1, address_line2, state, district, taluk, city, pincode,
       address_proof_type, address_proof_file_name
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      guarantorId,
      emptyToNull(address.addressLine1) ?? '',
      emptyToNull(address.addressLine2),
      emptyToNull(address.state) ?? '',
      emptyToNull(address.district) ?? '',
      emptyToNull(address.taluk),
      emptyToNull(address.city) ?? '',
      emptyToNull(address.pincode) ?? '',
      emptyToNull(address.addressProofType),
      emptyToNull(address.addressProofFileName),
    ]
  );

  const kyc = (body.kyc ?? {}) as Record<string, unknown>;
  const pan = emptyToNull(kyc.panNumber)?.toUpperCase() ?? null;
  const aadhaar = emptyToNull(kyc.aadhaarNumber)?.replace(/\D/g, '') ?? null;

  const [existingKyc] = await connection.query<RowDataPacket[]>(
    `SELECT kyc_id FROM tblGuarantorKyc WHERE guarantor_id = ? LIMIT 1`,
    [guarantorId]
  );

  if (existingKyc[0]) {
    await connection.query(
      `UPDATE tblGuarantorKyc
       SET pan_encrypted = COALESCE(?, pan_encrypted),
           pan_last4 = COALESCE(?, pan_last4),
           aadhaar_encrypted = COALESCE(?, aadhaar_encrypted),
           aadhaar_last4 = COALESCE(?, aadhaar_last4),
           voter_id = ?,
           driving_licence = ?,
           passport_number = ?,
           kyc_status = ?,
           verification_remarks = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE guarantor_id = ?`,
      [
        pan ? encryptField(pan) : null,
        pan ? lastDigits(pan, 4) : null,
        aadhaar ? encryptField(aadhaar) : null,
        aadhaar ? lastDigits(aadhaar, 4) : null,
        emptyToNull(kyc.voterId),
        emptyToNull(kyc.drivingLicence),
        emptyToNull(kyc.passportNumber),
        emptyToNull(kyc.kycStatus) ?? 'Pending',
        emptyToNull(kyc.verificationRemarks),
        guarantorId,
      ]
    );
  } else {
    await connection.query(
      `INSERT INTO tblGuarantorKyc (
         guarantor_id, pan_encrypted, pan_last4, aadhaar_encrypted, aadhaar_last4,
         voter_id, driving_licence, passport_number, kyc_status, verification_remarks
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        guarantorId,
        pan ? encryptField(pan) : null,
        pan ? lastDigits(pan, 4) : null,
        aadhaar ? encryptField(aadhaar) : null,
        aadhaar ? lastDigits(aadhaar, 4) : null,
        emptyToNull(kyc.voterId),
        emptyToNull(kyc.drivingLicence),
        emptyToNull(kyc.passportNumber),
        emptyToNull(kyc.kycStatus) ?? 'Pending',
        emptyToNull(kyc.verificationRemarks),
      ]
    );
  }

  const employment = (body.employment ?? {}) as Record<string, unknown>;
  await connection.query(`DELETE FROM tblGuarantorEmployment WHERE guarantor_id = ?`, [
    guarantorId,
  ]);
  await connection.query(
    `INSERT INTO tblGuarantorEmployment (
       guarantor_id, employment_type, company_name, designation, monthly_income, annual_income,
       income_proof_type, income_proof_file_name, existing_loan_details
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      guarantorId,
      emptyToNull(employment.employmentType),
      emptyToNull(employment.companyName),
      emptyToNull(employment.designation),
      numOrNull(employment.monthlyIncome),
      numOrNull(employment.annualIncome),
      emptyToNull(employment.incomeProofType),
      emptyToNull(employment.incomeProofFileName),
      emptyToNull(employment.existingLoanDetails),
    ]
  );

  const documents = Array.isArray(body.documents) ? body.documents : [];
  if (documents.length > 0) {
    await connection.query(`DELETE FROM tblGuarantorDocument WHERE guarantor_id = ?`, [
      guarantorId,
    ]);
    for (const doc of documents) {
      const item = doc as Record<string, unknown>;
      const documentType = emptyToNull(item.documentType);
      const fileName = emptyToNull(item.fileName);
      if (!documentType || !fileName) continue;
      await connection.query(
        `INSERT INTO tblGuarantorDocument (guarantor_id, document_type, file_name, file_path, status)
         VALUES (?, ?, ?, ?, 'Uploaded')`,
        [guarantorId, documentType, fileName, emptyToNull(item.filePath)]
      );
    }
  }
};

router.use(requireAuthentication);

router.get(
  '/lookups/next-code',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    if (!branchId) throw AppError.invalid('branchId is required.');
    const { prefix, code } = await nextBranchScopedCode(branchId, 'tblGuarantor', 'guarantor_code');
    sendSuccess(response, { prefix, guarantorCode: code });
  })
);

router.get(
  '/lookups/tickets',
  asyncHandler(async (request, response) => {
    const memberId = intOrNull(request.query.memberId);
    const groupId = intOrNull(request.query.groupId);
    if (!memberId || !groupId) {
      throw AppError.invalid('memberId and groupId are required.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT group_member_id AS ticket_id, ticket_number, member_status
       FROM tblChitGroupMember
       WHERE member_id = ? AND group_id = ?
       ORDER BY ticket_number ASC`,
      [memberId, groupId]
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        ticketId: Number(row.ticket_id),
        ticketNumber: row.ticket_number || String(row.ticket_id),
        memberStatus: row.member_status,
      }))
    );
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const kycStatus =
      typeof request.query.kycStatus === 'string' ? request.query.kycStatus.trim() : '';
    const verificationStatus =
      typeof request.query.verificationStatus === 'string'
        ? request.query.verificationStatus.trim()
        : '';
    const guarantorStatus =
      typeof request.query.guarantorStatus === 'string'
        ? request.query.guarantorStatus.trim()
        : '';
    const relationship =
      typeof request.query.relationship === 'string' ? request.query.relationship.trim() : '';
    const guaranteeStatus =
      typeof request.query.guaranteeStatus === 'string'
        ? request.query.guaranteeStatus.trim()
        : '';
    const createdFrom =
      typeof request.query.createdFrom === 'string' ? request.query.createdFrom.trim() : '';
    const createdTo =
      typeof request.query.createdTo === 'string' ? request.query.createdTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['g.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(g.guarantor_code LIKE ? OR g.guarantor_name LIKE ? OR g.mobile_number LIKE ? OR g.email LIKE ? OR g.father_husband_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (branchId) {
      filters.push('g.branch_id = ?');
      params.push(branchId);
    }
    if (guarantorStatus) {
      filters.push('g.guarantor_status = ?');
      params.push(guarantorStatus);
    }
    if (verificationStatus) {
      filters.push('g.verification_status = ?');
      params.push(verificationStatus);
    }
    if (kycStatus) {
      filters.push(`COALESCE(k.kyc_status, 'Pending') = ?`);
      params.push(kycStatus);
    }
    if (relationship) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblGuarantorMemberMapping m
           WHERE m.guarantor_id = g.guarantor_id AND m.relationship = ?
         )`
      );
      params.push(relationship);
    }
    if (guaranteeStatus) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblGuarantorMemberMapping m
           WHERE m.guarantor_id = g.guarantor_id AND m.mapping_status = ?
         )`
      );
      params.push(guaranteeStatus);
    }
    if (createdFrom) {
      filters.push('DATE(g.created_at) >= ?');
      params.push(createdFrom);
    }
    if (createdTo) {
      filters.push('DATE(g.created_at) <= ?');
      params.push(createdTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblGuarantor g
       LEFT JOIN tblGuarantorKyc k ON k.guarantor_id = g.guarantor_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         COALESCE(k.kyc_status, 'Pending') AS kyc_status,
         k.pan_last4,
         addr.city AS place_city,
         (
           SELECT COUNT(DISTINCT m.member_id)
           FROM tblGuarantorMemberMapping m
           WHERE m.guarantor_id = g.guarantor_id
         ) AS linked_members,
         (
           SELECT COUNT(*)
           FROM tblGuarantorMemberMapping m
           WHERE m.guarantor_id = g.guarantor_id AND m.mapping_status = 'Approved'
         ) AS active_guarantees,
         (
           SELECT COALESCE(SUM(m.guarantee_amount), 0)
           FROM tblGuarantorMemberMapping m
           WHERE m.guarantor_id = g.guarantor_id AND m.mapping_status = 'Approved'
         ) AS total_guarantee_amount
       FROM tblGuarantor g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblGuarantorKyc k ON k.guarantor_id = g.guarantor_id
       LEFT JOIN tblGuarantorAddress addr ON addr.guarantor_id = g.guarantor_id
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
      sendNoData(response, data, 'No guarantors found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:guarantorId',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         g.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         k.pan_last4,
         k.aadhaar_last4,
         k.voter_id,
         k.driving_licence,
         k.passport_number,
         COALESCE(k.kyc_status, 'Pending') AS kyc_status,
         k.verification_remarks AS kyc_remarks,
         a.address_line1,
         a.address_line2,
         a.state,
         a.district,
         a.taluk,
         a.city,
         a.pincode,
         a.address_proof_type,
         a.address_proof_file_name,
         e.employment_type,
         e.company_name,
         e.designation,
         e.monthly_income,
         e.annual_income,
         e.income_proof_type,
         e.income_proof_file_name,
         e.existing_loan_details,
         vu.FullName AS verified_by_name
       FROM tblGuarantor g
       LEFT JOIN tblBranch b ON b.branchID = g.branch_id
       LEFT JOIN tblGuarantorKyc k ON k.guarantor_id = g.guarantor_id
       LEFT JOIN tblGuarantorAddress a ON a.guarantor_id = g.guarantor_id
       LEFT JOIN tblGuarantorEmployment e ON e.guarantor_id = g.guarantor_id
       LEFT JOIN tblUser vu ON vu.UserId = g.verified_by
       WHERE g.guarantor_id = ? AND g.isPublish = 1
       LIMIT 1`,
      [guarantorId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Guarantor not found.');
    }

    const row = rows[0];

    const [docs] = await pool.query<RowDataPacket[]>(
      `SELECT document_id, document_type, file_name, status, uploaded_at
       FROM tblGuarantorDocument
       WHERE guarantor_id = ?
       ORDER BY document_id ASC`,
      [guarantorId]
    );

    const [mappings] = await pool.query<RowDataPacket[]>(
      `SELECT
         m.*,
         mem.member_code,
         mem.member_name,
         cg.group_code,
         cg.group_name
       FROM tblGuarantorMemberMapping m
       LEFT JOIN tblMember mem ON mem.member_id = m.member_id
       LEFT JOIN tblChitGroup cg ON cg.group_id = m.chit_group_id
       WHERE m.guarantor_id = ?
       ORDER BY m.updated_at DESC`,
      [guarantorId]
    );

    const [verificationHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblGuarantorVerificationHistory
       WHERE guarantor_id = ?
       ORDER BY changed_at DESC`,
      [guarantorId]
    );

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblGuarantorStatusHistory
       WHERE guarantor_id = ?
       ORDER BY changed_at DESC`,
      [guarantorId]
    );

    sendSuccess(response, {
      ...mapListRow({
        ...row,
        linked_members: mappings.length
          ? new Set(mappings.map((item) => item.member_id)).size
          : 0,
        active_guarantees: mappings.filter((item) => item.mapping_status === 'Approved').length,
        total_guarantee_amount: mappings
          .filter((item) => item.mapping_status === 'Approved')
          .reduce((sum, item) => sum + Number(item.guarantee_amount ?? 0), 0),
      }),
      fatherHusbandName: row.father_husband_name,
      gender: row.gender,
      dateOfBirth: row.date_of_birth,
      maritalStatus: row.marital_status,
      occupation: row.occupation,
      alternateMobile: row.alternate_mobile,
      email: row.email,
      photoFileName: row.photo_file_name,
      verifiedBy: row.verified_by ? Number(row.verified_by) : null,
      verifiedByName: row.verified_by_name ?? null,
      verificationDate: row.verification_date,
      verificationRemarks: row.verification_remarks,
      remarks: row.remarks ?? null,
      address: {
        addressLine1: row.address_line1 ?? '',
        addressLine2: row.address_line2 ?? null,
        state: row.state ?? '',
        district: row.district ?? '',
        taluk: row.taluk ?? null,
        city: row.city ?? '',
        pincode: row.pincode ?? '',
        addressProofType: row.address_proof_type ?? null,
        addressProofFileName: row.address_proof_file_name ?? null,
      },
      kyc: {
        kycStatus: row.kyc_status ?? 'Pending',
        panMasked: maskPan(null, row.pan_last4),
        aadhaarMasked: maskAadhaar(row.aadhaar_last4),
        voterId: row.voter_id ?? null,
        drivingLicence: row.driving_licence ?? null,
        passportNumber: row.passport_number ?? null,
        verificationRemarks: row.kyc_remarks ?? null,
      },
      employment: {
        employmentType: row.employment_type ?? null,
        companyName: row.company_name ?? null,
        designation: row.designation ?? null,
        monthlyIncome:
          row.monthly_income === null || row.monthly_income === undefined
            ? null
            : Number(row.monthly_income),
        annualIncome:
          row.annual_income === null || row.annual_income === undefined
            ? null
            : Number(row.annual_income),
        incomeProofType: row.income_proof_type ?? null,
        incomeProofFileName: row.income_proof_file_name ?? null,
        existingLoanDetails: row.existing_loan_details ?? null,
      },
      documents: docs.map((item) => ({
        documentId: Number(item.document_id),
        documentType: item.document_type,
        fileName: item.file_name,
        status: item.status,
        uploadedAt: item.uploaded_at,
      })),
      mappings: mappings.map(mapMapping),
      verificationHistory: verificationHistory.map((item) => ({
        historyId: Number(item.history_id),
        fromStatus: item.from_status,
        toStatus: item.to_status,
        remarks: item.remarks,
        changedBy: item.changed_by ? Number(item.changed_by) : null,
        changedAt: item.changed_at,
      })),
      statusHistory: statusHistory.map((item) => ({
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
    const body = request.body as Record<string, unknown>;
    const guarantorName = emptyToNull(body.guarantorName);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const address = (body.address ?? {}) as Record<string, unknown>;

    if (!guarantorName || !mobileNumber) {
      throw AppError.validation('Guarantor name and mobile number are required.');
    }
    if (
      !emptyToNull(address.addressLine1) ||
      !emptyToNull(address.state) ||
      !emptyToNull(address.district) ||
      !emptyToNull(address.city) ||
      !emptyToNull(address.pincode)
    ) {
      throw AppError.validation('Address line 1, state, district, city and pincode are required.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const guarantorCode = (emptyToNull(body.guarantorCode) as string) || (await generateGuarantorCode(connection));

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT guarantor_id FROM tblGuarantor WHERE guarantor_code = ? LIMIT 1`,
        [guarantorCode]
      );
      if (dup[0]) {
        throw AppError.exists('Guarantor code already exists.');
      }

      const [dupMobile] = await connection.query<RowDataPacket[]>(
        `SELECT guarantor_id FROM tblGuarantor
         WHERE mobile_number = ? AND guarantor_status <> 'Deleted' AND isPublish = 1
         LIMIT 1`,
        [mobileNumber]
      );
      if (dupMobile[0]) {
        throw AppError.exists('A guarantor with this mobile number already exists.');
      }

      const verificationStatus = emptyToNull(body.verificationStatus) ?? 'Pending';
      const guarantorStatus = emptyToNull(body.guarantorStatus) ?? 'Active';

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblGuarantor (
           guarantor_code, guarantor_type, guarantor_name, father_husband_name, gender, date_of_birth,
           marital_status, occupation, mobile_number, alternate_mobile, email, photo_file_name,
           branch_id, guarantor_status, verification_status, verified_by, verification_date,
           verification_remarks, remarks, created_by, createdBy, isPublish, isActive
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          guarantorCode,
          emptyToNull(body.guarantorType) ?? 'Individual',
          guarantorName,
          emptyToNull(body.fatherHusbandName),
          emptyToNull(body.gender),
          dateOrNull(body.dateOfBirth),
          emptyToNull(body.maritalStatus),
          emptyToNull(body.occupation),
          mobileNumber,
          emptyToNull(body.alternateMobile),
          emptyToNull(body.email),
          emptyToNull(body.photoFileName),
          intOrNull(body.branchId),
          guarantorStatus,
          verificationStatus,
          intOrNull(body.verifiedBy),
          dateOrNull(body.verificationDate),
          emptyToNull(body.verificationRemarks),
          emptyToNull(body.remarks),
          request.user?.userId ?? null,
          request.user?.userId ?? null,
          guarantorStatus === 'Active' ? 1 : 0,
        ]
      );

      const guarantorId = Number(result.insertId);
      await upsertChildren(connection, guarantorId, body);
      await writeVerificationHistory(
        connection,
        guarantorId,
        null,
        verificationStatus,
        request.user?.userId ?? null,
        'Initial verification status'
      );
      await writeStatusHistory(
        connection,
        guarantorId,
        null,
        guarantorStatus,
        request.user?.userId ?? null,
        'Initial status'
      );

      await connection.commit();
      sendSuccess(response, { guarantorId, guarantorCode }, 'Guarantor created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:guarantorId',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }

    const body = request.body as Record<string, unknown>;
    const guarantorName = emptyToNull(body.guarantorName);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const address = (body.address ?? {}) as Record<string, unknown>;

    if (!guarantorName || !mobileNumber) {
      throw AppError.validation('Guarantor name and mobile number are required.');
    }
    if (
      !emptyToNull(address.addressLine1) ||
      !emptyToNull(address.state) ||
      !emptyToNull(address.district) ||
      !emptyToNull(address.city) ||
      !emptyToNull(address.pincode)
    ) {
      throw AppError.validation('Address line 1, state, district, city and pincode are required.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGuarantor WHERE guarantor_id = ? AND isPublish = 1 LIMIT 1`,
      [guarantorId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Guarantor not found.');
    }
    const existing = existingRows[0];

    const verificationStatus = emptyToNull(body.verificationStatus) ?? existing.verification_status;
    const guarantorStatus = emptyToNull(body.guarantorStatus) ?? existing.guarantor_status;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGuarantor
         SET guarantor_type = ?,
             guarantor_name = ?,
             father_husband_name = ?,
             gender = ?,
             date_of_birth = ?,
             marital_status = ?,
             occupation = ?,
             mobile_number = ?,
             alternate_mobile = ?,
             email = ?,
             photo_file_name = ?,
             branch_id = ?,
             guarantor_status = ?,
             verification_status = ?,
             verified_by = ?,
             verification_date = ?,
             verification_remarks = ?,
             remarks = ?,
             isActive = ?,
             updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE guarantor_id = ?`,
        [
          emptyToNull(body.guarantorType) ?? 'Individual',
          guarantorName,
          emptyToNull(body.fatherHusbandName),
          emptyToNull(body.gender),
          dateOrNull(body.dateOfBirth),
          emptyToNull(body.maritalStatus),
          emptyToNull(body.occupation),
          mobileNumber,
          emptyToNull(body.alternateMobile),
          emptyToNull(body.email),
          emptyToNull(body.photoFileName),
          intOrNull(body.branchId),
          guarantorStatus,
          verificationStatus,
          intOrNull(body.verifiedBy),
          dateOrNull(body.verificationDate),
          emptyToNull(body.verificationRemarks),
          emptyToNull(body.remarks),
          guarantorStatus === 'Active' ? 1 : 0,
          request.user?.userId ?? null,
          guarantorId,
        ]
      );

      await upsertChildren(connection, guarantorId, body);
      await writeVerificationHistory(
        connection,
        guarantorId,
        existing.verification_status,
        verificationStatus,
        request.user?.userId ?? null,
        emptyToNull(body.verificationRemarks)
      );
      await writeStatusHistory(
        connection,
        guarantorId,
        existing.guarantor_status,
        guarantorStatus,
        request.user?.userId ?? null,
        null
      );

      await connection.commit();
      sendSuccess(response, { guarantorId }, 'Guarantor updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.post(
  '/:guarantorId/mappings',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }

    const body = request.body as Record<string, unknown>;
    const memberId = intOrNull(body.memberId);
    const chitGroupId = intOrNull(body.chitGroupId);
    const relationship = emptyToNull(body.relationship);
    const guaranteeAmount = numOrNull(body.guaranteeAmount);
    const guaranteeDate = dateOrNull(body.guaranteeDate);
    const mappingStatus = emptyToNull(body.mappingStatus) ?? 'Pending';

    if (!memberId || !chitGroupId || !relationship || guaranteeAmount === null || !guaranteeDate) {
      throw AppError.validation(
        'Member, chit group, relationship, guarantee amount and guarantee date are required.'
      );
    }
    if (!RELATIONSHIPS.includes(relationship as (typeof RELATIONSHIPS)[number])) {
      throw AppError.validation('Invalid relationship.');
    }

    const [guarantorRows] = await pool.query<RowDataPacket[]>(
      `SELECT guarantor_id, guarantor_status FROM tblGuarantor WHERE guarantor_id = ? LIMIT 1`,
      [guarantorId]
    );
    if (!guarantorRows[0]) {
      throw AppError.notFound('Guarantor not found.');
    }
    if (guarantorRows[0].guarantor_status === 'Blocked') {
      throw AppError.validation('Blocked guarantors cannot be mapped to members.');
    }

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT member_id, branch_id, status FROM tblMember WHERE member_id = ? LIMIT 1`,
      [memberId]
    );
    if (!memberRows[0]) {
      throw AppError.notFound('Member not found.');
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, branch_id, group_status FROM tblChitGroup WHERE group_id = ? LIMIT 1`,
      [chitGroupId]
    );
    if (!groupRows[0]) {
      throw AppError.notFound('Chit group not found.');
    }

    const ticketId = intOrNull(body.ticketId);
    let ticketNumber = emptyToNull(body.ticketNumber);
    if (ticketId) {
      const [ticketRows] = await pool.query<RowDataPacket[]>(
        `SELECT group_member_id, ticket_number
         FROM tblChitGroupMember
         WHERE group_member_id = ? AND member_id = ? AND group_id = ?
         LIMIT 1`,
        [ticketId, memberId, chitGroupId]
      );
      if (!ticketRows[0]) {
        throw AppError.validation('Ticket does not belong to the selected member and chit group.');
      }
      ticketNumber = ticketRows[0].ticket_number || String(ticketId);
    }
    if (!ticketNumber) {
      throw AppError.validation('Ticket number is required.');
    }

    const approvedBy = mappingStatus === 'Approved' ? request.user?.userId ?? null : null;
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblGuarantorMemberMapping (
         guarantor_id, member_id, chit_group_id, ticket_id, ticket_number, relationship,
         guarantee_amount, guarantee_date, mapping_status, approved_by, approved_at, remarks
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${
         mappingStatus === 'Approved' ? 'CURRENT_TIMESTAMP' : 'NULL'
       }, ?)`,
      [
        guarantorId,
        memberId,
        chitGroupId,
        ticketId,
        ticketNumber,
        relationship,
        guaranteeAmount,
        guaranteeDate,
        mappingStatus,
        approvedBy,
        emptyToNull(body.remarks),
      ]
    );

    // Keep chit group member guarantor_id in sync when approved
    if (mappingStatus === 'Approved' && ticketId) {
      await pool.query(
        `UPDATE tblChitGroupMember SET guarantor_id = ? WHERE group_member_id = ?`,
        [guarantorId, ticketId]
      );
    }

    sendSuccess(
      response,
      { mappingId: Number(result.insertId), guarantorId },
      'Guarantor mapping created'
    );
  })
);

router.put(
  '/:guarantorId/mappings/:mappingId',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    const mappingId = Number(request.params.mappingId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }
    if (!Number.isInteger(mappingId) || mappingId < 1) {
      throw AppError.invalid('Invalid mappingId.');
    }

    const body = request.body as Record<string, unknown>;
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGuarantorMemberMapping
       WHERE mapping_id = ? AND guarantor_id = ? LIMIT 1`,
      [mappingId, guarantorId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Mapping not found.');
    }

    const mappingStatus = emptyToNull(body.mappingStatus) ?? rows[0].mapping_status;
    const relationship = emptyToNull(body.relationship) ?? rows[0].relationship;
    const guaranteeAmount = numOrNull(body.guaranteeAmount) ?? Number(rows[0].guarantee_amount);
    const guaranteeDate = dateOrNull(body.guaranteeDate) ?? rows[0].guarantee_date;

    await pool.query(
      `UPDATE tblGuarantorMemberMapping
       SET relationship = ?,
           guarantee_amount = ?,
           guarantee_date = ?,
           mapping_status = ?,
           approved_by = CASE WHEN ? = 'Approved' THEN COALESCE(approved_by, ?) ELSE approved_by END,
           approved_at = CASE
             WHEN ? = 'Approved' AND approved_at IS NULL THEN CURRENT_TIMESTAMP
             ELSE approved_at
           END,
           remarks = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE mapping_id = ?`,
      [
        relationship,
        guaranteeAmount,
        guaranteeDate,
        mappingStatus,
        mappingStatus,
        request.user?.userId ?? null,
        mappingStatus,
        emptyToNull(body.remarks),
        mappingId,
      ]
    );

    if (mappingStatus === 'Approved' && rows[0].ticket_id) {
      await pool.query(
        `UPDATE tblChitGroupMember SET guarantor_id = ? WHERE group_member_id = ?`,
        [guarantorId, rows[0].ticket_id]
      );
    }

    sendSuccess(response, { mappingId, guarantorId }, 'Guarantor mapping updated');
  })
);

router.delete(
  '/:guarantorId/mappings/:mappingId',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    const mappingId = Number(request.params.mappingId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }
    if (!Number.isInteger(mappingId) || mappingId < 1) {
      throw AppError.invalid('Invalid mappingId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `DELETE FROM tblGuarantorMemberMapping
       WHERE mapping_id = ? AND guarantor_id = ?`,
      [mappingId, guarantorId]
    );
    if (result.affectedRows === 0) {
      throw AppError.notFound('Mapping not found.');
    }

    sendSuccess(response, { mappingId, guarantorId }, 'Guarantor mapping removed');
  })
);

router.patch(
  '/:guarantorId/activate',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT guarantor_id, guarantor_status FROM tblGuarantor WHERE guarantor_id = ? LIMIT 1`,
      [guarantorId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Guarantor not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGuarantor
         SET guarantor_status = 'Active', isActive = 1, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
         WHERE guarantor_id = ?`,
        [request.user?.userId ?? null, guarantorId]
      );
      await writeStatusHistory(
        connection,
        guarantorId,
        rows[0].guarantor_status,
        'Active',
        request.user?.userId ?? null,
        'Guarantor activated'
      );
      await connection.commit();
      sendSuccess(response, { guarantorId, guarantorStatus: 'Active' }, 'Guarantor activated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:guarantorId/deactivate',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT guarantor_id, guarantor_status FROM tblGuarantor WHERE guarantor_id = ? LIMIT 1`,
      [guarantorId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Guarantor not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGuarantor
         SET guarantor_status = 'Inactive', isActive = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
         WHERE guarantor_id = ?`,
        [request.user?.userId ?? null, guarantorId]
      );
      await writeStatusHistory(
        connection,
        guarantorId,
        rows[0].guarantor_status,
        'Inactive',
        request.user?.userId ?? null,
        'Guarantor deactivated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { guarantorId, guarantorStatus: 'Inactive' },
        'Guarantor deactivated'
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:guarantorId',
  asyncHandler(async (request, response) => {
    const guarantorId = Number(request.params.guarantorId);
    if (!Number.isInteger(guarantorId) || guarantorId < 1) {
      throw AppError.invalid('Invalid guarantorId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT guarantor_id, guarantor_status FROM tblGuarantor
       WHERE guarantor_id = ? AND isPublish = 1 LIMIT 1`,
      [guarantorId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Guarantor not found.');
    }

    const [activeLinks] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblGuarantorMemberMapping
       WHERE guarantor_id = ? AND mapping_status IN ('Active', 'Approved', 'Pending')`,
      [guarantorId]
    );
    if (Number(activeLinks[0]?.total ?? 0) > 0) {
      throw AppError.validation('Guarantor has active guarantees and cannot be deleted.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGuarantor
         SET guarantor_status = 'Deleted', isPublish = 0, isActive = 0, updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE guarantor_id = ?`,
        [request.user?.userId ?? null, guarantorId]
      );
      await writeStatusHistory(
        connection,
        guarantorId,
        rows[0].guarantor_status,
        'Deleted',
        request.user?.userId ?? null,
        'Guarantor deleted'
      );
      await connection.commit();
      sendNoData(response, 'Guarantor deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
