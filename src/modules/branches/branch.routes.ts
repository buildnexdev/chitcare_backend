/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the branch routes for the branches.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the numOrNull type.
*/
const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = true) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

const BRANCH_SELECT = `SELECT
         b.*,
         u.FullName AS managerName,
         u.firstName AS managerFirstName,
         u.lastName AS managerLastName,
         u.employeeCode AS managerCode,
         cu.FullName AS createdByName,
         cu.firstName AS createdByFirstName,
         cu.lastName AS createdByLastName,
         uu.FullName AS updatedByName,
         uu.firstName AS updatedByFirstName,
         uu.lastName AS updatedByLastName
       FROM tblBranch b
       LEFT JOIN tblUser u ON u.UserId = b.branchManagerID
       LEFT JOIN tblUser cu ON cu.UserId = b.createdBy
       LEFT JOIN tblUser uu ON uu.UserId = b.updatedBy`;

/*
 * This function is used to define the mapBranchRow type.
*/
const mapBranchRow = (row: RowDataPacket) => ({
  branchID: Number(row.branchID),
  branchCode: row.branchCode,
  branchName: row.branchName,
  branchPhoneNumber: row.branchPhoneNumber,
  branchMailId: row.branchMailId,
  branchAddressLine1: row.branchAddressLine1,
  branchAddressLine2: row.branchAddressLine2,
  branchAddressLine3: row.branchAddressLine3 ?? null,
  branchPincode: row.branchPincode,
  branchDistrict: row.branchDistrict ?? null,
  branchAccount: row.branchAccount ?? null,
  bankAccount: row.bankAccount ?? null,
  branchCity: row.branchCity,
  branchState: row.branchState,
  branchCountry: row.branchCountry,
  branchManagerID: row.branchManagerID ? Number(row.branchManagerID) : null,
  managerName:
    row.managerName || `${row.managerFirstName ?? ''} ${row.managerLastName ?? ''}`.trim() || null,
  managerCode: row.managerCode,
  isActive: Boolean(row.isActive),
  isPublish: Boolean(row.isPublish),
  createdBy: row.createdBy ? Number(row.createdBy) : null,
  updatedBy: row.updatedBy ? Number(row.updatedBy) : null,
  createdByName:
    row.createdByName ||
    `${row.createdByFirstName ?? ''} ${row.createdByLastName ?? ''}`.trim() ||
    null,
  updatedByName:
    row.updatedByName ||
    `${row.updatedByFirstName ?? ''} ${row.updatedByLastName ?? ''}`.trim() ||
    null,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

router.use(requireAuthentication);

router.get(
  '/pincode/:pincode',
  asyncHandler(async (request, response) => {
    const pincode = String(request.params.pincode ?? '').trim();
    if (!/^\d{6}$/.test(pincode)) {
      throw AppError.validation('Enter a valid 6-digit pincode.');
    }

    const apiResponse = await fetch(`https://api.postalpincode.in/pincode/${pincode}`);
    const payload = (await apiResponse.json()) as Array<{
      Status?: string;
      Message?: string;
      PostOffice?: Array<{
        Name?: string;
        District?: string;
        State?: string;
        Country?: string;
        Block?: string;
      }> | null;
    }>;

    const first = payload?.[0];
    if (!first || first.Status !== 'Success' || !first.PostOffice?.length) {
      throw AppError.notFound('Pincode not found.');
    }

    const office = first.PostOffice[0];
    sendSuccess(response, {
      pincode,
      city: office.Name || office.Block || office.District || '',
      district: office.District || '',
      state: office.State || '',
      country: office.Country || 'India',
      area: office.Name || '',
      block: office.Block || '',
    });
  })
);

router.get(
  '/account-options',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.account_id,
         a.account_code,
         a.account_name,
         a.account_type,
         g.group_name,
         CASE
           WHEN LOWER(COALESCE(g.group_name, '')) LIKE '%bank%'
             OR LOWER(COALESCE(a.account_type, '')) LIKE '%bank%'
             OR EXISTS (
               SELECT 1 FROM tblAccountBankDetail bd WHERE bd.account_id = a.account_id
             )
           THEN 1 ELSE 0
         END AS is_bank_account
       FROM tblAccount a
       LEFT JOIN tblAccountGroup g ON g.group_id = a.account_group_id
       WHERE a.status = 'Active'
       ORDER BY a.account_name ASC
       LIMIT 1000`
    );

    const data = rows.map((row) => ({
      accountId: Number(row.account_id),
      accountCode: row.account_code ?? '',
      accountName: row.account_name ?? '',
      accountType: row.account_type ?? null,
      groupName: row.group_name ?? null,
      isBankAccount: Boolean(row.is_bank_account),
      label: `${row.account_code ? `${row.account_code} — ` : ''}${row.account_name ?? ''}`,
    }));

    sendSuccess(response, {
      bankAccounts: data.filter((item) => item.isBankAccount),
      branchAccounts: data,
    });
  })
);

router.get(
  '/managers',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         u.UserId AS userID,
         u.employeeCode,
         u.FullName AS fullName,
         u.firstName,
         u.lastName,
         u.PhoneNumber AS phoneNumber,
         u.Email AS email,
         o.department,
         o.designation
       FROM tblUser u
       LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
       WHERE u.IsActive = 1
         AND (u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL OR u.Role = 'Admin')
       ORDER BY u.FullName ASC, u.firstName ASC`
    );

    const data = rows.map((row) => ({
      userID: Number(row.userID),
      employeeCode: row.employeeCode,
      fullName:
        row.fullName ||
        `${row.firstName ?? ''} ${row.lastName ?? ''}`.trim() ||
        `User #${row.userID}`,
      phoneNumber: row.phoneNumber,
      email: row.email,
      department: row.department,
      designation: row.designation,
    }));

    if (data.length === 0) {
      sendNoData(response, { data }, 'No staff found');
      return;
    }

    sendSuccess(response, { data });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;
    const includeUnpublished =
      request.query.includeUnpublished === '1' ||
      request.query.includeUnpublished === 'true' ||
      request.query.all === '1';

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    // Branches List screen: show only published rows (isPublish = 1)
    if (!includeUnpublished) {
      filters.push('b.isPublish = 1');
    }

    const status = typeof request.query.status === 'string' ? request.query.status.trim().toLowerCase() : '';
    if (status === 'active') filters.push('b.isActive = 1');
    else if (status === 'inactive') filters.push('b.isActive = 0');

    if (search) {
      filters.push(
        `(b.branchCode LIKE ? OR b.branchName LIKE ? OR b.branchCity LIKE ? OR b.branchPhoneNumber LIKE ? OR b.branchMailId LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblBranch b WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `${BRANCH_SELECT}
       WHERE ${where}
       ORDER BY b.updatedAt DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapBranchRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No branches found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:branchID',
  asyncHandler(async (request, response) => {
    const branchID = Number(request.params.branchID);
    if (!Number.isInteger(branchID) || branchID < 1) {
      throw AppError.invalid('Invalid branchID.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(`${BRANCH_SELECT} WHERE b.branchID = ? LIMIT 1`, [
      branchID,
    ]);
    if (!rows[0]) {
      throw AppError.notFound('Branch not found.');
    }

    sendSuccess(response, mapBranchRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const branchCode = emptyToNull(body.branchCode) ?? (await allocateUniqueCode('branch'));
    const branchName = emptyToNull(body.branchName);

    if (!branchName) {
      throw AppError.validation('Branch name is required.');
    }

    const branchPincode = emptyToNull(body.branchPincode);
    if (!branchPincode || !/^\d{6}$/.test(branchPincode)) {
      throw AppError.validation('A valid 6-digit pin code is required.');
    }

    const branchPhoneNumber = emptyToNull(body.branchPhoneNumber);
    if (branchPhoneNumber && !/^\d{10}$/.test(branchPhoneNumber)) {
      throw AppError.validation('Phone must be exactly 10 digits.');
    }

    const actorId = request.user?.userId ?? null;

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblBranch (
           branchCode, branchName, branchPhoneNumber, branchMailId,
           branchAddressLine1, branchAddressLine2, branchAddressLine3, branchPincode,
           branchCity, branchState, branchCountry, branchDistrict, branchAccount, bankAccount,
           branchManagerID, isActive, isPublish, createdBy, updatedBy
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          branchCode,
          branchName,
          branchPhoneNumber,
          emptyToNull(body.branchMailId),
          emptyToNull(body.branchAddressLine1),
          emptyToNull(body.branchAddressLine2),
          emptyToNull(body.branchAddressLine3),
          branchPincode,
          emptyToNull(body.branchCity),
          emptyToNull(body.branchState),
          emptyToNull(body.branchCountry) ?? 'India',
          emptyToNull(body.branchDistrict),
          emptyToNull(body.branchAccount),
          emptyToNull(body.bankAccount),
          numOrNull(body.branchManagerID),
          boolToTiny(body.isActive, true),
          1, // isPublish always 1 for Branches List
          actorId,
          actorId,
        ]
      );

      sendSuccess(response, { branchID: Number(result.insertId) }, 'Branch created successfully');
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Branch code already exists.');
      }
      throw error;
    }
  })
);

router.put(
  '/:branchID',
  asyncHandler(async (request, response) => {
    const branchID = Number(request.params.branchID);
    if (!Number.isInteger(branchID) || branchID < 1) {
      throw AppError.invalid('Invalid branchID.');
    }

    const body = request.body ?? {};
    const branchCode = emptyToNull(body.branchCode);
    const branchName = emptyToNull(body.branchName);

    if (!branchCode || !branchName) {
      throw AppError.validation('Branch code and branch name are required.');
    }

    const branchPincode = emptyToNull(body.branchPincode);
    if (!branchPincode || !/^\d{6}$/.test(branchPincode)) {
      throw AppError.validation('A valid 6-digit pin code is required.');
    }

    const branchPhoneNumber = emptyToNull(body.branchPhoneNumber);
    if (branchPhoneNumber && !/^\d{10}$/.test(branchPhoneNumber)) {
      throw AppError.validation('Phone must be exactly 10 digits.');
    }

    const actorId = request.user?.userId ?? null;

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblBranch
         SET branchCode = ?, branchName = ?, branchPhoneNumber = ?, branchMailId = ?,
             branchAddressLine1 = ?, branchAddressLine2 = ?, branchAddressLine3 = ?, branchPincode = ?,
             branchCity = ?, branchState = ?, branchCountry = ?, branchDistrict = ?,
             branchAccount = ?, bankAccount = ?, branchManagerID = ?,
             isActive = ?, isPublish = ?, updatedBy = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE branchID = ?`,
        [
          branchCode,
          branchName,
          branchPhoneNumber,
          emptyToNull(body.branchMailId),
          emptyToNull(body.branchAddressLine1),
          emptyToNull(body.branchAddressLine2),
          emptyToNull(body.branchAddressLine3),
          branchPincode,
          emptyToNull(body.branchCity),
          emptyToNull(body.branchState),
          emptyToNull(body.branchCountry) ?? 'India',
          emptyToNull(body.branchDistrict),
          emptyToNull(body.branchAccount),
          emptyToNull(body.bankAccount),
          numOrNull(body.branchManagerID),
          boolToTiny(body.isActive, true),
          1, // isPublish always 1 for Branches List
          actorId,
          branchID,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Branch not found.');
      }

      sendSuccess(response, { branchID }, 'Branch updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Branch code already exists.');
      }
      throw error;
    }
  })
);

router.delete(
  '/:branchID',
  asyncHandler(async (request, response) => {
    const branchID = Number(request.params.branchID);
    if (!Number.isInteger(branchID) || branchID < 1) {
      throw AppError.invalid('Invalid branchID.');
    }

    const [result] = await pool.query<ResultSetHeader>(`DELETE FROM tblBranch WHERE branchID = ?`, [
      branchID,
    ]);

    if (result.affectedRows === 0) {
      throw AppError.notFound('Branch not found.');
    }

    sendSuccess(response, { branchID }, 'Branch deleted successfully');
  })
);

export default router;
