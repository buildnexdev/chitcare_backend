/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the pso routes.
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
import { allocateUniqueCode, peekNextUniqueCode } from '../../shared/uniqueCode';

const router = Router();

const STATUSES = ['Pending', 'Approved', 'Rejected', 'Expired'] as const;

/*
 * This function is used to define the PsoStatus type.
*/
type PsoStatus = (typeof STATUSES)[number];

const uploadsRoot = path.join(process.cwd(), 'uploads', 'pso');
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
    const ok =
      file.mimetype === 'application/pdf' ||
      file.originalname.toLowerCase().endsWith('.pdf');
    if (!ok) {
      cb(AppError.validation('PSO document must be a PDF file.'));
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
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = true) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback: PsoStatus = 'Pending'): PsoStatus => {
  const text = String(value ?? '').trim();
  if ((STATUSES as readonly string[]).includes(text)) return text as PsoStatus;
  return fallback;
};

/*
 * This function is used to define the mapPso type.
*/
const mapPso = (row: RowDataPacket) => ({
  psoId: Number(row.pso_id),
  psoNumber: row.pso_number,
  psoDate: row.pso_date,
  psoValidityDate: row.pso_validity_date,
  registrarOffice: row.registrar_office,
  applicationReferenceNumber: row.application_reference_number,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  chitValue: Number(row.chit_value ?? 0),
  numberOfTickets: Number(row.number_of_tickets ?? 0),
  chitDuration: Number(row.chit_duration ?? 0),
  numberOfInstallments: Number(row.number_of_installments ?? 0),
  securityDepositType: row.security_deposit_type,
  securityDepositAmount:
    row.security_deposit_amount === null || row.security_deposit_amount === undefined
      ? null
      : Number(row.security_deposit_amount),
  securityDepositReferenceNumber: row.security_deposit_reference_number,
  remarks: row.remarks,
  documentFileName: row.document_file_name,
  documentFilePath: row.document_file_path,
  psoStatus: row.pso_status as PsoStatus,
  isActive: Boolean(row.is_active),
  isValidSanction: Boolean(row.is_active) && row.pso_status === 'Approved',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
  updatedBy: row.updated_by ? Number(row.updated_by) : null,
});

