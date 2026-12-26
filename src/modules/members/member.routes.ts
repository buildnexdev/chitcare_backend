/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the member routes for the members.
 */
import bcrypt from 'bcryptjs';
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import {
  encryptField,
  lastDigits,
  maskAadhaar,
  maskAccountNumber,
  maskPan,
} from '../../shared/fieldEncryption';

const router = Router();

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

const hashMemberPassword = async (value: unknown) => {
  const password = typeof value === 'string' ? value.trim() : '';
  if (!password) return null;
  return bcrypt.hash(password, 10);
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
 * This function is used to define the dateOrNull type.
*/
const dateOrNull = (value: unknown) => {
  const text = emptyToNull(value);
  if (!text) return null;
  return text;
};

/*
 * This function is used to define the formatMemberCode type.
*/
const formatMemberCode = (memberId: number) => `MEM${String(memberId).padStart(3, '0')}`;

/*
 * This function is used to define the peekNextMemberCode type.
*/
const peekNextMemberCode = async () => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(member_id), 0) + 1 AS nextId FROM tblMember`
  );
  const nextId = Number(rows[0]?.nextId ?? 1) || 1;
  return { nextMemberId: nextId, memberCode: formatMemberCode(nextId) };
};

/*
 * This function is used to define the mapListMember type.
*/
const mapListMember = (row: RowDataPacket) => ({
  memberId: Number(row.member_id),
  memberCode: row.member_code,
  memberName: row.member_name,
  fatherHusbandName: row.father_husband_name ?? null,
  mobileNumber: row.mobile_number,
  place: row.place_name ?? row.area_name ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  areaId: row.area_id ? Number(row.area_id) : null,
  areaName: row.area_name ?? null,
  agentId: row.agent_id ? Number(row.agent_id) : null,
  agentName: row.agent_name
    ? String(row.agent_name)
    : row.agent_first || row.agent_last
      ? `${row.agent_first ?? ''} ${row.agent_last ?? ''}`.trim()
      : null,
  registrationDate: row.registration_date,
  kycStatus: row.kyc_status ?? 'Pending',
  chitGroups: Number(row.chit_groups ?? 0),
  status: row.status,
  isActive: row.isActive === undefined || row.isActive === null ? true : Boolean(row.isActive),
  isPublish: row.isPublish === undefined || row.isPublish === null ? true : Boolean(row.isPublish),
  createdBy: row.created_by ? Number(row.created_by) : null,
  updatedBy: row.updated_by ? Number(row.updated_by) : null,
});

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const areaId = intOrNull(request.query.areaId);
    const agentId = intOrNull(request.query.agentId);
    const kycStatus =
      typeof request.query.kycStatus === 'string' ? request.query.kycStatus.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const registrationDateFrom =
      typeof request.query.registrationDateFrom === 'string'
        ? request.query.registrationDateFrom.trim()
        : '';
    const registrationDateTo =
      typeof request.query.registrationDateTo === 'string'
        ? request.query.registrationDateTo.trim()
        : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(m.member_code LIKE ? OR m.member_name LIKE ? OR m.mobile_number LIKE ? OR m.email LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (branchId) {
      filters.push('m.branch_id = ?');
      params.push(branchId);
    }
    if (areaId) {
      filters.push('m.area_id = ?');
      params.push(areaId);
    }
    if (agentId) {
      filters.push('m.agent_id = ?');
      params.push(agentId);
    }
    if (status) {
      filters.push('m.status = ?');
      params.push(status);
    }
    if (kycStatus) {
      filters.push(`COALESCE(k.verification_status, 'Pending') = ?`);
      params.push(kycStatus);
    }
    if (registrationDateFrom) {
      filters.push('m.registration_date >= ?');
      params.push(registrationDateFrom);
    }
    if (registrationDateTo) {
      filters.push('m.registration_date <= ?');
      params.push(registrationDateTo);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblMember m
       LEFT JOIN tblMemberKyc k ON k.member_id = m.member_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         m.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         a.area_name,
         u.FullName AS agent_name,
         u.firstName AS agent_first,
         u.lastName AS agent_last,
         COALESCE(k.verification_status, 'Pending') AS kyc_status,
         (
           SELECT COUNT(*)
           FROM tblChitGroupMember cgm
           WHERE cgm.member_id = m.member_id AND cgm.member_status = 'Active'
         ) AS chit_groups,
         (
           SELECT COALESCE(NULLIF(addr.city, ''), NULLIF(addr.district, ''), NULLIF(addr.address_line2, ''))
           FROM tblMemberAddress addr
           WHERE addr.member_id = m.member_id
           ORDER BY CASE addr.address_type WHEN 'Current' THEN 0 WHEN 'Residential' THEN 1 ELSE 2 END, addr.address_id ASC
           LIMIT 1
         ) AS place_name
       FROM tblMember m
       LEFT JOIN tblBranch b ON b.branchID = m.branch_id
       LEFT JOIN tblArea a ON a.area_id = m.area_id
       LEFT JOIN tblUser u ON u.UserId = m.agent_id
       LEFT JOIN tblMemberKyc k ON k.member_id = m.member_id
       WHERE ${where}
       ORDER BY m.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapListMember),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No members found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/next-code',
  asyncHandler(async (_request, response) => {
    const next = await peekNextMemberCode();
    sendSuccess(response, next);
  })
);

router.get(
  '/check-mobile',
  asyncHandler(async (request, response) => {
    const mobile = emptyToNull(request.query.mobile);
    if (!mobile || !/^\d{10}$/.test(mobile)) {
      throw AppError.validation('Enter a valid 10-digit mobile number.');
    }
    const excludeId = intOrNull(request.query.excludeMemberId);
    const params: Array<string | number> = [mobile];
    let sql = `SELECT member_id, member_code, member_name, mobile_number
               FROM tblMember WHERE mobile_number = ?`;
    if (excludeId) {
      sql += ` AND member_id <> ?`;
      params.push(excludeId);
    }
    sql += ` LIMIT 1`;
    const [rows] = await pool.query<RowDataPacket[]>(sql, params);
    const existing = rows[0];
    sendSuccess(response, {
      exists: Boolean(existing),
      memberId: existing ? Number(existing.member_id) : null,
      memberCode: existing?.member_code ?? null,
      memberName: existing?.member_name ?? null,
      mobileNumber: mobile,
    });
  })
);

router.get(
  '/:memberId',
  asyncHandler(async (request, response) => {
    const memberId = Number(request.params.memberId);
    if (!Number.isInteger(memberId) || memberId < 1) {
      throw AppError.invalid('Invalid memberId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         m.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         a.area_name,
         r.route_name,
         u.FullName AS agent_name,
         u.firstName AS agent_first,
         u.lastName AS agent_last,
         COALESCE(k.verification_status, 'Pending') AS kyc_status,
         k.pan_last4,
         k.aadhaar_last4,
         k.verified_at,
         k.verified_by
       FROM tblMember m
       LEFT JOIN tblBranch b ON b.branchID = m.branch_id
       LEFT JOIN tblArea a ON a.area_id = m.area_id
       LEFT JOIN tblRoute r ON r.route_id = m.route_id
       LEFT JOIN tblUser u ON u.UserId = m.agent_id
       LEFT JOIN tblMemberKyc k ON k.member_id = m.member_id
       WHERE m.member_id = ?
       LIMIT 1`,
      [memberId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Member not found.');
    }

    const row = rows[0];
    const [addresses] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblMemberAddress WHERE member_id = ? ORDER BY address_id ASC`,
      [memberId]
    );
    const [nominees] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblMemberNominee WHERE member_id = ? ORDER BY nominee_id ASC`,
      [memberId]
    );
    const [banks] = await pool.query<RowDataPacket[]>(
      `SELECT bank_account_id, member_id, account_holder_name, bank_name, branch_name, ifsc,
              account_number_last4, account_type, is_primary, created_at, updated_at
       FROM tblMemberBankAccount WHERE member_id = ? ORDER BY is_primary DESC, bank_account_id ASC`,
      [memberId]
    );
    const [contacts] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblMemberContact WHERE member_id = ? ORDER BY contact_id ASC`,
      [memberId]
    );
    const [documents] = await pool.query<RowDataPacket[]>(
      `SELECT document_id, member_id, document_type, file_name, file_path, status, uploaded_at
       FROM tblMemberDocument WHERE member_id = ? ORDER BY document_id DESC`,
      [memberId]
    );

    sendSuccess(response, {
      ...mapListMember(row),
      memberType: row.member_type,
      fatherHusbandName: row.father_husband_name,
      gender: row.gender,
      dateOfBirth: row.date_of_birth,
      maritalStatus: row.marital_status,
      occupation: row.occupation,
      alternateMobile: row.alternate_mobile,
      email: row.email,
      routeId: row.route_id ? Number(row.route_id) : null,
      routeName: row.route_name ?? null,
      remarks: row.remarks,
      kyc: {
        verificationStatus: row.kyc_status ?? 'Pending',
        panMasked: maskPan(null, row.pan_last4),
        aadhaarMasked: maskAadhaar(row.aadhaar_last4),
        verifiedAt: row.verified_at,
        verifiedBy: row.verified_by ? Number(row.verified_by) : null,
      },
      addresses: addresses.map((item) => ({
        addressId: Number(item.address_id),
        addressType: item.address_type,
        addressLine1: item.address_line1,
        addressLine2: item.address_line2,
        city: item.city,
        district: item.district,
        state: item.state,
        pincode: item.pincode,
        country: item.country,
      })),
      nominees: nominees.map((item) => ({
        nomineeId: Number(item.nominee_id),
        nomineeName: item.nominee_name,
        relationship: item.relationship,
        mobile: item.mobile,
        dateOfBirth: item.date_of_birth,
        sharePercent:
          item.share_percent === null || item.share_percent === undefined
            ? null
            : Number(item.share_percent),
      })),
      bankAccounts: banks.map((item) => ({
        bankAccountId: Number(item.bank_account_id),
        accountHolderName: item.account_holder_name,
        bankName: item.bank_name,
        branchName: item.branch_name,
        ifsc: item.ifsc,
        accountNumberMasked: maskAccountNumber(item.account_number_last4),
        accountType: item.account_type,
        isPrimary: Boolean(item.is_primary),
      })),
      contacts: contacts.map((item) => ({
        contactId: Number(item.contact_id),
        contactName: item.contact_name,
        relationship: item.relationship,
        mobile: item.mobile,
        email: item.email,
      })),
      documents: documents.map((item) => ({
        documentId: Number(item.document_id),
        documentType: item.document_type,
        fileName: item.file_name,
        filePath: item.file_path,
        status: item.status,
        uploadedAt: item.uploaded_at,
      })),
    });
  })
);

/*
 * This function is used to define the upsertRelated type.
*/
const upsertRelated = async (
  connection: Awaited<ReturnType<typeof pool.getConnection>>,
  memberId: number,
  body: Record<string, unknown>
) => {
  const currentAddress = (body.currentAddress ?? {}) as Record<string, unknown>;
  const permanentAddress = (body.permanentAddress ?? {}) as Record<string, unknown>;
  const kyc = (body.kyc ?? {}) as Record<string, unknown>;
  const bank = (body.bankAccount ?? {}) as Record<string, unknown>;
  const nominee = (body.nominee ?? {}) as Record<string, unknown>;

  await connection.query(`DELETE FROM tblMemberAddress WHERE member_id = ?`, [memberId]);
  for (const [type, address] of [
    ['Current', currentAddress],
    ['Permanent', permanentAddress],
  ] as const) {
    if (
      emptyToNull(address.addressLine1) ||
      emptyToNull(address.city) ||
      emptyToNull(address.pincode)
    ) {
      await connection.query(
        `INSERT INTO tblMemberAddress (
           member_id, address_type, address_line1, address_line2, city, district, state, pincode, country
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          memberId,
          type,
          emptyToNull(address.addressLine1),
          emptyToNull(address.addressLine2),
          emptyToNull(address.city),
          emptyToNull(address.district),
          emptyToNull(address.state),
          emptyToNull(address.pincode),
          emptyToNull(address.country) ?? 'India',
        ]
      );
    }
  }

  const pan = emptyToNull(kyc.panNumber)?.toUpperCase() ?? null;
  const aadhaar = emptyToNull(kyc.aadhaarNumber)?.replace(/\D/g, '') ?? null;
  const verificationStatus = emptyToNull(kyc.verificationStatus) ?? 'Pending';

  const [existingKyc] = await connection.query<RowDataPacket[]>(
    `SELECT kyc_id FROM tblMemberKyc WHERE member_id = ? LIMIT 1`,
    [memberId]
  );

  if (existingKyc[0]) {
    await connection.query(
      `UPDATE tblMemberKyc
       SET pan_encrypted = COALESCE(?, pan_encrypted),
           pan_last4 = COALESCE(?, pan_last4),
           aadhaar_encrypted = COALESCE(?, aadhaar_encrypted),
           aadhaar_last4 = COALESCE(?, aadhaar_last4),
           verification_status = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE member_id = ?`,
      [
        pan ? encryptField(pan) : null,
        pan ? lastDigits(pan, 4) : null,
        aadhaar ? encryptField(aadhaar) : null,
        aadhaar ? lastDigits(aadhaar, 4) : null,
        verificationStatus,
        memberId,
      ]
    );
  } else {
    await connection.query(
      `INSERT INTO tblMemberKyc (
         member_id, pan_encrypted, pan_last4, aadhaar_encrypted, aadhaar_last4, verification_status
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        memberId,
        pan ? encryptField(pan) : null,
        pan ? lastDigits(pan, 4) : null,
        aadhaar ? encryptField(aadhaar) : null,
        aadhaar ? lastDigits(aadhaar, 4) : null,
        verificationStatus,
      ]
    );
  }

  await connection.query(`DELETE FROM tblMemberBankAccount WHERE member_id = ?`, [memberId]);
  const accountNumber = emptyToNull(bank.accountNumber)?.replace(/\s/g, '') ?? null;
  if (accountNumber || emptyToNull(bank.bankName) || emptyToNull(bank.ifsc)) {
    await connection.query(
      `INSERT INTO tblMemberBankAccount (
         member_id, account_holder_name, bank_name, branch_name, ifsc,
         account_number_encrypted, account_number_last4, account_type, is_primary
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        memberId,
        emptyToNull(bank.accountHolderName),
        emptyToNull(bank.bankName),
        emptyToNull(bank.branchName),
        emptyToNull(bank.ifsc)?.toUpperCase() ?? null,
        accountNumber ? encryptField(accountNumber) : null,
        accountNumber ? lastDigits(accountNumber, 4) : null,
        emptyToNull(bank.accountType),
      ]
    );
  }

  await connection.query(`DELETE FROM tblMemberNominee WHERE member_id = ?`, [memberId]);
  if (emptyToNull(nominee.nomineeName)) {
    await connection.query(
      `INSERT INTO tblMemberNominee (
         member_id, nominee_name, relationship, mobile, date_of_birth, share_percent
       ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        memberId,
        emptyToNull(nominee.nomineeName),
        emptyToNull(nominee.relationship),
        emptyToNull(nominee.mobile),
        dateOrNull(nominee.dateOfBirth),
        intOrNull(nominee.sharePercent),
      ]
    );
  }
};

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const memberName = emptyToNull(body.memberName);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const branchId = intOrNull(body.branchId);

    if (!memberName || !mobileNumber || !branchId) {
      throw AppError.validation('Member name, mobile number, and branch are required.');
    }

    const aadhaar = emptyToNull((body.kyc as Record<string, unknown> | undefined)?.aadhaarNumber);
    if (aadhaar && !/^\d{12}$/.test(aadhaar.replace(/\D/g, ''))) {
      throw AppError.validation('Aadhaar must be a 12-digit number.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const actorId = request.user?.userId ?? null;
      const isActive = body.isActive === false || body.isActive === 0 ? 0 : 1;
      const passwordHash = await hashMemberPassword(body.password);
      const tempCode = `TMP-${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblMember (
           member_code, member_type, member_name, father_husband_name, gender, date_of_birth,
           marital_status, occupation, mobile_number, alternate_mobile, email,
           branch_id, area_id, agent_id, route_id, registration_date, status, remarks,
           password_hash, isActive, isPublish, created_by, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tempCode,
          emptyToNull(body.memberType) ?? 'Individual',
          memberName,
          emptyToNull(body.fatherHusbandName),
          emptyToNull(body.gender),
          dateOrNull(body.dateOfBirth),
          emptyToNull(body.maritalStatus),
          emptyToNull(body.occupation),
          mobileNumber,
          emptyToNull(body.alternateMobile),
          emptyToNull(body.email),
          branchId,
          intOrNull(body.areaId),
          intOrNull(body.agentId),
          intOrNull(body.routeId),
          dateOrNull(body.registrationDate) ?? new Date().toISOString().slice(0, 10),
          emptyToNull(body.status) ?? 'Active',
          emptyToNull(body.remarks),
          passwordHash,
          isActive,
          1,
          actorId,
          actorId,
        ]
      );

      const memberId = Number(result.insertId);
      const memberCode = formatMemberCode(memberId);
      await connection.query(
        `UPDATE tblMember SET member_code = ? WHERE member_id = ?`,
        [memberCode, memberId]
      );
      await upsertRelated(connection, memberId, body);
      await connection.commit();
      sendSuccess(response, { memberId, memberCode }, 'Member created successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Member code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:memberId',
  asyncHandler(async (request, response) => {
    const memberId = Number(request.params.memberId);
    if (!Number.isInteger(memberId) || memberId < 1) {
      throw AppError.invalid('Invalid memberId.');
    }

    const body = request.body ?? {};
    const memberName = emptyToNull(body.memberName);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const branchId = intOrNull(body.branchId);

    if (!memberName || !mobileNumber || !branchId) {
      throw AppError.validation('Member name, mobile number, and branch are required.');
    }

    const aadhaar = emptyToNull((body.kyc as Record<string, unknown> | undefined)?.aadhaarNumber);
    if (aadhaar && !/^\d{12}$/.test(aadhaar.replace(/\D/g, ''))) {
      throw AppError.validation('Aadhaar must be a 12-digit number.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const actorId = request.user?.userId ?? null;
      const isActive = body.isActive === false || body.isActive === 0 ? 0 : 1;
      const passwordHash = await hashMemberPassword(body.password);
      const [result] = await connection.query<ResultSetHeader>(
        `UPDATE tblMember
         SET member_type = ?, member_name = ?, father_husband_name = ?,
             gender = ?, date_of_birth = ?, marital_status = ?, occupation = ?,
             mobile_number = ?, alternate_mobile = ?, email = ?, branch_id = ?,
             area_id = ?, agent_id = ?, route_id = ?, registration_date = ?,
             status = ?, remarks = ?, isActive = ?, isPublish = 1,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
             ${passwordHash ? ', password_hash = ?' : ''}
         WHERE member_id = ?`,
        [
          emptyToNull(body.memberType) ?? 'Individual',
          memberName,
          emptyToNull(body.fatherHusbandName),
          emptyToNull(body.gender),
          dateOrNull(body.dateOfBirth),
          emptyToNull(body.maritalStatus),
          emptyToNull(body.occupation),
          mobileNumber,
          emptyToNull(body.alternateMobile),
          emptyToNull(body.email),
          branchId,
          intOrNull(body.areaId),
          intOrNull(body.agentId),
          intOrNull(body.routeId),
          dateOrNull(body.registrationDate),
          emptyToNull(body.status) ?? 'Active',
          emptyToNull(body.remarks),
          isActive,
          actorId,
          ...(passwordHash ? [passwordHash] : []),
          memberId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Member not found.');
      }

      await upsertRelated(connection, memberId, body);
      await connection.commit();
      sendSuccess(response, { memberId }, 'Member updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Member code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:memberId/deactivate',
  asyncHandler(async (request, response) => {
    const memberId = Number(request.params.memberId);
    if (!Number.isInteger(memberId) || memberId < 1) {
      throw AppError.invalid('Invalid memberId.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblMember
       SET status = 'Inactive', isActive = 0, updated_by = ?, updated_at = CURRENT_TIMESTAMP
       WHERE member_id = ?`,
      [request.user?.userId ?? null, memberId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Member not found.');
    }

    sendSuccess(response, { memberId, status: 'Inactive' }, 'Member deactivated');
  })
);

router.delete(
  '/:memberId',
  asyncHandler(async (request, response) => {
    const memberId = Number(request.params.memberId);
    if (!Number.isInteger(memberId) || memberId < 1) {
      throw AppError.invalid('Invalid memberId.');
    }

    const [memberRows] = await pool.query<RowDataPacket[]>(
      `SELECT member_id FROM tblMember WHERE member_id = ? LIMIT 1`,
      [memberId]
    );
    if (!memberRows[0]) {
      throw AppError.notFound('Member not found.');
    }

    const [groupRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblChitGroupMember WHERE member_id = ?`,
      [memberId]
    );
    if (Number(groupRows[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Member deletion is blocked while chit group enrollments exist. Deactivate the member instead.'
      );
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(`DELETE FROM tblMemberDocument WHERE member_id = ?`, [memberId]);
      await connection.query(`DELETE FROM tblMemberContact WHERE member_id = ?`, [memberId]);
      await connection.query(`DELETE FROM tblMemberNominee WHERE member_id = ?`, [memberId]);
      await connection.query(`DELETE FROM tblMemberBankAccount WHERE member_id = ?`, [memberId]);
      await connection.query(`DELETE FROM tblMemberAddress WHERE member_id = ?`, [memberId]);
      await connection.query(`DELETE FROM tblMemberKyc WHERE member_id = ?`, [memberId]);
      await connection.query(`DELETE FROM tblMember WHERE member_id = ?`, [memberId]);
      await connection.commit();
      sendSuccess(response, { memberId }, 'Member deleted successfully');
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
