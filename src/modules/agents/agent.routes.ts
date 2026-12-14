/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the agent routes for the agents.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { nextBranchScopedCode } from '../../shared/branchCode';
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

/*
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the toIdArray type.
*/
const toIdArray = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => Number(item))
    .filter((item) => Number.isInteger(item) && item > 0);
};

/*
 * This function is used to define the generateAgentCode type.
*/
const generateAgentCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblAgent WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `AG-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the writeStatusHistory type.
*/
const writeStatusHistory = async (
  connection: PoolConnection,
  agentId: number,
  fromStatus: string | null,
  toStatus: string,
  changedBy: number | null,
  remarks: string | null
) => {
  if (fromStatus === toStatus) return;
  await connection.query(
    `INSERT INTO tblAgentStatusHistory (agent_id, from_status, to_status, remarks, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [agentId, fromStatus, toStatus, remarks, changedBy]
  );
};

const META_START = '---AGENT_META---';
const META_END = '---END_AGENT_META---';

/*
 * This function is used to define the parseAgentMeta type.
*/
const parseAgentMeta = (remarks: unknown) => {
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
  if (meta.introducedAsAgent) flags.push('A');
  if (meta.introducedAsGuarantor) flags.push('G');
  if (meta.introducedAsStaff) flags.push('S');
  if (!flags.length && meta.introducedAsAll) return 'M, A, G, S';
  return flags.join(', ') || 'A';
};

/*
 * This function is used to define the mapListRow type.
*/
const mapListRow = (row: RowDataPacket) => {
  const meta = parseAgentMeta(row.remarks);
  return {
    agentId: Number(row.agent_id),
    agentCode: row.agent_code,
    agentName: row.agent_name,
    agentType: row.agent_type,
    mobileNumber: row.mobile_number,
    fatherHusbandName: row.father_husband_name ?? null,
    place: row.place_city ?? row.city ?? null,
    branchId: row.branch_id ? Number(row.branch_id) : null,
    branchName: row.branch_name ?? null,
    branchCode: row.branch_code ?? null,
    assignedAreas: Number(row.assigned_areas ?? 0),
    assignedRoutes: Number(row.assigned_routes ?? 0),
    totalMembers: Number(row.total_members ?? 0),
    activeChitGroups: Number(row.active_chit_groups ?? 0),
    collectionAmount: Number(row.collection_amount ?? 0),
    commission: Number(row.commission_amount ?? 0),
    kycStatus: row.kyc_status ?? 'Pending',
    agentStatus: row.agent_status,
    joiningDate: row.joining_date,
    createdAt: row.created_at ?? null,
    activity: activityFromMeta(meta),
    remarks: row.remarks ?? null,
  };
};

