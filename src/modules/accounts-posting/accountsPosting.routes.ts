/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the accounts posting routes.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const TRANSACTION_TYPES = [
  'Subscriber Collection',
  'Advance Collection',
  'Penalty Collection',
  'Auction Payment',
  'Dividend Payment',
  'Agent Commission',
  'Legal Expenses',
  'General Receipt',
  'General Payment',
] as const;

/*
 * This function is used to define the PostingStatus type.
*/
type PostingStatus = 'Active' | 'Inactive';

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
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback: PostingStatus = 'Active'): PostingStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive') return 'Inactive';
  if (normalized === 'active') return 'Active';
  return fallback;
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  postingId: Number(row.posting_id),
  postingName: row.posting_name,
  transactionType: row.transaction_type,
  debitAccountId: Number(row.debit_account_id),
  debitAccountName: row.debit_account_name ?? null,
  debitAccountCode: row.debit_account_code ?? null,
  creditAccountId: Number(row.credit_account_id),
  creditAccountName: row.credit_account_name ?? null,
  creditAccountCode: row.credit_account_code ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  chitGroupId: row.chit_group_id ? Number(row.chit_group_id) : null,
  chitGroupName: row.chit_group_name ?? null,
  effectiveFrom: row.effective_from ? String(row.effective_from).slice(0, 10) : null,
  status: row.status as PostingStatus,
  remarks: row.remarks ?? null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const detailSelect = `
  SELECT p.*,
         da.account_name AS debit_account_name, da.account_code AS debit_account_code,
         ca.account_name AS credit_account_name, ca.account_code AS credit_account_code,
         b.branchName AS branch_name, b.branchCode AS branch_code,
         g.group_name AS chit_group_name
  FROM tblAccountsPosting p
  LEFT JOIN tblAccount da ON da.account_id = p.debit_account_id
  LEFT JOIN tblAccount ca ON ca.account_id = p.credit_account_id
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = p.chit_group_id
`;

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [accounts] = await pool.query<RowDataPacket[]>(
      `SELECT account_id, account_code, account_name, status
       FROM tblAccount WHERE status = 'Active' ORDER BY account_name ASC`
    );
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchCode, branchName, isActive
       FROM tblBranch WHERE isActive = 1 ORDER BY branchName ASC`
    );
    const [groups] = await pool.query<RowDataPacket[]>(
      `SELECT group_id, group_code, group_name, branch_id, group_status
       FROM tblChitGroup
       WHERE group_status IN ('Active', 'Running', 'Commenced')
       ORDER BY group_name ASC`
    );

    sendSuccess(response, {
      transactionTypes: TRANSACTION_TYPES,
      accounts: accounts.map((row) => ({
        accountId: Number(row.account_id),
        accountCode: row.account_code,
        accountName: row.account_name,
      })),
      branches: branches.map((row) => ({
        branchId: Number(row.branchID),
        branchCode: row.branchCode,
        branchName: row.branchName,
      })),
      chitGroups: groups.map((row) => ({
        chitGroupId: Number(row.group_id),
        groupCode: row.group_code,
        groupName: row.group_name,
        branchId: row.branch_id ? Number(row.branch_id) : null,
      })),
    });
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
        `(p.posting_name LIKE ? OR p.transaction_type LIKE ? OR da.account_name LIKE ? OR ca.account_name LIKE ? OR b.branchName LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblAccountsPosting p
       LEFT JOIN tblAccount da ON da.account_id = p.debit_account_id
       LEFT JOIN tblAccount ca ON ca.account_id = p.credit_account_id
       LEFT JOIN tblBranch b ON b.branchID = p.branch_id
       WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect} WHERE ${where} ORDER BY p.updated_at DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No account postings found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:postingId',
  asyncHandler(async (request, response) => {
    const postingId = Number(request.params.postingId);
    if (!Number.isInteger(postingId) || postingId < 1) throw AppError.invalid('Invalid postingId.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect} WHERE p.posting_id = ? LIMIT 1`,
      [postingId]
    );
    if (!rows[0]) throw AppError.notFound('Account posting not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const postingName = emptyToNull(body.postingName);
    const transactionType = emptyToNull(body.transactionType);
    const debitAccountId = intOrNull(body.debitAccountId);
    const creditAccountId = intOrNull(body.creditAccountId);
    const branchId = intOrNull(body.branchId);
    const chitGroupId = intOrNull(body.chitGroupId);
    const effectiveFrom = emptyToNull(body.effectiveFrom);
    const status = parseStatus(body.status);
    const remarks = emptyToNull(body.remarks);

    if (!postingName || !transactionType || !debitAccountId || !creditAccountId || !branchId) {
      throw AppError.validation(
        'Posting name, transaction type, debit account, credit account and branch are required.'
      );
    }
    if (!TRANSACTION_TYPES.includes(transactionType as (typeof TRANSACTION_TYPES)[number])) {
      throw AppError.validation('Invalid transaction type.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblAccountsPosting (
         posting_name, transaction_type, debit_account_id, credit_account_id, branch_id,
         chit_group_id, effective_from, status, remarks, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        postingName,
        transactionType,
        debitAccountId,
        creditAccountId,
        branchId,
        chitGroupId,
        effectiveFrom,
        status,
        remarks,
        request.user?.userId ?? null,
      ]
    );

    sendSuccess(response, { postingId: Number(result.insertId) }, 'Account posting created.');
  })
);

