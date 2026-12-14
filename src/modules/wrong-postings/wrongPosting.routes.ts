/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the wrong posting routes for the wrong postings.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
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
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  wrongPostingId: Number(row.wrong_posting_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  postedDate: row.posted_date ? String(row.posted_date).slice(0, 10) : null,
  creditAmount: Number(row.credit_amount ?? 0),
  debitAmount: Number(row.debit_amount ?? 0),
  voucherRef: row.voucher_ref ?? null,
  remarks: row.remarks ?? null,
  status: row.status as 'Open' | 'Corrected' | 'Cancelled',
});

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    if (!branchId) throw AppError.validation('branchId is required.');

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT w.*, b.branchName AS branch_name
       FROM tblWrongPosting w
       LEFT JOIN tblBranch b ON b.branchID = w.branch_id
       WHERE w.branch_id = ? AND w.status = 'Open'
       ORDER BY w.posted_date DESC, w.wrong_posting_id DESC`,
      [branchId]
    );

    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data }, 'No wrong postings found');
      return;
    }
    sendSuccess(response, { data });
  })
);

router.post(
  '/correct',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const ids = Array.isArray(body.ids)
      ? body.ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0)
      : [];
    if (!ids.length) throw AppError.validation('Select at least one wrong posting.');

    const placeholders = ids.map(() => '?').join(',');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblWrongPosting SET status = 'Corrected'
       WHERE wrong_posting_id IN (${placeholders}) AND status = 'Open'`,
      ids
    );

    sendSuccess(
      response,
      { corrected: result.affectedRows },
      'Wrong postings corrected successfully.'
    );
  })
);

export default router;
