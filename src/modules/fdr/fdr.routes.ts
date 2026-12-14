/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the fdr routes.
 */
import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const FDR_STATUSES = ['Active', 'Matured', 'Closed', 'Renewed'] as const;
const VERIFICATION_STATUSES = ['Pending', 'Verified', 'Rejected'] as const;
const DEPOSIT_TYPES = ['Cumulative', 'Non-Cumulative'] as const;

/*
 * This function is used to define the FdrStatus type.
*/
type FdrStatus = (typeof FDR_STATUSES)[number];

/*
 * This function is used to define the VerificationStatus type.
*/
type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

const uploadsRoot = path.join(process.cwd(), 'uploads', 'fdr');
fs.mkdirSync(uploadsRoot, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadsRoot),
  filename: (_req, file, cb) => {
    const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}-${safe}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const name = file.originalname.toLowerCase();
    const ok =
      file.mimetype === 'application/pdf' ||
      file.mimetype.startsWith('image/') ||
      name.endsWith('.pdf') ||
      name.endsWith('.png') ||
      name.endsWith('.jpg') ||
      name.endsWith('.jpeg') ||
      name.endsWith('.webp');
    if (!ok) {
      cb(new Error('FDR document must be a PDF or image file.'));
      return;
    }
    cb(null, true);
  },
});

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
 * This function is used to define the parseFdrStatus type.
*/
const parseFdrStatus = (value: unknown, fallback: FdrStatus = 'Active'): FdrStatus => {
  const text = String(value ?? '').trim();
  if ((FDR_STATUSES as readonly string[]).includes(text)) return text as FdrStatus;
  return fallback;
};

/*
 * This function is used to define the parseVerificationStatus type.
*/
const parseVerificationStatus = (
  value: unknown,
  fallback: VerificationStatus = 'Pending'
): VerificationStatus => {
  const text = String(value ?? '').trim();
  if ((VERIFICATION_STATUSES as readonly string[]).includes(text)) {
    return text as VerificationStatus;
  }
  return fallback;
};

/*
 * This function is used to define the maskAccountNumber type.
*/
const maskAccountNumber = (value: unknown) => {
  const text = emptyToNull(value);
  if (!text) return null;
  if (text.length <= 4) return `****${text}`;
  return `${'*'.repeat(Math.max(4, text.length - 4))}${text.slice(-4)}`;
};

/*
 * This function is used to define the generateFdrCode type.
*/
const generateFdrCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblFdr WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `FDR-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the mapFdr type.
*/
const mapFdr = (row: RowDataPacket, revealAccount = false) => ({
  fdrId: Number(row.fdr_id),
  fdrCode: row.fdr_code,
  fdrNumber: row.fdr_number,
  fdrDate: row.fdr_date,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  psoId: row.pso_id ? Number(row.pso_id) : null,
  psoNumber: row.pso_number ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  bankId: row.bank_id ? Number(row.bank_id) : null,
  bankName: row.bank_name,
  bankBranch: row.bank_branch,
  depositorName: row.depositor_name,
  depositAmount: Number(row.deposit_amount ?? 0),
  interestRate: Number(row.interest_rate ?? 0),
  depositType: row.deposit_type,
  depositPeriod: Number(row.deposit_period ?? 0),
  depositStartDate: row.deposit_start_date,
  maturityDate: row.maturity_date,
  maturityAmount: Number(row.maturity_amount ?? 0),
  interestPaymentFrequency: row.interest_payment_frequency,
  accountNumber: revealAccount ? row.account_number ?? null : null,
  accountNumberMasked: maskAccountNumber(row.account_number),
  ifscCode: row.ifsc_code,
  nomineeName: row.nominee_name,
  fdrCertificateNumber: row.fdr_certificate_number,
  documentFileName: row.document_file_name,
  documentFilePath: row.document_file_path,
  remarks: row.remarks,
  fdrStatus: row.fdr_status as FdrStatus,
  verificationStatus: row.verification_status as VerificationStatus,
  verifiedBy: row.verified_by ? Number(row.verified_by) : null,
  verifiedByName: row.verified_by_name ?? null,
  verificationDate: row.verification_date,
  renewedFromFdrId: row.renewed_from_fdr_id ? Number(row.renewed_from_fdr_id) : null,
  renewedToFdrId: row.renewed_to_fdr_id ? Number(row.renewed_to_fdr_id) : null,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
  updatedBy: row.updated_by ? Number(row.updated_by) : null,
});

const detailSelect = `
  SELECT
    f.*,
    g.group_code,
    g.group_name,
    p.pso_number,
    b.branchName AS branch_name,
    b.branchCode AS branch_code,
    COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.firstName, u.lastName)), ''), u.FullName, u.UserName) AS verified_by_name
  FROM tblFdr f
  LEFT JOIN tblChitGroup g ON g.group_id = f.group_id
  LEFT JOIN tblPso p ON p.pso_id = f.pso_id
  LEFT JOIN tblBranch b ON b.branchID = f.branch_id
  LEFT JOIN tblUser u ON u.UserId = f.verified_by