/*
 * This function is used to define the upsertChildren type.
*/
const upsertChildren = async (
  connection: PoolConnection,
  agentId: number,
  body: Record<string, unknown>
) => {
  const address = (body.address ?? {}) as Record<string, unknown>;
  await connection.query(`DELETE FROM tblAgentAddress WHERE agent_id = ?`, [agentId]);
  await connection.query(
    `INSERT INTO tblAgentAddress (
       agent_id, address_line1, address_line2, state, district, taluk, city, pincode, address_proof_file_name
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      agentId,
      emptyToNull(address.addressLine1) ?? '',
      emptyToNull(address.addressLine2),
      emptyToNull(address.state) ?? '',
      emptyToNull(address.district) ?? '',
      emptyToNull(address.taluk),
      emptyToNull(address.city) ?? '',
      emptyToNull(address.pincode) ?? '',
      emptyToNull(address.addressProofFileName),
    ]
  );

  const assignment = (body.assignment ?? {}) as Record<string, unknown>;
  const branchId = intOrNull(assignment.branchId);
  if (!branchId) {
    throw AppError.validation('Branch is required.');
  }

  const areaIds = toIdArray(assignment.areaIds);
  const routeIds = toIdArray(assignment.routeIds);

  // Validate areas/routes belong to selected branch
  if (areaIds.length) {
    const [areaRows] = await connection.query<RowDataPacket[]>(
      `SELECT area_id FROM tblArea WHERE area_id IN (${areaIds.map(() => '?').join(',')}) AND branch_id = ?`,
      [...areaIds, branchId]
    );
    if (areaRows.length !== areaIds.length) {
      throw AppError.validation('Assigned areas must belong to the selected branch.');
    }
  }
  if (routeIds.length) {
    const [routeRows] = await connection.query<RowDataPacket[]>(
      `SELECT route_id FROM tblRoute WHERE route_id IN (${routeIds.map(() => '?').join(',')}) AND branch_id = ?`,
      [...routeIds, branchId]
    );
    if (routeRows.length !== routeIds.length) {
      throw AppError.validation('Assigned routes must belong to the selected branch.');
    }
  }

  await connection.query(
    `UPDATE tblAgentBranchAssignment SET is_current = 0 WHERE agent_id = ?`,
    [agentId]
  );
  const [assignmentResult] = await connection.query<ResultSetHeader>(
    `INSERT INTO tblAgentBranchAssignment (
       agent_id, branch_id, department_id, reporting_manager_id, reporting_manager_type,
       assignment_start_date, assignment_end_date, collection_responsibility, is_current
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      agentId,
      branchId,
      intOrNull(assignment.departmentId),
      intOrNull(assignment.reportingManagerId),
      emptyToNull(assignment.reportingManagerType),
      dateOrNull(assignment.assignmentStartDate) ?? new Date().toISOString().slice(0, 10),
      dateOrNull(assignment.assignmentEndDate),
      boolToTiny(assignment.collectionResponsibility, true),
    ]
  );
  const assignmentId = Number(assignmentResult.insertId);

  await connection.query(`DELETE FROM tblAgentAreaMapping WHERE agent_id = ?`, [agentId]);
  for (const areaId of areaIds) {
    await connection.query(
      `INSERT INTO tblAgentAreaMapping (agent_id, area_id, assignment_id) VALUES (?, ?, ?)`,
      [agentId, areaId, assignmentId]
    );
  }

  await connection.query(`DELETE FROM tblAgentRouteMapping WHERE agent_id = ?`, [agentId]);
  for (const routeId of routeIds) {
    await connection.query(
      `INSERT INTO tblAgentRouteMapping (agent_id, route_id, assignment_id) VALUES (?, ?, ?)`,
      [agentId, routeId, assignmentId]
    );
  }

  const kyc = (body.kyc ?? {}) as Record<string, unknown>;
  const pan = emptyToNull(kyc.panNumber)?.toUpperCase() ?? null;
  const aadhaar = emptyToNull(kyc.aadhaarNumber)?.replace(/\D/g, '') ?? null;
  const [existingKyc] = await connection.query<RowDataPacket[]>(
    `SELECT kyc_id FROM tblAgentKyc WHERE agent_id = ? LIMIT 1`,
    [agentId]
  );
  if (existingKyc[0]) {
    await connection.query(
      `UPDATE tblAgentKyc
       SET pan_encrypted = COALESCE(?, pan_encrypted),
           pan_last4 = COALESCE(?, pan_last4),
           aadhaar_encrypted = COALESCE(?, aadhaar_encrypted),
           aadhaar_last4 = COALESCE(?, aadhaar_last4),
           voter_id = ?,
           driving_licence = ?,
           kyc_status = ?,
           police_verification = ?,
           verification_remarks = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE agent_id = ?`,
      [
        pan ? encryptField(pan) : null,
        pan ? lastDigits(pan, 4) : null,
        aadhaar ? encryptField(aadhaar) : null,
        aadhaar ? lastDigits(aadhaar, 4) : null,
        emptyToNull(kyc.voterId),
        emptyToNull(kyc.drivingLicence),
        emptyToNull(kyc.kycStatus) ?? 'Pending',
        emptyToNull(kyc.policeVerification),
        emptyToNull(kyc.verificationRemarks),
        agentId,
      ]
    );
  } else {
    await connection.query(
      `INSERT INTO tblAgentKyc (
         agent_id, pan_encrypted, pan_last4, aadhaar_encrypted, aadhaar_last4,
         voter_id, driving_licence, kyc_status, police_verification, verification_remarks
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        agentId,
        pan ? encryptField(pan) : null,
        pan ? lastDigits(pan, 4) : null,
        aadhaar ? encryptField(aadhaar) : null,
        aadhaar ? lastDigits(aadhaar, 4) : null,
        emptyToNull(kyc.voterId),
        emptyToNull(kyc.drivingLicence),
        emptyToNull(kyc.kycStatus) ?? 'Pending',
        emptyToNull(kyc.policeVerification),
        emptyToNull(kyc.verificationRemarks),
      ]
    );
  }

  const bank = (body.bank ?? {}) as Record<string, unknown>;
  const accountNumber = emptyToNull(bank.accountNumber)?.replace(/\s/g, '') ?? null;
  const accountHolderName = emptyToNull(bank.accountHolderName);
  const bankName = emptyToNull(bank.bankName);
  const ifscCode = emptyToNull(bank.ifscCode)?.toUpperCase() ?? null;
  const bankProvided = Boolean(accountNumber || accountHolderName || bankName || ifscCode);
  if (bankProvided && (!accountHolderName || !bankName || !ifscCode)) {
    throw AppError.validation('Account holder name, bank name and IFSC are required.');
  }

  if (bankProvided) {
    const [existingBank] = await connection.query<RowDataPacket[]>(
      `SELECT bank_account_id FROM tblAgentBankAccount WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );
    if (existingBank[0]) {
      await connection.query(
        `UPDATE tblAgentBankAccount
         SET account_holder_name = ?,
             bank_name = ?,
             branch_name = ?,
             account_number_encrypted = COALESCE(?, account_number_encrypted),
             account_number_last4 = COALESCE(?, account_number_last4),
             ifsc_code = ?,
             account_type = ?,
             cancelled_cheque_file_name = ?,
             bank_verification_status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE agent_id = ?`,
        [
          accountHolderName,
          bankName,
          emptyToNull(bank.branchName),
          accountNumber ? encryptField(accountNumber) : null,
          accountNumber ? lastDigits(accountNumber, 4) : null,
          ifscCode,
          emptyToNull(bank.accountType) ?? 'Savings',
          emptyToNull(bank.cancelledChequeFileName),
          emptyToNull(bank.bankVerificationStatus) ?? 'Pending',
          agentId,
        ]
      );
    } else {
      if (!accountNumber) {
        throw AppError.validation('Account number is required.');
      }
      await connection.query(
        `INSERT INTO tblAgentBankAccount (
           agent_id, account_holder_name, bank_name, branch_name, account_number_encrypted,
           account_number_last4, ifsc_code, account_type, cancelled_cheque_file_name, bank_verification_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          agentId,
          accountHolderName,
          bankName,
          emptyToNull(bank.branchName),
          encryptField(accountNumber),
          lastDigits(accountNumber, 4),
          ifscCode,
          emptyToNull(bank.accountType) ?? 'Savings',
          emptyToNull(bank.cancelledChequeFileName),
          emptyToNull(bank.bankVerificationStatus) ?? 'Pending',
        ]
      );
    }
  }

  const commission = (body.commission ?? {}) as Record<string, unknown>;
  const commissionType = emptyToNull(commission.commissionType) ?? 'Percentage';
  const collectionCommissionPercent = numOrNull(commission.collectionCommissionPercent);
  const commissionEffectiveDate = dateOrNull(commission.commissionEffectiveDate);
  const commissionProvided = collectionCommissionPercent !== null || Boolean(commissionEffectiveDate);
  if (commissionProvided && (collectionCommissionPercent === null || !commissionEffectiveDate)) {
    throw AppError.validation('Collection commission and effective date are required.');
  }

  if (commissionProvided) {
    await connection.query(
      `UPDATE tblAgentCommissionSetting SET is_current = 0 WHERE agent_id = ?`,
      [agentId]
    );
    await connection.query(
      `INSERT INTO tblAgentCommissionSetting (
         agent_id, commission_type, collection_commission_percent, enrollment_commission, auction_commission,
         commission_effective_date, commission_calculation_basis, minimum_commission, maximum_commission, is_current
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        agentId,
        commissionType,
        collectionCommissionPercent,
        numOrNull(commission.enrollmentCommission),
        numOrNull(commission.auctionCommission),
        commissionEffectiveDate,
        emptyToNull(commission.commissionCalculationBasis) ?? 'Collected Amount',
        numOrNull(commission.minimumCommission),
        numOrNull(commission.maximumCommission),
      ]
    );
  }

  const documents = Array.isArray(body.documents) ? body.documents : [];
  if (documents.length > 0) {
    await connection.query(`DELETE FROM tblAgentDocument WHERE agent_id = ?`, [agentId]);
    for (const doc of documents) {
      const item = doc as Record<string, unknown>;
      const documentType = emptyToNull(item.documentType);
      const fileName = emptyToNull(item.fileName);
      if (!documentType || !fileName) continue;
      await connection.query(
        `INSERT INTO tblAgentDocument (agent_id, document_type, file_name, file_path, status)
         VALUES (?, ?, ?, ?, 'Uploaded')`,
        [agentId, documentType, fileName, emptyToNull(item.filePath)]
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
    const { prefix, code } = await nextBranchScopedCode(branchId, 'tblAgent', 'agent_code');
    sendSuccess(response, { prefix, agentCode: code });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const areaId = intOrNull(request.query.areaId);
    const routeId = intOrNull(request.query.routeId);
    const agentStatus =
      typeof request.query.agentStatus === 'string' ? request.query.agentStatus.trim() : '';
    const kycStatus =
      typeof request.query.kycStatus === 'string' ? request.query.kycStatus.trim() : '';
    const joiningDateFrom =
      typeof request.query.joiningDateFrom === 'string' ? request.query.joiningDateFrom.trim() : '';
    const joiningDateTo =
      typeof request.query.joiningDateTo === 'string' ? request.query.joiningDateTo.trim() : '';
    const collectionPerformance =
      typeof request.query.collectionPerformance === 'string'
        ? request.query.collectionPerformance.trim()
        : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['a.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(a.agent_code LIKE ? OR a.agent_name LIKE ? OR a.mobile_number LIKE ? OR a.email LIKE ? OR a.father_husband_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (agentStatus) {
      filters.push('a.agent_status = ?');
      params.push(agentStatus);
    }
    if (kycStatus) {
      filters.push(`COALESCE(k.kyc_status, 'Pending') = ?`);
      params.push(kycStatus);
    }
    if (joiningDateFrom) {
      filters.push('a.joining_date >= ?');
      params.push(joiningDateFrom);
    }
    if (joiningDateTo) {
      filters.push('a.joining_date <= ?');
      params.push(joiningDateTo);
    }
    if (branchId) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblAgentBranchAssignment ba
           WHERE ba.agent_id = a.agent_id AND ba.is_current = 1 AND ba.branch_id = ?
         )`
      );
      params.push(branchId);
    }
    if (areaId) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblAgentAreaMapping am
           WHERE am.agent_id = a.agent_id AND am.area_id = ?
         )`
      );
      params.push(areaId);
    }
    if (routeId) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblAgentRouteMapping rm
           WHERE rm.agent_id = a.agent_id AND rm.route_id = ?
         )`
      );
      params.push(routeId);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblAgent a
       LEFT JOIN tblAgentKyc k ON k.agent_id = a.agent_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         ba.branch_id,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         COALESCE(k.kyc_status, 'Pending') AS kyc_status,
         addr.city AS place_city,
         (SELECT COUNT(*) FROM tblAgentAreaMapping am WHERE am.agent_id = a.agent_id) AS assigned_areas,
         (SELECT COUNT(*) FROM tblAgentRouteMapping rm WHERE rm.agent_id = a.agent_id) AS assigned_routes,
         (SELECT COUNT(*) FROM tblMember m WHERE m.agent_id = a.agent_id) AS total_members,
         (
           SELECT COUNT(DISTINCT cgm.group_id)
           FROM tblMember m
           INNER JOIN tblChitGroupMember cgm ON cgm.member_id = m.member_id AND cgm.member_status = 'Active'
           WHERE m.agent_id = a.agent_id
         ) AS active_chit_groups,
         (
           SELECT COALESCE(SUM(h.collection_amount), 0)
           FROM tblAgentCommissionHistory h
           WHERE h.agent_id = a.agent_id
         ) AS collection_amount,
         (
           SELECT COALESCE(SUM(h.commission_amount), 0)
           FROM tblAgentCommissionHistory h
           WHERE h.agent_id = a.agent_id
         ) AS commission_amount
       FROM tblAgent a
       LEFT JOIN tblAgentKyc k ON k.agent_id = a.agent_id
       LEFT JOIN tblAgentBranchAssignment ba ON ba.agent_id = a.agent_id AND ba.is_current = 1
       LEFT JOIN tblBranch b ON b.branchID = ba.branch_id
       LEFT JOIN tblAgentAddress addr ON addr.agent_id = a.agent_id
       WHERE ${where}
       ORDER BY a.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    let dataRows = rows.map(mapListRow);
    if (collectionPerformance === 'High') {
      dataRows = dataRows.filter((row) => row.collectionAmount >= 100000);
    } else if (collectionPerformance === 'Medium') {
      dataRows = dataRows.filter(
        (row) => row.collectionAmount >= 25000 && row.collectionAmount < 100000
      );
    } else if (collectionPerformance === 'Low') {
      dataRows = dataRows.filter((row) => row.collectionAmount < 25000);
    }

    const data = {
      data: dataRows,
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No agents found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:agentId/opening-balances',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const [agentRows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id, agent_name, agent_code FROM tblAgent WHERE agent_id = ? AND isPublish = 1 LIMIT 1`,
      [agentId]
    );
    if (!agentRows[0]) {
      throw AppError.notFound('Agent not found.');
    }

    const [branchRows] = await pool.query<RowDataPacket[]>(
      `SELECT
         b.branchID AS branch_id,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         COALESCE(ob.opening_balance, 0) AS opening_balance,
         COALESCE(ob.balance_type, 'Cr') AS balance_type,
         ob.balance_id
       FROM tblBranch b
       LEFT JOIN tblAgentOpeningBalance ob
         ON ob.branch_id = b.branchID AND ob.agent_id = ?
       WHERE COALESCE(b.isActive, 1) = 1
       ORDER BY b.branchName ASC`
      ,
      [agentId]
    );

    sendSuccess(response, {
      agentId,
      agentName: agentRows[0].agent_name,
      agentCode: agentRows[0].agent_code,
      branches: branchRows.map((row) => ({
        balanceId: row.balance_id ? Number(row.balance_id) : null,
        branchId: Number(row.branch_id),
        branchName: row.branch_name,
        branchCode: row.branch_code,
        openingBalance: Number(row.opening_balance ?? 0),
        balanceType: row.balance_type === 'Dr' ? 'Dr' : 'Cr',
      })),
    });
  })
);

