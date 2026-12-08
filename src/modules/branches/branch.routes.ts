import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

const numOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

const boolToTiny = (value: unknown, fallback = true) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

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
      city: office.District || office.Block || office.Name || '',
      state: office.State || '',
      country: office.Country || 'India',
      area: office.Name || '',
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

    const filters = ['1=1'];
    const params: Array<string | number> = [];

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
      `SELECT
         b.*,
         u.FullName AS managerName,
         u.firstName AS managerFirstName,
         u.lastName AS managerLastName,
         u.employeeCode AS managerCode
       FROM tblBranch b
       LEFT JOIN tblUser u ON u.UserId = b.branchManagerID
       WHERE ${where}
       ORDER BY b.updatedAt DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => ({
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
          row.managerName ||
          `${row.managerFirstName ?? ''} ${row.managerLastName ?? ''}`.trim() ||
          null,
        managerCode: row.managerCode,
        isActive: Boolean(row.isActive),
        isPublish: Boolean(row.isPublish),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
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

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const branchCode = emptyToNull(body.branchCode);
    const branchName = emptyToNull(body.branchName);

    if (!branchCode || !branchName) {
      throw AppError.validation('Branch code and branch name are required.');
    }

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblBranch (
           branchCode, branchName, branchPhoneNumber, branchMailId,
           branchAddressLine1, branchAddressLine2, branchAddressLine3, branchPincode,
           branchCity, branchState, branchCountry, branchDistrict, branchAccount, bankAccount,
           branchManagerID, isActive, isPublish
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          branchCode,
          branchName,
          emptyToNull(body.branchPhoneNumber),
          emptyToNull(body.branchMailId),
          emptyToNull(body.branchAddressLine1),
          emptyToNull(body.branchAddressLine2),
          emptyToNull(body.branchAddressLine3),
          emptyToNull(body.branchPincode),
          emptyToNull(body.branchCity),
          emptyToNull(body.branchState),
          emptyToNull(body.branchCountry) ?? 'India',
          emptyToNull(body.branchDistrict),
          emptyToNull(body.branchAccount),
          emptyToNull(body.bankAccount),
          numOrNull(body.branchManagerID),
          boolToTiny(body.isActive, true),
          boolToTiny(body.isPublish, false),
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

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblBranch
         SET branchCode = ?, branchName = ?, branchPhoneNumber = ?, branchMailId = ?,
             branchAddressLine1 = ?, branchAddressLine2 = ?, branchAddressLine3 = ?, branchPincode = ?,
             branchCity = ?, branchState = ?, branchCountry = ?, branchDistrict = ?,
             branchAccount = ?, bankAccount = ?, branchManagerID = ?,
             isActive = ?, isPublish = ?, updatedAt = CURRENT_TIMESTAMP
         WHERE branchID = ?`,
        [
          branchCode,
          branchName,
          emptyToNull(body.branchPhoneNumber),
          emptyToNull(body.branchMailId),
          emptyToNull(body.branchAddressLine1),
          emptyToNull(body.branchAddressLine2),
          emptyToNull(body.branchAddressLine3),
          emptyToNull(body.branchPincode),
          emptyToNull(body.branchCity),
          emptyToNull(body.branchState),
          emptyToNull(body.branchCountry) ?? 'India',
          emptyToNull(body.branchDistrict),
          emptyToNull(body.branchAccount),
          emptyToNull(body.bankAccount),
          numOrNull(body.branchManagerID),
          boolToTiny(body.isActive, true),
          boolToTiny(body.isPublish, false),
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
