/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the agent advance payment routes for the agent advance payments.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';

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
 * This function is used to define the numOrZero type.
*/
const numOrZero = (value: unknown) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/*
 * This function is used to define the isStaffAgent type.
*/
const isStaffAgent = (remarks: unknown) => {
  const text = String(remarks ?? '');
  if (!text) return false;
  if (text.includes('"introducedAsAgent":true')) return false;
  return text.includes('"introducedAsStaff":true');
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  paymentId: Number(row.payment_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  paymentSeries: row.payment_series ?? 'ACA',
  paymentNo: Number(row.payment_no ?? 0),
  agentId: row.agent_id != null ? Number(row.agent_id) : null,
  agentName: row.agent_name ?? '',
  paymentDate: row.payment_date ? String(row.payment_date).slice(0, 10) : null,
  accountId: row.account_id != null ? Number(row.account_id) : null,
  accountName: row.account_name ?? null,
  narration: row.narration ?? null,
  tdsDeduction: Number(row.tds_deduction ?? 0),
  receiptAdj: Number(row.receipt_adj ?? 0),
  amount: Number(row.amount ?? 0),
  chequeNumber: row.cheque_number ?? null,
  chequeDate: row.cheque_date ? String(row.cheque_date).slice(0, 10) : null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT p.*, b.branchName AS branch_name
  FROM tblAgentAdvancePayment p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblAgentAdvancePayment WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the resolveAgent type.
*/
async function resolveAgent(agentId: number | null, agentName: string | null) {
  if (!agentId) return { agentId: null, agentName: agentName || null };
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT agent_id, agent_name FROM tblAgent WHERE agent_id = ? LIMIT 1`,
    [agentId]
  );
  const agent = rows[0];
  if (!agent) throw AppError.notFound('Agent not found.');
  return {
    agentId: Number(agent.agent_id),
    agentName: emptyToNull(agentName) || String(agent.agent_name ?? ''),
  };
}

router.use(requireAuthentication);

router.get(
  '/agents-lookup',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const includeStaff =
      request.query.includeStaff === '1' ||
      request.query.includeStaff === 'true';
    const filters: string[] = [`a.agent_status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push(
        `EXISTS (
           SELECT 1 FROM tblAgentBranchAssignment ba
           WHERE ba.agent_id = a.agent_id AND ba.is_current = 1 AND ba.branch_id = ?
         )`
      );
      params.push(branchId);
    }
    if (!includeStaff) {
      filters.push(
        `(a.remarks IS NULL OR a.remarks NOT LIKE '%"introducedAsStaff":true%' OR a.remarks LIKE '%"introducedAsAgent":true%')`
      );
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT a.agent_id, a.agent_code, a.agent_name, a.remarks,
              k.pan_last4
       FROM tblAgent a
       LEFT JOIN tblAgentKyc k ON k.agent_id = a.agent_id
       WHERE ${filters.join(' AND ')}
       ORDER BY a.agent_name ASC
       LIMIT 500`,
      params
    );
    const data = rows.map((row) => ({
      agentId: Number(row.agent_id),
      agentCode: row.agent_code ?? '',
      agentName: row.agent_name ?? '',
      panLast4: row.pan_last4 ?? null,
      isStaff: isStaffAgent(row.remarks),
    }));
    sendSuccess(response, data);
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'ACA';
    if (!branchId) throw AppError.validation('branchId is required.');
    sendSuccess(response, {
      paymentSeries: series,
      paymentNo: await nextPaymentNo(branchId, series),
    });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);

    const filters: string[] = [`p.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('p.branch_id = ?');
      params.push(branchId);
    }
    if (dateFrom) {
      filters.push('p.payment_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('p.payment_date <= ?');
      params.push(dateTo);
    }

    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblAgentAdvancePayment p ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY p.payment_date DESC, p.payment_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(
        response,
        { data, page, pageSize, total },
        'No agent advance payments found'
      );
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE p.payment_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Agent advance payment not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const paymentDate = emptyToNull(body.paymentDate);
    const amount = numOrZero(body.amount);
    const series = emptyToNull(body.paymentSeries) || 'ACA';
    const agentId = intOrNull(body.agentId);

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!paymentDate) throw AppError.validation('Payment date is required.');
    if (!agentId) throw AppError.validation('Agent is required.');
    if (amount <= 0) throw AppError.validation('Amount must be greater than zero.');
    if (!emptyToNull(body.chequeNumber)) {
      throw AppError.validation('Cheque number is required.');
    }
    if (!emptyToNull(body.chequeDate)) {
      throw AppError.validation('Cheque date is required.');
    }

    const agent = await resolveAgent(agentId, emptyToNull(body.agentName));

    let paymentNo = intOrNull(body.paymentNo);
    if (!paymentNo || paymentNo < 1) paymentNo = await nextPaymentNo(branchId, series);

    const accountId = intOrNull(body.accountId);
    let accountName = emptyToNull(body.accountName);
    if (accountId && !accountName) {
      const [acc] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [accountId]
      );
      accountName = acc[0]?.account_name ?? null;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblAgentAdvancePayment (
         branch_id, payment_series, payment_no, agent_id, agent_name, payment_date,
         account_id, account_name, narration, tds_deduction, receipt_adj, amount,
         cheque_number, cheque_date, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        series,
        paymentNo,
        agent.agentId,
        agent.agentName,
        paymentDate,
        accountId,
        accountName,
        emptyToNull(body.narration),
        numOrZero(body.tdsDeduction),
        numOrZero(body.receiptAdj),
        amount,
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('agentAdvance', Number(result.insertId));
    sendSuccess(
      response,
      { paymentId: result.insertId },
      'Agent advance commission details are inserted successfully.'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAgentAdvancePayment WHERE payment_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Agent advance payment not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled payment cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const agentId =
      body.agentId !== undefined ? intOrNull(body.agentId) : Number(existing.agent_id);
    const agent = await resolveAgent(
      agentId,
      body.agentName !== undefined ? emptyToNull(body.agentName) : String(existing.agent_name ?? '')
    );

    const accountId =
      body.accountId !== undefined ? intOrNull(body.accountId) : existing.account_id;
    let accountName =
      body.accountName !== undefined ? emptyToNull(body.accountName) : existing.account_name;
    if (accountId && body.accountId !== undefined && !accountName) {
      const [acc] = await pool.query<RowDataPacket[]>(
        `SELECT account_name FROM tblAccount WHERE account_id = ? LIMIT 1`,
        [accountId]
      );
      accountName = acc[0]?.account_name ?? null;
    }

    await pool.query(
      `UPDATE tblAgentAdvancePayment SET
         agent_id = ?, agent_name = ?,
         payment_date = ?, account_id = ?, account_name = ?, narration = ?,
         tds_deduction = ?, receipt_adj = ?, amount = ?,
         cheque_number = ?, cheque_date = ?
       WHERE payment_id = ?`,
      [
        agent.agentId,
        agent.agentName,
        emptyToNull(body.paymentDate) || String(existing.payment_date).slice(0, 10),
        accountId,
        accountName,
        emptyToNull(body.narration),
        body.tdsDeduction !== undefined
          ? numOrZero(body.tdsDeduction)
          : Number(existing.tds_deduction ?? 0),
        body.receiptAdj !== undefined ? numOrZero(body.receiptAdj) : Number(existing.receipt_adj ?? 0),
        body.amount !== undefined ? numOrZero(body.amount) : Number(existing.amount ?? 0),
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        id,
      ]
    );

    sendSuccess(response, { paymentId: id }, 'Agent advance payment updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAgentAdvancePayment SET status = 'Cancelled' WHERE payment_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Agent advance payment not found.');
    sendSuccess(response, { paymentId: id, status: 'Cancelled' });
  })
);

export default router;