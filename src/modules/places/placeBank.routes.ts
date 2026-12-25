/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the place bank routes for the places.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { emptyToNull, parseStatus } from './placeShared';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  bankId: Number(row.bank_id),
  bankName: row.bank_name,
  bankCode: row.bank_code,
  accountNumber: row.account_number ?? null,
  placeName: row.place_name ?? null,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

/*
 * This function is used to define the assertUniqueBankCode type.
*/
const assertUniqueBankCode = async (bankCode: string, excludeId?: number) => {
  const filters = ['bank_code = ?'];
  const params: Array<string | number> = [bankCode];
  if (excludeId) {
    filters.push('bank_id <> ?');
    params.push(excludeId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT bank_id FROM tblPlaceBank WHERE ${filters.join(' AND ')} LIMIT 1`,
    params
  );
  if (rows[0]) {
    throw AppError.exists('A bank with this bank code already exists.');
  }
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const bankName =
      typeof request.query.bankName === 'string' ? request.query.bankName.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['isPublish = 1'];
    const params: Array<string | number> = [];

    const nameFilter = bankName || search;
    if (nameFilter) {
      filters.push(`(bank_name LIKE ? OR bank_code LIKE ? OR account_number LIKE ? OR place_name LIKE ?)`);
      const like = `%${nameFilter}%`;
      params.push(like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblPlaceBank WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPlaceBank WHERE ${where}
       ORDER BY bank_name ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = { data: rows.map(mapRow), page, pageSize, total: Number(countRows[0]?.total ?? 0) };
    if (data.total === 0) {
      sendNoData(response, data, 'No place banks found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bank id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPlaceBank WHERE bank_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Place bank not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const bankName = emptyToNull(body.bankName);
    const bankCode = emptyToNull(body.bankCode) ?? (await allocateUniqueCode('placeBank'));
    if (!bankName) {
      throw AppError.validation('Bank name is required.');
    }

    await assertUniqueBankCode(bankCode);

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `INSERT INTO tblPlaceBank
           (bank_name, bank_code, account_number, place_name, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          bankName,
          bankCode,
          emptyToNull(body.accountNumber),
          emptyToNull(body.placeName),
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
        ]
      );
      sendSuccess(
        response,
        { bankId: Number(result.insertId), bankCode },
        'Place bank created successfully'
      );
    } catch (error: unknown) {
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('A bank with this bank code already exists.');
      }
      throw error;
    }
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bank id.');

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPlaceBank WHERE bank_id = ? LIMIT 1`,
      [id]
    );
    if (!existingRows[0]) throw AppError.notFound('Place bank not found.');
    const existing = existingRows[0];

    const body = request.body ?? {};
    const bankName = emptyToNull(body.bankName) ?? String(existing.bank_name);
    const bankCode = emptyToNull(body.bankCode) ?? String(existing.bank_code);
    if (!bankName || !bankCode) {
      throw AppError.validation('Bank name and bank code are required.');
    }

    await assertUniqueBankCode(bankCode, id);

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblPlaceBank
         SET bank_name = ?, bank_code = ?, account_number = ?, place_name = ?, status = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE bank_id = ?`,
        [
          bankName,
          bankCode,
          body.accountNumber !== undefined ? emptyToNull(body.accountNumber) : existing.account_number,
          body.placeName !== undefined ? emptyToNull(body.placeName) : existing.place_name,
          parseStatus(body.status, existing.status),
          id,
        ]
      );
      if (result.affectedRows === 0) throw AppError.notFound('Place bank not found.');
      sendSuccess(response, { bankId: id }, 'Place bank updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('A bank with this bank code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:id/status',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bank id.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT bank_id, status FROM tblPlaceBank WHERE bank_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Place bank not found.');

    const requested = emptyToNull(request.body?.status);
    const nextStatus =
      requested === 'Active' || requested === 'Inactive'
        ? requested
        : rows[0].status === 'Active'
          ? 'Inactive'
          : 'Active';

    await pool.query(
      `UPDATE tblPlaceBank SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE bank_id = ? AND isPublish = 1`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, id]
    );
    sendSuccess(response, { bankId: id, status: nextStatus }, 'Place bank status updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid bank id.');

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblPlaceBank SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?, updated_at = CURRENT_TIMESTAMP WHERE bank_id = ?`,
      [request.user?.userId ?? null, id]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Place bank not found.');
    sendSuccess(response, { bankId: id, status: 'Inactive' }, 'Place bank deactivated');
  })
);

export default router;