`;

/*
 * This function is used to define the assertUniqueFdrNumber type.
*/
const assertUniqueFdrNumber = async (fdrNumber: string, excludeFdrId?: number) => {
  const params: Array<string | number> = [fdrNumber];
  let sql = `SELECT fdr_id FROM tblFdr WHERE fdr_number = ?`;
  if (excludeFdrId) {
    sql += ' AND fdr_id <> ?';
    params.push(excludeFdrId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT 1`, params);
  if (rows[0]) {
    throw AppError.exists('FDR number already exists.');
  }
};

/*
 * This function is used to define the assertGroupBranchPso type.
*/
const assertGroupBranchPso = async (
  groupId: number,
  branchId: number,
  psoId: number | null
) => {
  const [groupRows] = await pool.query<RowDataPacket[]>(
    `SELECT group_id, branch_id FROM tblChitGroup WHERE group_id = ? LIMIT 1`,
    [groupId]
  );
  if (!groupRows[0]) {
    throw AppError.validation('Selected chit group was not found.');
  }
  if (Number(groupRows[0].branch_id) !== branchId) {
    throw AppError.validation('Selected branch does not match the chit group branch.');
  }

  const [branchRows] = await pool.query<RowDataPacket[]>(
    `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  if (!branchRows[0]) {
    throw AppError.validation('Selected branch was not found.');
  }

  if (psoId) {
    const [psoRows] = await pool.query<RowDataPacket[]>(
      `SELECT pso_id, group_id, branch_id, pso_status, is_active
       FROM tblPso
       WHERE pso_id = ?
       LIMIT 1`,
      [psoId]
    );
    if (!psoRows[0]) {
      throw AppError.validation('Selected PSO was not found.');
    }
    if (Number(psoRows[0].group_id) !== groupId) {
      throw AppError.validation('PSO is not linked to the selected chit group.');
    }
    if (Number(psoRows[0].branch_id) !== branchId) {
      throw AppError.validation('PSO branch does not match the selected branch.');
    }
  }
};

/*
 * This function is used to define the validateDeposit type.
*/
const validateDeposit = (payload: {
  depositAmount: number;
  interestRate: number;
  depositStartDate: string;
  maturityDate: string;
  depositType: string;
}) => {
  if (payload.depositAmount <= 0) {
    throw AppError.validation('Deposit amount must be greater than zero.');
  }
  if (payload.interestRate < 0 || payload.interestRate > 100) {
    throw AppError.validation('Interest rate must be between 0 and 100.');
  }
  if (payload.maturityDate <= payload.depositStartDate) {
    throw AppError.validation('Maturity date must be after deposit start date.');
  }
  if (!(DEPOSIT_TYPES as readonly string[]).includes(payload.depositType)) {
    throw AppError.validation('Deposit type must be Cumulative or Non-Cumulative.');
  }
};

/*
 * This function is used to define the writeHistory type.
*/
const writeHistory = async (
  connection: PoolConnection,
  fdrId: number,
  changeType: string,
  fromStatus: string | null,
  toStatus: string | null,
  snapshot: Record<string, unknown> | null,
  userId: number | null,
  remarks?: string | null
) => {
  await connection.query(
    `INSERT INTO tblFdrHistory (
       fdr_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      fdrId,
      changeType,
      fromStatus,
      toStatus,
      snapshot ? JSON.stringify(snapshot) : null,
      remarks ?? null,
      userId,
    ]
  );
};

