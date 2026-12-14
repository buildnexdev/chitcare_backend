/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the branch routes.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../auth';
import { pool } from '../db';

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

router.use(requireAuthentication);

router.get('/pincode/:pincode', async (request, response) => {
  try {
    const pincode = String(request.params.pincode ?? '').trim();
    if (!/^\d{6}$/.test(pincode)) {
      response.status(400).json({ error: 'Enter a valid 6-digit pincode.' });
      return;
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
      response.status(404).json({ error: 'Pincode not found.' });
      return;
    }

    const office = first.PostOffice[0];
    response.json({
      pincode,
      city: office.District || office.Block || office.Name || '',
      state: office.State || '',
      country: office.Country || 'India',
      area: office.Name || '',
    });
  } catch (error) {
    console.error('Pincode lookup error:', error);
    response.status(500).json({ error: 'Unable to lookup pincode.' });
  }
});

router.get('/managers', async (_request, response) => {
  try {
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

    response.json({
      data: rows.map((row) => ({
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
      })),
    });
  } catch (error) {
    console.error('Branch managers list error:', error);
    response.status(500).json({ error: 'Unable to load staff list.' });
  }
});

router.get('/', async (request, response) => {
  try {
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

    response.json({
      data: rows.map((row) => ({
        branchID: Number(row.branchID),
        branchCode: row.branchCode,
        branchName: row.branchName,
        branchPhoneNumber: row.branchPhoneNumber,
        branchMailId: row.branchMailId,
        branchAddressLine1: row.branchAddressLine1,
        branchAddressLine2: row.branchAddressLine2,
        branchPincode: row.branchPincode,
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
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    });
  } catch (error) {
    console.error('Branch list error:', error);
    response.status(500).json({ error: 'Unable to load branches.' });
  }
});

router.post('/', async (request, response) => {
  try {
    const body = request.body ?? {};
    const branchCode = emptyToNull(body.branchCode);
    const branchName = emptyToNull(body.branchName);

    if (!branchCode || !branchName) {
      response.status(400).json({ error: 'Branch code and branch name are required.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblBranch (
         branchCode, branchName, branchPhoneNumber, branchMailId,
         branchAddressLine1, branchAddressLine2, branchPincode,
         branchCity, branchState, branchCountry, branchManagerID, isActive
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        branchCode,
        branchName,
        emptyToNull(body.branchPhoneNumber),
        emptyToNull(body.branchMailId),
        emptyToNull(body.branchAddressLine1),
        emptyToNull(body.branchAddressLine2),
        emptyToNull(body.branchPincode),
        emptyToNull(body.branchCity),
        emptyToNull(body.branchState),
        emptyToNull(body.branchCountry) ?? 'India',
        numOrNull(body.branchManagerID),
      ]
    );

    response.status(201).json({ success: true, branchID: Number(result.insertId) });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'Branch code already exists.' });
      return;
    }
    console.error('Branch create error:', error);
    response.status(500).json({ error: 'Unable to create branch.' });
  }
});

router.put('/:branchID', async (request, response) => {
  try {
    const branchID = Number(request.params.branchID);
    if (!Number.isInteger(branchID) || branchID < 1) {
      response.status(400).json({ error: 'Invalid branchID.' });
      return;
    }

    const body = request.body ?? {};
    const branchCode = emptyToNull(body.branchCode);
    const branchName = emptyToNull(body.branchName);

    if (!branchCode || !branchName) {
      response.status(400).json({ error: 'Branch code and branch name are required.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblBranch
       SET branchCode = ?, branchName = ?, branchPhoneNumber = ?, branchMailId = ?,
           branchAddressLine1 = ?, branchAddressLine2 = ?, branchPincode = ?,
           branchCity = ?, branchState = ?, branchCountry = ?, branchManagerID = ?,
           isActive = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE branchID = ?`,
      [
        branchCode,
        branchName,
        emptyToNull(body.branchPhoneNumber),
        emptyToNull(body.branchMailId),
        emptyToNull(body.branchAddressLine1),
        emptyToNull(body.branchAddressLine2),
        emptyToNull(body.branchPincode),
        emptyToNull(body.branchCity),
        emptyToNull(body.branchState),
        emptyToNull(body.branchCountry) ?? 'India',
        numOrNull(body.branchManagerID),
        body.isActive === false || body.isActive === 0 ? 0 : 1,
        branchID,
      ]
    );

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'Branch not found.' });
      return;
    }

    response.json({ success: true, branchID });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'Branch code already exists.' });
      return;
    }
    console.error('Branch update error:', error);
    response.status(500).json({ error: 'Unable to update branch.' });
  }
});

router.delete('/:branchID', async (request, response) => {
  try {
    const branchID = Number(request.params.branchID);
    if (!Number.isInteger(branchID) || branchID < 1) {
      response.status(400).json({ error: 'Invalid branchID.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `DELETE FROM tblBranch WHERE branchID = ?`,
      [branchID]
    );

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'Branch not found.' });
      return;
    }

    response.json({ success: true });
  } catch (error) {
    console.error('Branch delete error:', error);
    response.status(500).json({ error: 'Unable to delete branch.' });
  }
});

export default router;
