/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the agent commission payment routes for the agent commission payments.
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
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  paymentId: Number(row.payment_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  paymentSeries: row.payment_series ?? 'ACP',
  paymentNo: Number(row.payment_no ?? 0),
  billId: row.bill_id != null ? Number(row.bill_id) : null,
  billSeries: row.bill_series ?? null,
  billNo: row.bill_no != null ? Number(row.bill_no) : null,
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
  billDate: row.bill_date ? String(row.bill_date).slice(0, 10) : null,
  billGrossAmount: Number(row.bill_gross_amount ?? 0),
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT p.*, b.branchName AS branch_name
  FROM tblAgentCommissionPayment p
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
`;

/*
 * This function is used to define the nextPaymentNo type.
*/
async function nextPaymentNo(branchId: number, series: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT COALESCE(MAX(payment_no), 0) + 1 AS next_no
     FROM tblAgentCommissionPayment WHERE branch_id = ? AND payment_series = ?`,
    [branchId, series]
  );
  return Number(rows[0]?.next_no ?? 1);
}

/*
 * This function is used to define the loadBillPreview type.
*/
async function loadBillPreview(branchId: number, billSeries: string, billNo: number) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT bill_id, branch_id, agent_id, agent_name, billing_date, voucher_series, voucher_no,
            total_bill_amount, tds_amount, final_bill_amount, status
     FROM tblAgentCommissionBill
     WHERE branch_id = ? AND voucher_series = ? AND voucher_no = ?
     LIMIT 1`,
    [branchId, billSeries, billNo]
  );
  const bill = rows[0];
  if (!bill) return null;
  if (bill.status === 'Cancelled') {
    throw AppError.validation('Selected commission bill is cancelled.');
  }
  return {
    billId: Number(bill.bill_id),
    branchId: Number(bill.branch_id),
    agentId: bill.agent_id != null ? Number(bill.agent_id) : null,
    agentName: bill.agent_name ?? '',
    billSeries: bill.voucher_series ?? billSeries,
    billNo: Number(bill.voucher_no ?? billNo),
    billDate: bill.billing_date ? String(bill.billing_date).slice(0, 10) : null,
    billGrossAmount: Number(bill.total_bill_amount ?? 0),
    tdsAmount: Number(bill.tds_amount ?? 0),
    finalBillAmount: Number(bill.final_bill_amount ?? 0),
    status: bill.status,
  };
}

router.use(requireAuthentication);

router.get(
  '/preview-bill',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const billSeries = emptyToNull(request.query.billSeries) || 'AGCOM';
    const billNo = intOrNull(request.query.billNo);
    if (!branchId || !billNo) {
      throw AppError.validation('branchId and billNo are required.');
    }
    const preview = await loadBillPreview(branchId, billSeries, billNo);
    if (!preview) throw AppError.notFound('Agent commission bill not found.');
    sendSuccess(response, preview);
  })
);

router.get(
  '/next-number',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
    const series = emptyToNull(request.query.series) || 'ACP';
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
    const agentId = intOrNull(request.query.agentId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const statusFilter = emptyToNull(request.query.status);

    const filters: string[] = [`p.status <> 'Cancelled'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('p.branch_id = ?');
      params.push(branchId);
    }
    if (agentId) {
      filters.push('p.agent_id = ?');
      params.push(agentId);
    }
    if (statusFilter && statusFilter.toLowerCase() === 'active') {
      filters.push(`p.status = 'Active'`);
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
      `SELECT COUNT(*) AS total FROM tblAgentCommissionPayment p ${where}`,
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
        'No agent commission payments found'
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
    if (!rows[0]) throw AppError.notFound('Agent commission payment not found.');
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
    const series = emptyToNull(body.paymentSeries) || 'ACP';

    if (!branchId) throw AppError.validation('Branch is required.');
    if (!paymentDate) throw AppError.validation('Payment date is required.');
    if (amount <= 0) throw AppError.validation('Amount must be greater than zero.');

    const billSeries = emptyToNull(body.billSeries) || 'AGCOM';
    const billNo = intOrNull(body.billNo);
    let billPreview = null;
    if (billNo) {
      billPreview = await loadBillPreview(branchId, billSeries, billNo);
      if (!billPreview) throw AppError.notFound('Agent commission bill not found.');
    }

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
      `INSERT INTO tblAgentCommissionPayment (
         branch_id, payment_series, payment_no, bill_id, bill_series, bill_no,
         agent_id, agent_name, payment_date, account_id, account_name, narration,
         tds_deduction, receipt_adj, amount, cheque_number, cheque_date,
         bill_date, bill_gross_amount, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        series,
        paymentNo,
        billPreview?.billId ?? intOrNull(body.billId),
        billPreview?.billSeries ?? billSeries,
        billPreview?.billNo ?? billNo,
        billPreview?.agentId ?? intOrNull(body.agentId),
        emptyToNull(body.agentName) || billPreview?.agentName || null,
        paymentDate,
        accountId,
        accountName,
        emptyToNull(body.narration),
        numOrZero(body.tdsDeduction),
        numOrZero(body.receiptAdj),
        amount,
        emptyToNull(body.chequeNumber),
        emptyToNull(body.chequeDate),
        emptyToNull(body.billDate) || billPreview?.billDate || null,
        numOrZero(body.billGrossAmount ?? billPreview?.billGrossAmount),
        intOrNull(body.createdBy),
      ]
    );

    await stampUniqueCode('commissionPayment', Number(result.insertId));
    sendSuccess(
      response,
      { paymentId: result.insertId },
      'Agent Commission payments inserted successfully'
    );
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblAgentCommissionPayment WHERE payment_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Agent commission payment not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled payment cannot be edited.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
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
      `UPDATE tblAgentCommissionPayment SET
         payment_date = ?, account_id = ?, account_name = ?, narration = ?,
         tds_deduction = ?, receipt_adj = ?, amount = ?,
         cheque_number = ?, cheque_date = ?,
         bill_series = COALESCE(?, bill_series),
         bill_no = COALESCE(?, bill_no),
         agent_name = COALESCE(?, agent_name),
         bill_date = COALESCE(?, bill_date),
         bill_gross_amount = COALESCE(?, bill_gross_amount)
       WHERE payment_id = ?`,
      [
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
        emptyToNull(body.billSeries),
        intOrNull(body.billNo),
        emptyToNull(body.agentName),
        emptyToNull(body.billDate),
        body.billGrossAmount !== undefined ? numOrZero(body.billGrossAmount) : null,
        id,
      ]
    );

    sendSuccess(response, { paymentId: id }, 'Agent commission payment updated');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid payment id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAgentCommissionPayment SET status = 'Cancelled' WHERE payment_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Agent commission payment not found.');
    sendSuccess(response, { paymentId: id, status: 'Cancelled' });
  })
);

export default router;