/*
 * This function is used to define the resolveBankName type.
*/
const resolveBankName = async (bankId: number | null, bankNameInput: string | null) => {
  if (bankId) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT bank_id, bank_name FROM tblBank WHERE bank_id = ? LIMIT 1`,
      [bankId]
    );
    if (!rows[0]) {
      throw AppError.validation('Selected bank was not found.');
    }
    return { bankId, bankName: String(rows[0].bank_name) };
  }
  if (!bankNameInput) {
    throw AppError.validation('Bank name is required.');
  }
  return { bankId: null, bankName: bankNameInput };
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const psoId = intOrNull(request.query.psoId);
    const fdrStatus =
      typeof request.query.fdrStatus === 'string' ? request.query.fdrStatus.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(f.fdr_number LIKE ? OR f.fdr_code LIKE ? OR g.group_name LIKE ? OR p.pso_number LIKE ? OR f.bank_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (branchId) {
      filters.push('f.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('f.group_id = ?');
      params.push(groupId);
    }
    if (psoId) {
      filters.push('f.pso_id = ?');
      params.push(psoId);
    }
    if (fdrStatus) {
      filters.push('f.fdr_status = ?');
      params.push(fdrStatus);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblFdr f
       LEFT JOIN tblChitGroup g ON g.group_id = f.group_id
       LEFT JOIN tblPso p ON p.pso_id = f.pso_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE ${where}
       ORDER BY f.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => mapFdr(row, false)),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No FDR records found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:fdrId',
  asyncHandler(async (request, response) => {
    const fdrId = Number(request.params.fdrId);
    if (!Number.isInteger(fdrId) || fdrId < 1) {
      throw AppError.invalid('Invalid fdrId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE f.fdr_id = ?
       LIMIT 1`,
      [fdrId]
    );
    if (!rows[0]) {
      throw AppError.notFound('FDR record not found.');
    }

    const [history] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by, changed_at
       FROM tblFdrHistory
       WHERE fdr_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [fdrId]
    );

    sendSuccess(response, {
      ...mapFdr(rows[0], true),
      history: history.map((item) => ({
        historyId: Number(item.history_id),
        changeType: item.change_type,
        fromStatus: item.from_status,
        toStatus: item.to_status,
        snapshot: item.snapshot_json
          ? (JSON.parse(String(item.snapshot_json)) as Record<string, unknown>)
          : null,
        remarks: item.remarks,
        changedBy: item.changed_by ? Number(item.changed_by) : null,
        changedAt: item.changed_at,
      })),
    });
  })
);