router.put(
  '/:agentId/opening-balances',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const [agentRows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id FROM tblAgent WHERE agent_id = ? AND isPublish = 1 LIMIT 1`,
      [agentId]
    );
    if (!agentRows[0]) {
      throw AppError.notFound('Agent not found.');
    }

    const body = request.body as Record<string, unknown>;
    const rows = Array.isArray(body.balances) ? body.balances : [];
    if (!rows.length) {
      throw AppError.validation('At least one branch opening balance is required.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      for (const item of rows) {
        const row = item as Record<string, unknown>;
        const branchId = intOrNull(row.branchId);
        const openingBalance = numOrNull(row.openingBalance) ?? 0;
        const balanceTypeRaw = emptyToNull(row.balanceType) ?? 'Cr';
        const balanceType = balanceTypeRaw === 'Dr' ? 'Dr' : 'Cr';
        if (!branchId) continue;

        await connection.query(
          `INSERT INTO tblAgentOpeningBalance
             (agent_id, branch_id, opening_balance, balance_type, created_by)
           VALUES (?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             opening_balance = VALUES(opening_balance),
             balance_type = VALUES(balance_type),
             updated_at = CURRENT_TIMESTAMP`,
          [agentId, branchId, openingBalance, balanceType, request.user?.userId ?? null]
        );
      }
      await connection.commit();
      sendSuccess(response, { agentId }, 'Agent opening balances saved');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.get(
  '/:agentId',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         ba.assignment_id,
         ba.branch_id,
         ba.department_id,
         ba.reporting_manager_id,
         ba.reporting_manager_type,
         ba.assignment_start_date,
         ba.assignment_end_date,
         ba.collection_responsibility,
         b.branchName AS branch_name,
         b.branchCode AS branch_code,
         d.department_name,
         COALESCE(k.kyc_status, 'Pending') AS kyc_status,
         k.pan_last4,
         k.aadhaar_last4,
         k.voter_id,
         k.driving_licence,
         k.police_verification,
         k.verification_remarks AS kyc_remarks,
         addr.address_line1,
         addr.address_line2,
         addr.state,
         addr.district,
         addr.taluk,
         addr.city,
         addr.pincode,
         addr.address_proof_file_name,
         bank.account_holder_name,
         bank.bank_name,
         bank.branch_name AS bank_branch_name,
         bank.account_number_last4,
         bank.ifsc_code,
         bank.account_type,
         bank.cancelled_cheque_file_name,
         bank.bank_verification_status,
         cs.commission_type,
         cs.collection_commission_percent,
         cs.enrollment_commission,
         cs.auction_commission,
         cs.commission_effective_date,
         cs.commission_calculation_basis,
         cs.minimum_commission,
         cs.maximum_commission
       FROM tblAgent a
       LEFT JOIN tblAgentBranchAssignment ba ON ba.agent_id = a.agent_id AND ba.is_current = 1
       LEFT JOIN tblBranch b ON b.branchID = ba.branch_id
       LEFT JOIN tblDepartment d ON d.department_id = ba.department_id
       LEFT JOIN tblAgentKyc k ON k.agent_id = a.agent_id
       LEFT JOIN tblAgentAddress addr ON addr.agent_id = a.agent_id
       LEFT JOIN tblAgentBankAccount bank ON bank.agent_id = a.agent_id
       LEFT JOIN tblAgentCommissionSetting cs ON cs.agent_id = a.agent_id AND cs.is_current = 1
       WHERE a.agent_id = ? AND a.isPublish = 1
       LIMIT 1`,
      [agentId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Agent not found.');
    }

    const row = rows[0];

    const [areas] = await pool.query<RowDataPacket[]>(
      `SELECT am.area_id, ar.area_code, ar.area_name
       FROM tblAgentAreaMapping am
       LEFT JOIN tblArea ar ON ar.area_id = am.area_id
       WHERE am.agent_id = ?`,
      [agentId]
    );

    const [routes] = await pool.query<RowDataPacket[]>(
      `SELECT rm.route_id, r.route_code, r.route_name
       FROM tblAgentRouteMapping rm
       LEFT JOIN tblRoute r ON r.route_id = rm.route_id
       WHERE rm.agent_id = ?`,
      [agentId]
    );

    const [docs] = await pool.query<RowDataPacket[]>(
      `SELECT document_id, document_type, file_name, status, uploaded_at
       FROM tblAgentDocument WHERE agent_id = ? ORDER BY document_id ASC`,
      [agentId]
    );

    const [members] = await pool.query<RowDataPacket[]>(
      `SELECT member_id, member_code, member_name, mobile_number, status, registration_date
       FROM tblMember WHERE agent_id = ? ORDER BY member_name ASC`,
      [agentId]
    );

    const [chitGroups] = await pool.query<RowDataPacket[]>(
      `SELECT DISTINCT g.group_id, g.group_code, g.group_name, g.group_status, g.group_start_date
       FROM tblMember m
       INNER JOIN tblChitGroupMember cgm ON cgm.member_id = m.member_id AND cgm.member_status = 'Active'
       INNER JOIN tblChitGroup g ON g.group_id = cgm.group_id
       WHERE m.agent_id = ?
       ORDER BY g.group_name ASC`,
      [agentId]
    );

    const [commissionHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, period_from, period_to, collection_amount, commission_amount, commission_type, remarks, created_at
       FROM tblAgentCommissionHistory WHERE agent_id = ? ORDER BY created_at DESC`,
      [agentId]
    );

    const [statusHistory] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, from_status, to_status, remarks, changed_by, changed_at
       FROM tblAgentStatusHistory WHERE agent_id = ? ORDER BY changed_at DESC`,
      [agentId]
    );

    const [assignments] = await pool.query<RowDataPacket[]>(
      `SELECT
         ba.*,
         b.branchName AS branch_name,
         d.department_name
       FROM tblAgentBranchAssignment ba
       LEFT JOIN tblBranch b ON b.branchID = ba.branch_id
       LEFT JOIN tblDepartment d ON d.department_id = ba.department_id
       WHERE ba.agent_id = ?
       ORDER BY ba.is_current DESC, ba.assignment_start_date DESC`,
      [agentId]
    );

    sendSuccess(response, {
      ...mapListRow({
        ...row,
        assigned_areas: areas.length,
        assigned_routes: routes.length,
        total_members: members.length,
        active_chit_groups: chitGroups.length,
        collection_amount: commissionHistory.reduce(
          (sum, item) => sum + Number(item.collection_amount ?? 0),
          0
        ),
        commission_amount: commissionHistory.reduce(
          (sum, item) => sum + Number(item.commission_amount ?? 0),
          0
        ),
      }),
      fatherHusbandName: row.father_husband_name,
      gender: row.gender,
      dateOfBirth: row.date_of_birth,
      maritalStatus: row.marital_status,
      alternateMobile: row.alternate_mobile,
      email: row.email,
      profilePhotoFileName: row.profile_photo_file_name,
      address: {
        addressLine1: row.address_line1 ?? '',
        addressLine2: row.address_line2 ?? null,
        state: row.state ?? '',
        district: row.district ?? '',
        taluk: row.taluk ?? null,
        city: row.city ?? '',
        pincode: row.pincode ?? '',
        addressProofFileName: row.address_proof_file_name ?? null,
      },
      assignment: {
        assignmentId: row.assignment_id ? Number(row.assignment_id) : null,
        branchId: row.branch_id ? Number(row.branch_id) : null,
        branchName: row.branch_name ?? null,
        departmentId: row.department_id ? Number(row.department_id) : null,
        departmentName: row.department_name ?? null,
        reportingManagerId: row.reporting_manager_id ? Number(row.reporting_manager_id) : null,
        reportingManagerType: row.reporting_manager_type ?? null,
        assignmentStartDate: row.assignment_start_date ?? null,
        assignmentEndDate: row.assignment_end_date ?? null,
        collectionResponsibility: Boolean(row.collection_responsibility),
        areaIds: areas.map((item) => Number(item.area_id)),
        areas: areas.map((item) => ({
          areaId: Number(item.area_id),
          areaCode: item.area_code,
          areaName: item.area_name,
        })),
        routeIds: routes.map((item) => Number(item.route_id)),
        routes: routes.map((item) => ({
          routeId: Number(item.route_id),
          routeCode: item.route_code,
          routeName: item.route_name,
        })),
      },
      kyc: {
        kycStatus: row.kyc_status ?? 'Pending',
        panMasked: maskPan(null, row.pan_last4),
        aadhaarMasked: maskAadhaar(row.aadhaar_last4),
        voterId: row.voter_id ?? null,
        drivingLicence: row.driving_licence ?? null,
        policeVerification: row.police_verification ?? null,
        verificationRemarks: row.kyc_remarks ?? null,
      },
      bank: {
        accountHolderName: row.account_holder_name ?? null,
        bankName: row.bank_name ?? null,
        branchName: row.bank_branch_name ?? null,
        accountNumberMasked: maskAccountNumber(row.account_number_last4),
        ifscCode: row.ifsc_code ?? null,
        accountType: row.account_type ?? 'Savings',
        cancelledChequeFileName: row.cancelled_cheque_file_name ?? null,
        bankVerificationStatus: row.bank_verification_status ?? 'Pending',
      },
      commission: {
        commissionType: row.commission_type ?? 'Percentage',
        collectionCommissionPercent:
          row.collection_commission_percent === null ||
          row.collection_commission_percent === undefined
            ? null
            : Number(row.collection_commission_percent),
        enrollmentCommission:
          row.enrollment_commission === null || row.enrollment_commission === undefined
            ? null
            : Number(row.enrollment_commission),
        auctionCommission:
          row.auction_commission === null || row.auction_commission === undefined
            ? null
            : Number(row.auction_commission),
        commissionEffectiveDate: row.commission_effective_date ?? null,
        commissionCalculationBasis: row.commission_calculation_basis ?? 'Collected Amount',
        minimumCommission:
          row.minimum_commission === null || row.minimum_commission === undefined
            ? null
            : Number(row.minimum_commission),
        maximumCommission:
          row.maximum_commission === null || row.maximum_commission === undefined
            ? null
            : Number(row.maximum_commission),
      },
      documents: docs.map((item) => ({
        documentId: Number(item.document_id),
        documentType: item.document_type,
        fileName: item.file_name,
        status: item.status,
        uploadedAt: item.uploaded_at,
      })),
      members: members.map((item) => ({
        memberId: Number(item.member_id),
        memberCode: item.member_code,
        memberName: item.member_name,
        mobileNumber: item.mobile_number,
        status: item.status,
        registrationDate: item.registration_date,
      })),
      chitGroups: chitGroups.map((item) => ({
        groupId: Number(item.group_id),
        groupCode: item.group_code,
        groupName: item.group_name,
        groupStatus: item.group_status,
        groupStartDate: item.group_start_date,
      })),
      collectionHistory: commissionHistory.map((item) => ({
        historyId: Number(item.history_id),
        periodFrom: item.period_from,
        periodTo: item.period_to,
        collectionAmount: Number(item.collection_amount ?? 0),
        commissionAmount: Number(item.commission_amount ?? 0),
        commissionType: item.commission_type,
        remarks: item.remarks,
        createdAt: item.created_at,
      })),
      commissionHistory: commissionHistory.map((item) => ({
        historyId: Number(item.history_id),
        periodFrom: item.period_from,
        periodTo: item.period_to,
        collectionAmount: Number(item.collection_amount ?? 0),
        commissionAmount: Number(item.commission_amount ?? 0),
        commissionType: item.commission_type,
        remarks: item.remarks,
        createdAt: item.created_at,
      })),
      assignments: assignments.map((item) => ({
        assignmentId: Number(item.assignment_id),
        branchId: Number(item.branch_id),
        branchName: item.branch_name,
        departmentId: item.department_id ? Number(item.department_id) : null,
        departmentName: item.department_name,
        assignmentStartDate: item.assignment_start_date,
        assignmentEndDate: item.assignment_end_date,
        collectionResponsibility: Boolean(item.collection_responsibility),
        isCurrent: Boolean(item.is_current),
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
    const agentName = emptyToNull(body.agentName);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const joiningDate = dateOrNull(body.joiningDate);
    const address = (body.address ?? {}) as Record<string, unknown>;

    if (!agentName || !mobileNumber || !joiningDate) {
      throw AppError.validation('Agent name, mobile number and joining date are required.');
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
      const agentCode =
        (emptyToNull(body.agentCode) as string) || (await generateAgentCode(connection));

      const [dup] = await connection.query<RowDataPacket[]>(
        `SELECT agent_id FROM tblAgent WHERE agent_code = ? LIMIT 1`,
        [agentCode]
      );
      if (dup[0]) {
        throw AppError.exists('Agent code already exists.');
      }

      const [dupMobile] = await connection.query<RowDataPacket[]>(
        `SELECT agent_id FROM tblAgent
         WHERE mobile_number = ? AND agent_status <> 'Deleted' AND isPublish = 1
         LIMIT 1`,
        [mobileNumber]
      );
      if (dupMobile[0]) {
        throw AppError.exists('An agent with this mobile number already exists.');
      }

      const agentStatus = emptyToNull(body.agentStatus) ?? 'Active';
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblAgent (
           agent_code, agent_type, agent_name, father_husband_name, gender, date_of_birth,
           marital_status, mobile_number, alternate_mobile, email, profile_photo_file_name,
           joining_date, agent_status, remarks, created_by, createdBy, isPublish, isActive
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          agentCode,
          emptyToNull(body.agentType) ?? 'Individual',
          agentName,
          emptyToNull(body.fatherHusbandName),
          emptyToNull(body.gender),
          dateOrNull(body.dateOfBirth),
          emptyToNull(body.maritalStatus),
          mobileNumber,
          emptyToNull(body.alternateMobile),
          emptyToNull(body.email),
          emptyToNull(body.profilePhotoFileName),
          joiningDate,
          agentStatus,
          emptyToNull(body.remarks),
          request.user?.userId ?? null,
          request.user?.userId ?? null,
          agentStatus === 'Active' ? 1 : 0,
        ]
      );

      const agentId = Number(result.insertId);
      await upsertChildren(connection, agentId, body);
      await writeStatusHistory(
        connection,
        agentId,
        null,
        agentStatus,
        request.user?.userId ?? null,
        'Initial status'
      );
      await connection.commit();
      sendSuccess(response, { agentId, agentCode }, 'Agent created');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:agentId',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const body = request.body as Record<string, unknown>;
    const agentName = emptyToNull(body.agentName);
    const mobileNumber = emptyToNull(body.mobileNumber);
    const joiningDate = dateOrNull(body.joiningDate);
    const address = (body.address ?? {}) as Record<string, unknown>;

    if (!agentName || !mobileNumber || !joiningDate) {
      throw AppError.validation('Agent name, mobile number and joining date are required.');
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
      `SELECT * FROM tblAgent WHERE agent_id = ? AND isPublish = 1 LIMIT 1`,
      [agentId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Agent not found.');
    }
    const existing = existingRows[0];
    const agentStatus = emptyToNull(body.agentStatus) ?? existing.agent_status;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAgent
         SET agent_type = ?,
             agent_name = ?,
             father_husband_name = ?,
             gender = ?,
             date_of_birth = ?,
             marital_status = ?,
             mobile_number = ?,
             alternate_mobile = ?,
             email = ?,
             profile_photo_file_name = ?,
             joining_date = ?,
             agent_status = ?,
             remarks = ?,
             isActive = ?,
             updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE agent_id = ?`,
        [
          emptyToNull(body.agentType) ?? 'Individual',
          agentName,
          emptyToNull(body.fatherHusbandName),
          emptyToNull(body.gender),
          dateOrNull(body.dateOfBirth),
          emptyToNull(body.maritalStatus),
          mobileNumber,
          emptyToNull(body.alternateMobile),
          emptyToNull(body.email),
          emptyToNull(body.profilePhotoFileName),
          joiningDate,
          agentStatus,
          emptyToNull(body.remarks),
          agentStatus === 'Active' ? 1 : 0,
          request.user?.userId ?? null,
          agentId,
        ]
      );

      await upsertChildren(connection, agentId, body);
      await writeStatusHistory(
        connection,
        agentId,
        existing.agent_status,
        agentStatus,
        request.user?.userId ?? null,
        null
      );
      await connection.commit();
      sendSuccess(response, { agentId }, 'Agent updated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:agentId/activate',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id, agent_status FROM tblAgent WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Agent not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAgent
         SET agent_status = 'Active', isActive = 1, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
         WHERE agent_id = ?`,
        [request.user?.userId ?? null, agentId]
      );
      await writeStatusHistory(
        connection,
        agentId,
        rows[0].agent_status,
        'Active',
        request.user?.userId ?? null,
        'Agent activated'
      );
      await connection.commit();
      sendSuccess(response, { agentId, agentStatus: 'Active' }, 'Agent activated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:agentId/deactivate',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id, agent_status FROM tblAgent WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Agent not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAgent
         SET agent_status = 'Inactive', isActive = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
         WHERE agent_id = ?`,
        [request.user?.userId ?? null, agentId]
      );
      await writeStatusHistory(
        connection,
        agentId,
        rows[0].agent_status,
        'Inactive',
        request.user?.userId ?? null,
        'Agent deactivated'
      );
      await connection.commit();
      sendSuccess(response, { agentId, agentStatus: 'Inactive' }, 'Agent deactivated');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:agentId',
  asyncHandler(async (request, response) => {
    const agentId = Number(request.params.agentId);
    if (!Number.isInteger(agentId) || agentId < 1) {
      throw AppError.invalid('Invalid agentId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id, agent_status FROM tblAgent WHERE agent_id = ? AND isPublish = 1 LIMIT 1`,
      [agentId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Agent not found.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblAgent
         SET agent_status = 'Deleted', isPublish = 0, isActive = 0, updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE agent_id = ?`,
        [request.user?.userId ?? null, agentId]
      );
      await writeStatusHistory(
        connection,
        agentId,
        rows[0].agent_status,
        'Deleted',
        request.user?.userId ?? null,
        'Agent deleted'
      );
      await connection.commit();
      sendNoData(response, 'Agent deleted');
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