router.put(
  '/:postingId',
  asyncHandler(async (request, response) => {
    const postingId = Number(request.params.postingId);
    if (!Number.isInteger(postingId) || postingId < 1) throw AppError.invalid('Invalid postingId.');

    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT posting_id FROM tblAccountsPosting WHERE posting_id = ? LIMIT 1`,
      [postingId]
    );
    if (!existing[0]) throw AppError.notFound('Account posting not found.');

    const body = request.body ?? {};
    const postingName = emptyToNull(body.postingName);
    const transactionType = emptyToNull(body.transactionType);
    const debitAccountId = intOrNull(body.debitAccountId);
    const creditAccountId = intOrNull(body.creditAccountId);
    const branchId = intOrNull(body.branchId);
    const chitGroupId = intOrNull(body.chitGroupId);
    const effectiveFrom = emptyToNull(body.effectiveFrom);
    const status = parseStatus(body.status);
    const remarks = emptyToNull(body.remarks);

    if (!postingName || !transactionType || !debitAccountId || !creditAccountId || !branchId) {
      throw AppError.validation(
        'Posting name, transaction type, debit account, credit account and branch are required.'
      );
    }

    await pool.query(
      `UPDATE tblAccountsPosting
       SET posting_name = ?, transaction_type = ?, debit_account_id = ?, credit_account_id = ?,
           branch_id = ?, chit_group_id = ?, effective_from = ?, status = ?, remarks = ?
       WHERE posting_id = ?`,
      [
        postingName,
        transactionType,
        debitAccountId,
        creditAccountId,
        branchId,
        chitGroupId,
        effectiveFrom,
        status,
        remarks,
        postingId,
      ]
    );

    sendSuccess(response, { postingId }, 'Account posting updated.');
  })
);

router.post(
  '/monthly',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const branchId = intOrNull(body.branchId);
    const month = intOrNull(body.month);
    const year = intOrNull(body.year);
    const postingTypeRaw = String(body.postingType ?? '').trim();
    const postingType =
      postingTypeRaw === 'PettyCash' || postingTypeRaw === 'Auction'
        ? postingTypeRaw
        : null;

    if (!branchId || !month || month < 1 || month > 12 || !year || !postingType) {
      throw AppError.validation('Branch, month, year, and posting type are required.');
    }

    const authUser = (request as { user?: { userId?: number } }).user;
    const createdBy = authUser?.userId ? Number(authUser.userId) : null;

    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT posted_at FROM tblMonthlyAccountsPosting
       WHERE branch_id = ? AND month = ? AND year = ? AND posting_type = ? AND status = 'Posted'
       LIMIT 1`,
      [branchId, month, year, postingType]
    );
    if (existing[0]) {
      const label = postingType === 'PettyCash' ? 'Petty cash' : 'Auction';
      const postedAt = existing[0].posted_at ? new Date(existing[0].posted_at) : null;
      throw AppError.exists(
        `${label} accounts for ${String(month).padStart(2, '0')}/${year} are already posted for this branch` +
          (postedAt ? ` (on ${postedAt.toLocaleDateString('en-IN')}).` : '.')
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblMonthlyAccountsPosting
         (branch_id, month, year, posting_type, status, posted_at, created_by)
       VALUES (?, ?, ?, ?, 'Posted', CURRENT_TIMESTAMP, ?)`,
      [branchId, month, year, postingType, createdBy]
    );

    sendSuccess(
      response,
      {
        postingId: Number(result.insertId),
        branchId,
        month,
        year,
        postingType,
        status: 'Posted',
      },
      'Monthly accounts posting completed successfully.'
    );
  })
);

router.patch(
  '/:postingId/deactivate',
  asyncHandler(async (request, response) => {
    const postingId = Number(request.params.postingId);
    if (!Number.isInteger(postingId) || postingId < 1) throw AppError.invalid('Invalid postingId.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAccountsPosting SET status = 'Inactive' WHERE posting_id = ? AND status = 'Active'`,
      [postingId]
    );
    if (result.affectedRows === 0) throw AppError.notFound('Active account posting not found.');
    sendSuccess(response, { postingId, status: 'Inactive' }, 'Account posting deactivated.');
  })
);

export default router;