router.post(
  '/',
  upload.single('fdrDocument'),
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const fdrNumber = emptyToNull(body.fdrNumber);
    const fdrDate = emptyToNull(body.fdrDate);
    const groupId = intOrNull(body.groupId);
    const psoId = intOrNull(body.psoId);
    const branchId = intOrNull(body.branchId);
    const bankId = intOrNull(body.bankId);
    const depositorName = emptyToNull(body.depositorName);
    const depositAmount = numOrNull(body.depositAmount);
    const interestRate = numOrNull(body.interestRate);
    const depositType = emptyToNull(body.depositType) ?? 'Cumulative';
    const depositPeriod = intOrNull(body.depositPeriod);
    const depositStartDate = emptyToNull(body.depositStartDate);
    const maturityDate = emptyToNull(body.maturityDate);
    const maturityAmount = numOrNull(body.maturityAmount);
    const fdrStatus = parseFdrStatus(body.fdrStatus, 'Active');
    const verificationStatus = parseVerificationStatus(body.verificationStatus, 'Pending');

    if (
      !fdrNumber ||
      !fdrDate ||
      !groupId ||
      !branchId ||
      !depositorName ||
      depositAmount === null ||
      interestRate === null ||
      !depositPeriod ||
      !depositStartDate ||
      !maturityDate ||
      maturityAmount === null
    ) {
      throw AppError.validation(
        'FDR number, dates, group, branch, depositor, deposit amount, interest, period, and maturity amount are required.'
      );
    }

    validateDeposit({
      depositAmount,
      interestRate,
      depositStartDate,
      maturityDate,
      depositType,
    });
    await assertUniqueFdrNumber(fdrNumber);
    await assertGroupBranchPso(groupId, branchId, psoId);
    const bank = await resolveBankName(bankId, emptyToNull(body.bankName));

    const file = request.file;
    const documentFileName = file?.originalname ?? emptyToNull(body.documentFileName);
    const documentFilePath = file ? `/uploads/fdr/${file.filename}` : emptyToNull(body.documentFilePath);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const fdrCode = emptyToNull(body.fdrCode) || (await generateFdrCode(connection));
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblFdr (
           fdr_code, fdr_number, fdr_date, group_id, pso_id, branch_id, bank_id, bank_name, bank_branch,
           depositor_name, deposit_amount, interest_rate, deposit_type, deposit_period,
           deposit_start_date, maturity_date, maturity_amount, interest_payment_frequency,
           account_number, ifsc_code, nominee_name, fdr_certificate_number,
           document_file_name, document_file_path, remarks, fdr_status, verification_status,
           verified_by, verification_date, renewed_from_fdr_id, created_by, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          fdrCode,
          fdrNumber,
          fdrDate,
          groupId,
          psoId,
          branchId,
          bank.bankId,
          bank.bankName,
          emptyToNull(body.bankBranch),
          depositorName,
          depositAmount,
          interestRate,
          depositType,
          depositPeriod,
          depositStartDate,
          maturityDate,
          maturityAmount,
          emptyToNull(body.interestPaymentFrequency),
          emptyToNull(body.accountNumber),
          emptyToNull(body.ifscCode),
          emptyToNull(body.nomineeName),
          emptyToNull(body.fdrCertificateNumber),
          documentFileName,
          documentFilePath,
          emptyToNull(body.remarks),
          fdrStatus,
          verificationStatus,
          intOrNull(body.verifiedBy),
          emptyToNull(body.verificationDate),
          intOrNull(body.renewedFromFdrId),
          request.user?.userId ?? null,
          request.user?.userId ?? null,
        ]
      );

      const fdrId = Number(result.insertId);
      await writeHistory(
        connection,
        fdrId,
        'Created',
        null,
        fdrStatus,
        { fdrCode, fdrNumber, depositAmount, maturityAmount, groupId, psoId },
        request.user?.userId ?? null,
        'FDR created'
      );
      await connection.commit();
      sendSuccess(response, { fdrId, fdrCode, fdrNumber }, 'FDR created successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('FDR number or code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:fdrId',
  upload.single('fdrDocument'),
  asyncHandler(async (request, response) => {
    const fdrId = Number(request.params.fdrId);
    if (!Number.isInteger(fdrId) || fdrId < 1) {
      throw AppError.invalid('Invalid fdrId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblFdr WHERE fdr_id = ? LIMIT 1`,
      [fdrId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('FDR record not found.');
    }
    const existing = existingRows[0];
    if (existing.fdr_status === 'Closed' || existing.fdr_status === 'Renewed') {
      throw AppError.validation('Closed or renewed FDR records cannot be edited.');
    }

    const body = request.body ?? {};
    const fdrNumber = emptyToNull(body.fdrNumber) ?? existing.fdr_number;
    const fdrDate = emptyToNull(body.fdrDate) ?? existing.fdr_date;
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    const psoId =
      body.psoId === undefined ? (existing.pso_id ? Number(existing.pso_id) : null) : intOrNull(body.psoId);
    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const bankId =
      body.bankId === undefined
        ? existing.bank_id
          ? Number(existing.bank_id)
          : null
        : intOrNull(body.bankId);
    const depositorName = emptyToNull(body.depositorName) ?? existing.depositor_name;
    const depositAmount = numOrNull(body.depositAmount) ?? Number(existing.deposit_amount);
    const interestRate = numOrNull(body.interestRate) ?? Number(existing.interest_rate);
    const depositType = emptyToNull(body.depositType) ?? existing.deposit_type;
    const depositPeriod = intOrNull(body.depositPeriod) ?? Number(existing.deposit_period);
    const depositStartDate = emptyToNull(body.depositStartDate) ?? existing.deposit_start_date;
    const maturityDate = emptyToNull(body.maturityDate) ?? existing.maturity_date;
    const maturityAmount = numOrNull(body.maturityAmount) ?? Number(existing.maturity_amount);
    const fdrStatus = parseFdrStatus(body.fdrStatus, existing.fdr_status);
    const verificationStatus = parseVerificationStatus(
      body.verificationStatus,
      existing.verification_status
    );

    validateDeposit({
      depositAmount,
      interestRate,
      depositStartDate: String(depositStartDate).slice(0, 10),
      maturityDate: String(maturityDate).slice(0, 10),
      depositType,
    });
    await assertUniqueFdrNumber(fdrNumber, fdrId);
    await assertGroupBranchPso(groupId, branchId, psoId);
    const bank = await resolveBankName(bankId, emptyToNull(body.bankName) ?? existing.bank_name);

    const file = request.file;
    const documentFileName = file?.originalname ?? existing.document_file_name;
    const documentFilePath = file
      ? `/uploads/fdr/${file.filename}`
      : existing.document_file_path;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblFdr
         SET fdr_number = ?, fdr_date = ?, group_id = ?, pso_id = ?, branch_id = ?,
             bank_id = ?, bank_name = ?, bank_branch = ?, depositor_name = ?,
             deposit_amount = ?, interest_rate = ?, deposit_type = ?, deposit_period = ?,
             deposit_start_date = ?, maturity_date = ?, maturity_amount = ?,
             interest_payment_frequency = ?, account_number = ?, ifsc_code = ?,
             nominee_name = ?, fdr_certificate_number = ?, document_file_name = ?,
             document_file_path = ?, remarks = ?, fdr_status = ?, verification_status = ?,
             verified_by = ?, verification_date = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE fdr_id = ?`,
        [
          fdrNumber,
          fdrDate,
          groupId,
          psoId,
          branchId,
          bank.bankId,
          bank.bankName,
          emptyToNull(body.bankBranch),
          depositorName,
          depositAmount,
          interestRate,
          depositType,
          depositPeriod,
          depositStartDate,
          maturityDate,
          maturityAmount,
          emptyToNull(body.interestPaymentFrequency),
          emptyToNull(body.accountNumber) ?? existing.account_number,
          emptyToNull(body.ifscCode),
          emptyToNull(body.nomineeName),
          emptyToNull(body.fdrCertificateNumber),
          documentFileName,
          documentFilePath,
          emptyToNull(body.remarks),
          fdrStatus,
          verificationStatus,
          intOrNull(body.verifiedBy),
          emptyToNull(body.verificationDate),
          request.user?.userId ?? null,
          fdrId,
        ]
      );

      await writeHistory(
        connection,
        fdrId,
        existing.fdr_status !== fdrStatus ? 'StatusChanged' : 'Updated',
        existing.fdr_status,
        fdrStatus,
        { fdrNumber, depositAmount, maturityAmount, groupId, psoId, fdrStatus },
        request.user?.userId ?? null,
        emptyToNull(body.historyRemarks) ?? 'FDR details updated'
      );
      await connection.commit();
      sendSuccess(response, { fdrId }, 'FDR updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('FDR number already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:fdrId/document',
  upload.single('fdrDocument'),
  asyncHandler(async (request, response) => {
    const fdrId = Number(request.params.fdrId);
    if (!Number.isInteger(fdrId) || fdrId < 1) {
      throw AppError.invalid('Invalid fdrId.');
    }
    if (!request.file) {
      throw AppError.validation('FDR document is required.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT fdr_id, fdr_status, document_file_path FROM tblFdr WHERE fdr_id = ? LIMIT 1`,
      [fdrId]
    );
    if (!rows[0]) {
      throw AppError.notFound('FDR record not found.');
    }

    const documentFileName = request.file.originalname;
    const documentFilePath = `/uploads/fdr/${request.file.filename}`;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblFdr
         SET document_file_name = ?, document_file_path = ?,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE fdr_id = ?`,
        [documentFileName, documentFilePath, request.user?.userId ?? null, fdrId]
      );
      await writeHistory(
        connection,
        fdrId,
        'DocumentUploaded',
        rows[0].fdr_status,
        rows[0].fdr_status,
        {
          documentFileName,
          documentFilePath,
          previousDocumentFilePath: rows[0].document_file_path,
        },
        request.user?.userId ?? null,
        'FDR document uploaded'
      );
      await connection.commit();
      sendSuccess(
        response,
        { fdrId, documentFileName, documentFilePath },
        'FDR document uploaded'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

/*
 * This function is used to define the setStatus type.
*/
const setStatus = async (
  fdrId: number,
  nextStatus: FdrStatus,
  userId: number | null,
  remarks: string
) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT * FROM tblFdr WHERE fdr_id = ? LIMIT 1`,
    [fdrId]
  );
  if (!rows[0]) {
    throw AppError.notFound('FDR record not found.');
  }
  const existing = rows[0];
  if (existing.fdr_status === nextStatus) {
    throw AppError.validation(`FDR is already ${nextStatus}.`);
  }
  if (existing.fdr_status === 'Closed' || existing.fdr_status === 'Renewed') {
    throw AppError.validation(`Cannot change status of a ${existing.fdr_status} FDR.`);
  }

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query(
      `UPDATE tblFdr
       SET fdr_status = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
       WHERE fdr_id = ?`,
      [nextStatus, userId, fdrId]
    );
    await writeHistory(
      connection,
      fdrId,
      nextStatus === 'Matured' ? 'MarkedMatured' : nextStatus === 'Closed' ? 'Closed' : 'StatusChanged',
      existing.fdr_status,
      nextStatus,
      mapFdr(existing, false),
      userId,
      remarks
    );
    await connection.commit();
  } catch (error: unknown) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }

  return { fdrId, fdrStatus: nextStatus };
};