/*
 * This function is used to define the assertGroupAndBranch type.
*/
const assertGroupAndBranch = async (groupId: number, branchId: number) => {
  const [groupRows] = await pool.query<RowDataPacket[]>(
    `SELECT group_id, branch_id, group_status
     FROM tblChitGroup
     WHERE group_id = ?
     LIMIT 1`,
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
};

/*
 * This function is used to define the assertUniquePsoNumber type.
*/
const assertUniquePsoNumber = async (psoNumber: string, excludePsoId?: number) => {
  const params: Array<string | number> = [psoNumber];
  let sql = `SELECT pso_id FROM tblPso WHERE pso_number = ?`;
  if (excludePsoId) {
    sql += ' AND pso_id <> ?';
    params.push(excludePsoId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT 1`, params);
  if (rows[0]) {
    throw AppError.exists('PSO number already exists.');
  }
};

/*
 * This function is used to define the validateDates type.
*/
const validateDates = (psoDate: string, validityDate: string) => {
  if (validityDate < psoDate) {
    throw AppError.validation('PSO validity date cannot be before PSO date.');
  }
};

/*
 * This function is used to define the writeHistory type.
*/
const writeHistory = async (
  connection: PoolConnection,
  psoId: number,
  changeType: string,
  fromStatus: string | null,
  toStatus: string | null,
  snapshot: Record<string, unknown> | null,
  userId: number | null,
  remarks?: string | null
) => {
  await connection.query(
    `INSERT INTO tblPsoHistory (
       pso_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      psoId,
      changeType,
      fromStatus,
      toStatus,
      snapshot ? JSON.stringify(snapshot) : null,
      remarks ?? null,
      userId,
    ]
  );
};

const detailSelect = `
  SELECT
    p.*,
    g.group_code,
    g.group_name,
    b.branchName AS branch_name,
    b.branchCode AS branch_code
  FROM tblPso p
  LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
  LEFT JOIN tblBranch b ON b.branchID = p.branch_id
`;

router.use(requireAuthentication);

router.get(
  '/next-code',
  asyncHandler(async (_request, response) => {
    const next = await peekNextUniqueCode('pso');
    sendSuccess(response, { psoNumber: next.code, code: next.code });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const psoStatus =
      typeof request.query.psoStatus === 'string' ? request.query.psoStatus.trim() : '';
    const isActive =
      typeof request.query.isActive === 'string' ? request.query.isActive.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(p.pso_number LIKE ? OR g.group_name LIKE ? OR p.registrar_office LIKE ? OR p.application_reference_number LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (branchId) {
      filters.push('p.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('p.group_id = ?');
      params.push(groupId);
    }
    if (psoStatus) {
      filters.push('p.pso_status = ?');
      params.push(psoStatus);
    }
    if (isActive === '1' || isActive.toLowerCase() === 'true') {
      filters.push('p.is_active = 1');
    } else if (isActive === '0' || isActive.toLowerCase() === 'false') {
      filters.push('p.is_active = 0');
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblPso p
       LEFT JOIN tblChitGroup g ON g.group_id = p.group_id
       LEFT JOIN tblBranch b ON b.branchID = p.branch_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE ${where}
       ORDER BY p.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapPso),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No PSO records found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:psoId',
  asyncHandler(async (request, response) => {
    const psoId = Number(request.params.psoId);
    if (!Number.isInteger(psoId) || psoId < 1) {
      throw AppError.invalid('Invalid psoId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE p.pso_id = ?
       LIMIT 1`,
      [psoId]
    );
    if (!rows[0]) {
      throw AppError.notFound('PSO record not found.');
    }

    const [history] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by, changed_at
       FROM tblPsoHistory
       WHERE pso_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [psoId]
    );

    sendSuccess(response, {
      ...mapPso(rows[0]),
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
  upload.single('psoDocument'),
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const psoNumber = emptyToNull(body.psoNumber) ?? (await allocateUniqueCode('pso'));
    const psoDate = emptyToNull(body.psoDate);
    const psoValidityDate = emptyToNull(body.psoValidityDate);
    const registrarOffice = emptyToNull(body.registrarOffice);
    const groupId = intOrNull(body.groupId);
    const branchId = intOrNull(body.branchId);
    const chitValue = numOrNull(body.chitValue);
    const numberOfTickets = intOrNull(body.numberOfTickets);
    const chitDuration = intOrNull(body.chitDuration);
    const numberOfInstallments = intOrNull(body.numberOfInstallments);
    const psoStatus = parseStatus(body.psoStatus, 'Pending');

    if (
      !psoNumber ||
      !psoDate ||
      !psoValidityDate ||
      !registrarOffice ||
      !groupId ||
      !branchId ||
      chitValue === null ||
      !numberOfTickets ||
      !chitDuration ||
      !numberOfInstallments
    ) {
      throw AppError.validation(
        'PSO number, dates, registrar office, chit group, branch, value, tickets, duration, and installments are required.'
      );
    }

    if (chitValue <= 0 || numberOfTickets <= 0 || chitDuration <= 0 || numberOfInstallments <= 0) {
      throw AppError.validation('Chit value, tickets, duration, and installments must be greater than zero.');
    }

    validateDates(psoDate, psoValidityDate);
    await assertUniquePsoNumber(psoNumber);
    await assertGroupAndBranch(groupId, branchId);

    const file = request.file;
    const documentFileName = file?.originalname ?? emptyToNull(body.documentFileName);
    const documentFilePath = file ? `/uploads/pso/${file.filename}` : emptyToNull(body.documentFilePath);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblPso (
           pso_number, pso_date, pso_validity_date, registrar_office, application_reference_number,
           group_id, branch_id, chit_value, number_of_tickets, chit_duration, number_of_installments,
           security_deposit_type, security_deposit_amount, security_deposit_reference_number,
           remarks, document_file_name, document_file_path, pso_status, is_active, created_by, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          psoNumber,
          psoDate,
          psoValidityDate,
          registrarOffice,
          emptyToNull(body.applicationReferenceNumber),
          groupId,
          branchId,
          chitValue,
          numberOfTickets,
          chitDuration,
          numberOfInstallments,
          emptyToNull(body.securityDepositType),
          numOrNull(body.securityDepositAmount),
          emptyToNull(body.securityDepositReferenceNumber),
          emptyToNull(body.remarks),
          documentFileName,
          documentFilePath,
          psoStatus,
          request.user?.userId ?? null,
          request.user?.userId ?? null,
        ]
      );

      const psoId = Number(result.insertId);
      await writeHistory(
        connection,
        psoId,
        'Created',
        null,
        psoStatus,
        mapPso({
          pso_id: psoId,
          pso_number: psoNumber,
          pso_date: psoDate,
          pso_validity_date: psoValidityDate,
          registrar_office: registrarOffice,
          application_reference_number: emptyToNull(body.applicationReferenceNumber),
          group_id: groupId,
          branch_id: branchId,
          chit_value: chitValue,
          number_of_tickets: numberOfTickets,
          chit_duration: chitDuration,
          number_of_installments: numberOfInstallments,
          security_deposit_type: emptyToNull(body.securityDepositType),
          security_deposit_amount: numOrNull(body.securityDepositAmount),
          security_deposit_reference_number: emptyToNull(body.securityDepositReferenceNumber),
          remarks: emptyToNull(body.remarks),
          document_file_name: documentFileName,
          document_file_path: documentFilePath,
          pso_status: psoStatus,
          is_active: 1,
        } as RowDataPacket),
        request.user?.userId ?? null,
        'PSO created'
      );
      await connection.commit();
      sendSuccess(response, { psoId, psoNumber }, 'PSO created successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('PSO number already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:psoId',
  upload.single('psoDocument'),
  asyncHandler(async (request, response) => {
    const psoId = Number(request.params.psoId);
    if (!Number.isInteger(psoId) || psoId < 1) {
      throw AppError.invalid('Invalid psoId.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblPso WHERE pso_id = ? LIMIT 1`,
      [psoId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('PSO record not found.');
    }
    const existing = existingRows[0];

    const body = request.body ?? {};
    const psoNumber = emptyToNull(body.psoNumber) ?? existing.pso_number;
    const psoDate = emptyToNull(body.psoDate) ?? existing.pso_date;
    const psoValidityDate = emptyToNull(body.psoValidityDate) ?? existing.pso_validity_date;
    const registrarOffice = emptyToNull(body.registrarOffice) ?? existing.registrar_office;
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const chitValue = numOrNull(body.chitValue) ?? Number(existing.chit_value);
    const numberOfTickets = intOrNull(body.numberOfTickets) ?? Number(existing.number_of_tickets);
    const chitDuration = intOrNull(body.chitDuration) ?? Number(existing.chit_duration);
    const numberOfInstallments =
      intOrNull(body.numberOfInstallments) ?? Number(existing.number_of_installments);
    const psoStatus = parseStatus(body.psoStatus, existing.pso_status);

    if (
      !psoNumber ||
      !psoDate ||
      !psoValidityDate ||
      !registrarOffice ||
      !groupId ||
      !branchId
    ) {
      throw AppError.validation('PSO number, dates, registrar office, group, and branch are required.');
    }

    if (chitValue <= 0 || numberOfTickets <= 0 || chitDuration <= 0 || numberOfInstallments <= 0) {
      throw AppError.validation('Chit value, tickets, duration, and installments must be greater than zero.');
    }

    validateDates(String(psoDate).slice(0, 10), String(psoValidityDate).slice(0, 10));
    await assertUniquePsoNumber(psoNumber, psoId);
    await assertGroupAndBranch(groupId, branchId);

    const file = request.file;
    const removeDocument = String(request.body.removeDocument ?? '') === 'true';
    const documentFileName = file?.originalname ?? (removeDocument ? null : existing.document_file_name);
    const documentFilePath = file
      ? `/uploads/pso/${file.filename}`
      : removeDocument
        ? null
        : existing.document_file_path;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblPso
         SET pso_number = ?, pso_date = ?, pso_validity_date = ?, registrar_office = ?,
             application_reference_number = ?, group_id = ?, branch_id = ?, chit_value = ?,
             number_of_tickets = ?, chit_duration = ?, number_of_installments = ?,
             security_deposit_type = ?, security_deposit_amount = ?,
             security_deposit_reference_number = ?, remarks = ?,
             document_file_name = ?, document_file_path = ?, pso_status = ?,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE pso_id = ?`,
        [
          psoNumber,
          psoDate,
          psoValidityDate,
          registrarOffice,
          emptyToNull(body.applicationReferenceNumber),
          groupId,
          branchId,
          chitValue,
          numberOfTickets,
          chitDuration,
          numberOfInstallments,
          emptyToNull(body.securityDepositType),
          numOrNull(body.securityDepositAmount),
          emptyToNull(body.securityDepositReferenceNumber),
          emptyToNull(body.remarks),
          documentFileName,
          documentFilePath,
          psoStatus,
          request.user?.userId ?? null,
          psoId,
        ]
      );

      await writeHistory(
        connection,
        psoId,
        existing.pso_status !== psoStatus ? 'StatusChanged' : 'Updated',
        existing.pso_status,
        psoStatus,
        mapPso({
          ...existing,
          pso_number: psoNumber,
          pso_date: psoDate,
          pso_validity_date: psoValidityDate,
          registrar_office: registrarOffice,
          application_reference_number: emptyToNull(body.applicationReferenceNumber),
          group_id: groupId,
          branch_id: branchId,
          chit_value: chitValue,
          number_of_tickets: numberOfTickets,
          chit_duration: chitDuration,
          number_of_installments: numberOfInstallments,
          security_deposit_type: emptyToNull(body.securityDepositType),
          security_deposit_amount: numOrNull(body.securityDepositAmount),
          security_deposit_reference_number: emptyToNull(body.securityDepositReferenceNumber),
          remarks: emptyToNull(body.remarks),
          document_file_name: documentFileName,
          document_file_path: documentFilePath,
          pso_status: psoStatus,
        } as RowDataPacket),
        request.user?.userId ?? null,
        emptyToNull(body.historyRemarks) ?? 'PSO details updated'
      );

      await connection.commit();
      sendSuccess(response, { psoId }, 'PSO updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('PSO number already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:psoId/document',
  upload.single('psoDocument'),
  asyncHandler(async (request, response) => {
    const psoId = Number(request.params.psoId);
    if (!Number.isInteger(psoId) || psoId < 1) {
      throw AppError.invalid('Invalid psoId.');
    }
    if (!request.file) {
      throw AppError.validation('PSO document PDF is required.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT pso_id, pso_status, document_file_path FROM tblPso WHERE pso_id = ? LIMIT 1`,
      [psoId]
    );
    if (!rows[0]) {
      throw AppError.notFound('PSO record not found.');
    }

    const documentFileName = request.file.originalname;
    const documentFilePath = `/uploads/pso/${request.file.filename}`;

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblPso
         SET document_file_name = ?, document_file_path = ?,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE pso_id = ?`,
        [documentFileName, documentFilePath, request.user?.userId ?? null, psoId]
      );
      await writeHistory(
        connection,
        psoId,
        'DocumentUploaded',
        rows[0].pso_status,
        rows[0].pso_status,
        {
          documentFileName,
          documentFilePath,
          previousDocumentFilePath: rows[0].document_file_path,
        },
        request.user?.userId ?? null,
        'PSO document uploaded'
      );
      await connection.commit();
      sendSuccess(
        response,
        { psoId, documentFileName, documentFilePath },
        'PSO document uploaded'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:psoId/status',
  asyncHandler(async (request, response) => {
    const psoId = Number(request.params.psoId);
    if (!Number.isInteger(psoId) || psoId < 1) {
      throw AppError.invalid('Invalid psoId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT pso_id, pso_status, is_active FROM tblPso WHERE pso_id = ? LIMIT 1`,
      [psoId]
    );
    if (!rows[0]) {
      throw AppError.notFound('PSO record not found.');
    }

    const nextActive = rows[0].is_active ? 0 : 1;
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblPso
         SET is_active = ?, updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE pso_id = ?`,
        [nextActive, request.user?.userId ?? null, psoId]
      );
      await writeHistory(
        connection,
        psoId,
        nextActive ? 'Activated' : 'Deactivated',
        rows[0].pso_status,
        rows[0].pso_status,
        { isActive: Boolean(nextActive) },
        request.user?.userId ?? null,
        nextActive ? 'PSO activated' : 'PSO deactivated'
      );
      await connection.commit();
      sendSuccess(
        response,
        { psoId, isActive: Boolean(nextActive) },
        nextActive ? 'PSO activated' : 'PSO deactivated'
      );
    } catch (error: unknown) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

export default router;