router.patch(
  '/:fdrId/mature',
  asyncHandler(async (request, response) => {
    const fdrId = Number(request.params.fdrId);
    if (!Number.isInteger(fdrId) || fdrId < 1) {
      throw AppError.invalid('Invalid fdrId.');
    }
    const result = await setStatus(
      fdrId,
      'Matured',
      request.user?.userId ?? null,
      emptyToNull(request.body?.remarks) ?? 'FDR marked as matured'
    );
    sendSuccess(response, result, 'FDR marked as matured');
  })
);

router.patch(
  '/:fdrId/close',
  asyncHandler(async (request, response) => {
    const fdrId = Number(request.params.fdrId);
    if (!Number.isInteger(fdrId) || fdrId < 1) {
      throw AppError.invalid('Invalid fdrId.');
    }
    const result = await setStatus(
      fdrId,
      'Closed',
      request.user?.userId ?? null,
      emptyToNull(request.body?.remarks) ?? 'FDR closed'
    );
    sendSuccess(response, result, 'FDR closed');
  })
);

router.post(
  '/:fdrId/renew',
  upload.single('fdrDocument'),
  asyncHandler(async (request, response) => {
    const fdrId = Number(request.params.fdrId);
    if (!Number.isInteger(fdrId) || fdrId < 1) {
      throw AppError.invalid('Invalid fdrId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblFdr WHERE fdr_id = ? LIMIT 1`,
      [fdrId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('FDR record not found.');
    }
    const existing = existingRows[0];
    if (existing.fdr_status === 'Closed' || existing.fdr_status === 'Renewed') {
      throw AppError.validation('Closed or already renewed FDR cannot be renewed again.');
    }

    const body = request.body ?? {};
    const fdrNumber = emptyToNull(body.fdrNumber);
    const fdrDate = emptyToNull(body.fdrDate) ?? new Date().toISOString().slice(0, 10);
    const depositAmount = numOrNull(body.depositAmount) ?? Number(existing.deposit_amount);
    const interestRate = numOrNull(body.interestRate) ?? Number(existing.interest_rate);
    const depositType = emptyToNull(body.depositType) ?? existing.deposit_type;
    const depositPeriod = intOrNull(body.depositPeriod) ?? Number(existing.deposit_period);
    const depositStartDate =
      emptyToNull(body.depositStartDate) ?? String(existing.maturity_date).slice(0, 10);
    const maturityDate = emptyToNull(body.maturityDate);
    const maturityAmount = numOrNull(body.maturityAmount) ?? Number(existing.maturity_amount);

    if (!fdrNumber || !maturityDate) {
      throw AppError.validation('New FDR number and maturity date are required for renewal.');
    }

    validateDeposit({
      depositAmount,
      interestRate,
      depositStartDate,
      maturityDate,
      depositType,
    });
    await assertUniqueFdrNumber(fdrNumber);

    const file = request.file;
    const documentFileName = file?.originalname ?? null;
    const documentFilePath = file ? `/uploads/fdr/${file.filename}` : null;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const fdrCode = await generateFdrCode(connection);
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblFdr (
           fdr_code, fdr_number, fdr_date, group_id, pso_id, branch_id, bank_id, bank_name, bank_branch,
           depositor_name, deposit_amount, interest_rate, deposit_type, deposit_period,
           deposit_start_date, maturity_date, maturity_amount, interest_payment_frequency,
           account_number, ifsc_code, nominee_name, fdr_certificate_number,
           document_file_name, document_file_path, remarks, fdr_status, verification_status,
           renewed_from_fdr_id, created_by, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', 'Pending', ?, ?, ?)`,
        [
          fdrCode,
          fdrNumber,
          fdrDate,
          existing.group_id,
          existing.pso_id,
          existing.branch_id,
          existing.bank_id,
          existing.bank_name,
          emptyToNull(body.bankBranch) ?? existing.bank_branch,
          emptyToNull(body.depositorName) ?? existing.depositor_name,
          depositAmount,
          interestRate,
          depositType,
          depositPeriod,
          depositStartDate,
          maturityDate,
          maturityAmount,
          emptyToNull(body.interestPaymentFrequency) ?? existing.interest_payment_frequency,
          emptyToNull(body.accountNumber) ?? existing.account_number,
          emptyToNull(body.ifscCode) ?? existing.ifsc_code,
          emptyToNull(body.nomineeName) ?? existing.nominee_name,
          emptyToNull(body.fdrCertificateNumber) ?? existing.fdr_certificate_number,
          documentFileName,
          documentFilePath,
          emptyToNull(body.remarks) ?? `Renewed from ${existing.fdr_number}`,
          fdrId,
          request.user?.userId ?? null,
          request.user?.userId ?? null,
        ]
      );

      const newFdrId = Number(result.insertId);
      await connection.query(
        `UPDATE tblFdr
         SET fdr_status = 'Renewed', renewed_to_fdr_id = ?,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE fdr_id = ?`,
        [newFdrId, request.user?.userId ?? null, fdrId]
      );

      await writeHistory(
        connection,
        fdrId,
        'Renewed',
        existing.fdr_status,
        'Renewed',
        {
          renewedToFdrId: newFdrId,
          renewedToFdrNumber: fdrNumber,
          renewedToFdrCode: fdrCode,
        },
        request.user?.userId ?? null,
        'FDR renewed — old record preserved'
      );
      await writeHistory(
        connection,
        newFdrId,
        'CreatedFromRenewal',
        null,
        'Active',
        {
          renewedFromFdrId: fdrId,
          renewedFromFdrNumber: existing.fdr_number,
          renewedFromFdrCode: existing.fdr_code,
        },
        request.user?.userId ?? null,
        'FDR created by renewal'
      );

      await connection.commit();
      sendSuccess(
        response,
        {
          fdrId: newFdrId,
          fdrCode,
          fdrNumber,
          renewedFromFdrId: fdrId,
        },
        'FDR renewed successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('FDR number or code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
