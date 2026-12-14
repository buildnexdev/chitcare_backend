/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the group commencement routes.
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

const STATUSES = ['Draft', 'Pending', 'Approved', 'Commenced'] as const;

/*
 * This function is used to define the CommencementStatus type.
*/
type CommencementStatus = (typeof STATUSES)[number];

const uploadsRoot = path.join(process.cwd(), 'uploads', 'group-commencement');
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
      cb(new Error('Commencement document must be a PDF or image file.'));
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
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === true || value === 1 || value === '1' || value === 'true' || value === 'on') {
    return 1;
  }
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return fallback ? 1 : 0;
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (
  value: unknown,
  fallback: CommencementStatus = 'Draft'
): CommencementStatus => {
  const text = String(value ?? '').trim();
  if ((STATUSES as readonly string[]).includes(text)) return text as CommencementStatus;
  return fallback;
};

/*
 * This function is used to define the dateOnly type.
*/
const dateOnly = (value: unknown) => {
  const text = emptyToNull(value);
  if (!text) return null;
  return String(text).slice(0, 10);
};

/*
 * This function is used to define the timeOnly type.
*/
const timeOnly = (value: unknown) => {
  const text = emptyToNull(value);
  if (!text) return null;
  return text.length === 5 ? `${text}:00` : text;
};

/*
 * This function is used to define the generateCommencementCode type.
*/
const generateCommencementCode = async (connection: PoolConnection) => {
  const year = new Date().getFullYear();
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblGroupCommencement WHERE YEAR(created_at) = ?`,
    [year]
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `CGM-${year}-${String(next).padStart(4, '0')}`;
};

/*
 * This function is used to define the writeHistory type.
*/
const writeHistory = async (
  connection: PoolConnection,
  commencementId: number,
  changeType: string,
  fromStatus: string | null,
  toStatus: string | null,
  snapshot: Record<string, unknown> | null,
  userId: number | null,
  remarks?: string | null
) => {
  await connection.query(
    `INSERT INTO tblGroupCommencementHistory (
       commencement_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by
     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      commencementId,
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
 * This function is used to define the mapVerification type.
*/
const mapVerification = (row: RowDataPacket | null | undefined) => {
  if (!row) {
    return {
      verificationId: null,
      psoVerified: false,
      fdrVerified: false,
      subscriberEnrollmentVerified: false,
      requiredDocumentsVerified: false,
      verificationRemarks: null,
      verifiedBy: null,
      verifiedByName: null,
      verificationDate: null,
    };
  }
  return {
    verificationId: Number(row.verification_id),
    psoVerified: Boolean(row.pso_verified),
    fdrVerified: Boolean(row.fdr_verified),
    subscriberEnrollmentVerified: Boolean(row.subscriber_enrollment_verified),
    requiredDocumentsVerified: Boolean(row.required_documents_verified),
    verificationRemarks: row.verification_remarks ?? null,
    verifiedBy: row.verified_by ? Number(row.verified_by) : null,
    verifiedByName: row.verified_by_name ?? null,
    verificationDate: row.verification_date ?? null,
  };
};

/*
 * This function is used to define the mapCommencement type.
*/
const mapCommencement = (row: RowDataPacket) => ({
  commencementId: Number(row.commencement_id),
  commencementCode: row.commencement_code,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  psoId: row.pso_id ? Number(row.pso_id) : null,
  psoNumber: row.pso_number ?? null,
  fdrId: row.fdr_id ? Number(row.fdr_id) : null,
  fdrNumber: row.fdr_number ?? null,
  commencementDate: row.commencement_date ?? null,
  firstAuctionDate: row.first_auction_date ?? null,
  auctionDay: row.auction_day ?? null,
  auctionTime: row.auction_time ?? null,
  commencementVenue: row.commencement_venue ?? null,
  firstInstallmentDueDate: row.first_installment_due_date ?? null,
  collectionStartDate: row.collection_start_date ?? null,
  groupManagerId: row.group_manager_id ? Number(row.group_manager_id) : null,
  groupManagerName: row.group_manager_name ?? null,
  assignedAgentId: row.assigned_agent_id ? Number(row.assigned_agent_id) : null,
  assignedAgentName: row.assigned_agent_name ?? null,
  commencementRemarks: row.commencement_remarks ?? null,
  documentFileName: row.document_file_name ?? null,
  documentFilePath: row.document_file_path ?? null,
  status: row.status as CommencementStatus,
  enrolledMembersCount: Number(row.enrolled_members_count ?? 0),
  chitValue:
    row.chit_value === null || row.chit_value === undefined ? null : Number(row.chit_value),
  totalMembers:
    row.total_members === null || row.total_members === undefined
      ? null
      : Number(row.total_members),
  groupDurationMonths:
    row.group_duration_months === null || row.group_duration_months === undefined
      ? null
      : Number(row.group_duration_months),
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
  updatedBy: row.updated_by ? Number(row.updated_by) : null,
  verification: mapVerification(row.verification_id ? row : null),
});

const detailSelect = `
  SELECT
    c.*,
    g.group_code,
    g.group_name,
    g.number_of_members AS total_members,
    b.branchName AS branch_name,
    b.branchCode AS branch_code,
    p.pso_number,
    f.fdr_number,
    gf.total_chit_value AS chit_value,
    gf.chit_duration_months AS group_duration_months,
    (
      SELECT COUNT(*)
      FROM tblChitGroupMember gm
      WHERE gm.group_id = c.group_id
        AND (gm.member_status IS NULL OR gm.member_status <> 'Cancelled')
    ) AS enrolled_members_count,
    COALESCE(NULLIF(TRIM(CONCAT_WS(' ', mgr.firstName, mgr.lastName)), ''), mgr.FullName, mgr.UserName) AS group_manager_name,
    a.agent_name AS assigned_agent_name,
    v.verification_id,
    v.pso_verified,
    v.fdr_verified,
    v.subscriber_enrollment_verified,
    v.required_documents_verified,
    v.verification_remarks,
    v.verified_by,
    v.verification_date,
    COALESCE(NULLIF(TRIM(CONCAT_WS(' ', vu.firstName, vu.lastName)), ''), vu.FullName, vu.UserName) AS verified_by_name
  FROM tblGroupCommencement c
  LEFT JOIN tblChitGroup g ON g.group_id = c.group_id
  LEFT JOIN tblBranch b ON b.branchID = c.branch_id
  LEFT JOIN tblPso p ON p.pso_id = c.pso_id
  LEFT JOIN tblFdr f ON f.fdr_id = c.fdr_id
  LEFT JOIN tblChitGroupFinancial gf ON gf.group_id = c.group_id
  LEFT JOIN tblUser mgr ON mgr.UserId = c.group_manager_id
  LEFT JOIN tblAgent a ON a.agent_id = c.assigned_agent_id
  LEFT JOIN tblGroupCommencementVerification v ON v.commencement_id = c.commencement_id
  LEFT JOIN tblUser vu ON vu.UserId = v.verified_by
`;

/*
 * This function is used to define the assertGroupExists type.
*/
const assertGroupExists = async (groupId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT group_id, branch_id, group_code, group_name, number_of_members, group_status,
            group_manager_id, assigned_agent_id
     FROM tblChitGroup
     WHERE group_id = ?
     LIMIT 1`,
    [groupId]
  );
  if (!rows[0]) {
    throw AppError.validation('Selected chit group was not found.');
  }
  return rows[0];
};

/*
 * This function is used to define the assertUniqueGroup type.
*/
const assertUniqueGroup = async (groupId: number, excludeId?: number) => {
  const params: number[] = [groupId];
  let sql = `SELECT commencement_id FROM tblGroupCommencement WHERE group_id = ?`;
  if (excludeId) {
    sql += ' AND commencement_id <> ?';
    params.push(excludeId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(`${sql} LIMIT 1`, params);
  if (rows[0]) {
    throw AppError.exists('A commencement record already exists for this chit group.');
  }
};

/*
 * This function is used to define the loadLatestApprovedPso type.
*/
const loadLatestApprovedPso = async (groupId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT pso_id, pso_number, pso_status, is_active, branch_id
     FROM tblPso
     WHERE group_id = ?
       AND pso_status = 'Approved'
       AND is_active = 1
     ORDER BY pso_validity_date DESC, pso_id DESC
     LIMIT 1`,
    [groupId]
  );
  return rows[0] ?? null;
};

/*
 * This function is used to define the loadActiveFdr type.
*/
const loadActiveFdr = async (groupId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT fdr_id, fdr_number, fdr_status, verification_status, branch_id, pso_id
     FROM tblFdr
     WHERE group_id = ?
       AND fdr_status = 'Active'
     ORDER BY fdr_date DESC, fdr_id DESC
     LIMIT 1`,
    [groupId]
  );
  return rows[0] ?? null;
};

/*
 * This function is used to define the loadGroupSnapshot type.
*/
const loadGroupSnapshot = async (groupId: number) => {
  const group = await assertGroupExists(groupId);
  const [financialRows] = await pool.query<RowDataPacket[]>(
    `SELECT total_chit_value, chit_duration_months
     FROM tblChitGroupFinancial
     WHERE group_id = ?
     LIMIT 1`,
    [groupId]
  );
  const [branchRows] = await pool.query<RowDataPacket[]>(
    `SELECT branchID, branchName, branchCode FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [group.branch_id]
  );
  const [auctionRows] = await pool.query<RowDataPacket[]>(
    `SELECT auction_day, auction_time, auction_location
     FROM tblChitGroupAuction
     WHERE group_id = ?
     LIMIT 1`,
    [groupId]
  );
  const [memberCountRows] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total
     FROM tblChitGroupMember
     WHERE group_id = ?
       AND (member_status IS NULL OR member_status <> 'Cancelled')`,
    [groupId]
  );
  const pso = await loadLatestApprovedPso(groupId);
  const fdr = await loadActiveFdr(groupId);

  return {
    groupId: Number(group.group_id),
    groupCode: group.group_code,
    groupName: group.group_name,
    groupStatus: group.group_status,
    branchId: Number(group.branch_id),
    branchName: branchRows[0]?.branchName ?? null,
    branchCode: branchRows[0]?.branchCode ?? null,
    chitValue:
      financialRows[0]?.total_chit_value === null ||
      financialRows[0]?.total_chit_value === undefined
        ? null
        : Number(financialRows[0].total_chit_value),
    totalMembers: Number(group.number_of_members ?? 0),
    enrolledMembersCount: Number(memberCountRows[0]?.total ?? 0),
    groupDurationMonths:
      financialRows[0]?.chit_duration_months === null ||
      financialRows[0]?.chit_duration_months === undefined
        ? null
        : Number(financialRows[0].chit_duration_months),
    groupManagerId: group.group_manager_id ? Number(group.group_manager_id) : null,
    assignedAgentId: group.assigned_agent_id ? Number(group.assigned_agent_id) : null,
    auctionDay: auctionRows[0]?.auction_day ?? null,
    auctionTime: auctionRows[0]?.auction_time ?? null,
    commencementVenue: auctionRows[0]?.auction_location ?? null,
    psoId: pso ? Number(pso.pso_id) : null,
    psoNumber: pso?.pso_number ?? null,
    psoStatus: pso?.pso_status ?? null,
    fdrId: fdr ? Number(fdr.fdr_id) : null,
    fdrNumber: fdr?.fdr_number ?? null,
    fdrStatus: fdr?.fdr_status ?? null,
    fdrVerificationStatus: fdr?.verification_status ?? null,
  };
};

/*
 * This function is used to define the validateScheduleDates type.
*/
const validateScheduleDates = (
  commencementDate: string | null,
  firstAuctionDate: string | null,
  requireCommencementDate = false
) => {
  if (requireCommencementDate && !commencementDate) {
    throw AppError.validation('Commencement date is required.');
  }
  if (commencementDate && firstAuctionDate && firstAuctionDate < commencementDate) {
    throw AppError.validation('First auction date cannot be before commencement date.');
  }
};

/*
 * This function is used to define the assertPsoForAction type.
*/
const assertPsoForAction = async (psoId: number | null, groupId: number) => {
  if (!psoId) {
    throw AppError.validation('A valid approved PSO is required.');
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT pso_id, group_id, pso_status, is_active
     FROM tblPso
     WHERE pso_id = ?
     LIMIT 1`,
    [psoId]
  );
  if (!rows[0]) {
    throw AppError.validation('Linked PSO was not found.');
  }
  if (Number(rows[0].group_id) !== groupId) {
    throw AppError.validation('PSO is not linked to the selected chit group.');
  }
  if (rows[0].pso_status !== 'Approved' || !Number(rows[0].is_active)) {
    throw AppError.validation('PSO must be Approved and Active.');
  }
};

/*
 * This function is used to define the assertFdrForAction type.
*/
const assertFdrForAction = async (fdrId: number | null, groupId: number) => {
  if (!fdrId) {
    throw AppError.validation('An active FDR is required.');
  }
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT fdr_id, group_id, fdr_status
     FROM tblFdr
     WHERE fdr_id = ?
     LIMIT 1`,
    [fdrId]
  );
  if (!rows[0]) {
    throw AppError.validation('Linked FDR was not found.');
  }
  if (Number(rows[0].group_id) !== groupId) {
    throw AppError.validation('FDR is not linked to the selected chit group.');
  }
  if (rows[0].fdr_status !== 'Active') {
    throw AppError.validation('FDR must be Active.');
  }
};

/*
 * This function is used to define the ensureVerificationRow type.
*/
const ensureVerificationRow = async (
  connection: PoolConnection,
  commencementId: number
) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT verification_id FROM tblGroupCommencementVerification WHERE commencement_id = ? LIMIT 1`,
    [commencementId]
  );
  if (!rows[0]) {
    await connection.query(
      `INSERT INTO tblGroupCommencementVerification (commencement_id) VALUES (?)`,
      [commencementId]
    );
  }
};

/*
 * This function is used to define the loadVerification type.
*/
const loadVerification = async (commencementId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT
       v.*,
       COALESCE(NULLIF(TRIM(CONCAT_WS(' ', u.firstName, u.lastName)), ''), u.FullName, u.UserName) AS verified_by_name
     FROM tblGroupCommencementVerification v
     LEFT JOIN tblUser u ON u.UserId = v.verified_by
     WHERE v.commencement_id = ?
     LIMIT 1`,
    [commencementId]
  );
  return mapVerification(rows[0]);
};

router.use(requireAuthentication);

router.get(
  '/lookups/group-snapshot/:groupId',
  asyncHandler(async (request, response) => {
    const groupId = Number(request.params.groupId);
    if (!Number.isInteger(groupId) || groupId < 1) {
      throw AppError.invalid('Invalid groupId.');
    }
    const snapshot = await loadGroupSnapshot(groupId);
    sendSuccess(response, snapshot);
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const status =
      typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(c.commencement_code LIKE ? OR g.group_code LIKE ? OR g.group_name LIKE ? OR p.pso_number LIKE ? OR f.fdr_number LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (branchId) {
      filters.push('c.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('c.group_id = ?');
      params.push(groupId);
    }
    if (status) {
      filters.push('c.status = ?');
      params.push(status);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblGroupCommencement c
       LEFT JOIN tblChitGroup g ON g.group_id = c.group_id
       LEFT JOIN tblPso p ON p.pso_id = c.pso_id
       LEFT JOIN tblFdr f ON f.fdr_id = c.fdr_id
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE ${where}
       ORDER BY c.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map((row) => mapCommencement(row)),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No group commencement records found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const commencementId = Number(request.params.id);
    if (!Number.isInteger(commencementId) || commencementId < 1) {
      throw AppError.invalid('Invalid commencement id.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `${detailSelect}
       WHERE c.commencement_id = ?
       LIMIT 1`,
      [commencementId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Group commencement record not found.');
    }

    const [documents] = await pool.query<RowDataPacket[]>(
      `SELECT doc_id, commencement_id, file_name, file_path, uploaded_by, uploaded_at
       FROM tblGroupCommencementDocument
       WHERE commencement_id = ?
       ORDER BY uploaded_at DESC, doc_id DESC`,
      [commencementId]
    );

    const [history] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, change_type, from_status, to_status, snapshot_json, remarks, changed_by, changed_at
       FROM tblGroupCommencementHistory
       WHERE commencement_id = ?
       ORDER BY changed_at DESC, history_id DESC`,
      [commencementId]
    );

    const snapshot = await loadGroupSnapshot(Number(rows[0].group_id));

    sendSuccess(response, {
      ...mapCommencement(rows[0]),
      groupSnapshot: snapshot,
      documents: documents.map((doc) => ({
        docId: Number(doc.doc_id),
        commencementId: Number(doc.commencement_id),
        fileName: doc.file_name,
        filePath: doc.file_path,
        uploadedBy: doc.uploaded_by ? Number(doc.uploaded_by) : null,
        uploadedAt: doc.uploaded_at,
      })),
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
  upload.single('commencementDocument'),
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const groupId = intOrNull(body.groupId);
    if (!groupId) {
      throw AppError.validation('Chit group is required.');
    }

    const group = await assertGroupExists(groupId);
    await assertUniqueGroup(groupId);

    const snapshot = await loadGroupSnapshot(groupId);
    const branchId = intOrNull(body.branchId) ?? Number(group.branch_id);
    const psoId = intOrNull(body.psoId) ?? snapshot.psoId;
    const fdrId = intOrNull(body.fdrId) ?? snapshot.fdrId;
    const commencementDate = dateOnly(body.commencementDate);
    const firstAuctionDate = dateOnly(body.firstAuctionDate);
    validateScheduleDates(commencementDate, firstAuctionDate);

    const file = request.file;
    const documentFileName = file?.originalname ?? emptyToNull(body.documentFileName);
    const documentFilePath = file
      ? `/uploads/group-commencement/${file.filename}`
      : emptyToNull(body.documentFilePath);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const commencementCode =
        emptyToNull(body.commencementCode) || (await generateCommencementCode(connection));

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblGroupCommencement (
           commencement_code, group_id, branch_id, pso_id, fdr_id,
           commencement_date, first_auction_date, auction_day, auction_time, commencement_venue,
           first_installment_due_date, collection_start_date,
           group_manager_id, assigned_agent_id, commencement_remarks,
           document_file_name, document_file_path, status, created_by, updated_by
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Draft', ?, ?)`,
        [
          commencementCode,
          groupId,
          branchId,
          psoId,
          fdrId,
          commencementDate,
          firstAuctionDate,
          emptyToNull(body.auctionDay) ?? snapshot.auctionDay,
          timeOnly(body.auctionTime) ?? timeOnly(snapshot.auctionTime),
          emptyToNull(body.commencementVenue) ?? snapshot.commencementVenue,
          dateOnly(body.firstInstallmentDueDate),
          dateOnly(body.collectionStartDate),
          intOrNull(body.groupManagerId) ?? snapshot.groupManagerId,
          intOrNull(body.assignedAgentId) ?? snapshot.assignedAgentId,
          emptyToNull(body.commencementRemarks),
          documentFileName,
          documentFilePath,
          request.user?.userId ?? null,
          request.user?.userId ?? null,
        ]
      );

      const commencementId = Number(result.insertId);
      await ensureVerificationRow(connection, commencementId);

      if (file) {
        await connection.query(
          `INSERT INTO tblGroupCommencementDocument (
             commencement_id, file_name, file_path, uploaded_by
           ) VALUES (?, ?, ?, ?)`,
          [
            commencementId,
            documentFileName,
            documentFilePath,
            request.user?.userId ?? null,
          ]
        );
      }

      await writeHistory(
        connection,
        commencementId,
        'Created',
        null,
        'Draft',
        {
          commencementCode,
          groupId,
          branchId,
          psoId,
          fdrId,
          commencementDate,
        },
        request.user?.userId ?? null,
        'Group commencement draft created'
      );

      await connection.commit();
      sendSuccess(
        response,
        { commencementId, commencementCode },
        'Group commencement created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Commencement code or group already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:id',
  upload.single('commencementDocument'),
  asyncHandler(async (request, response) => {
    const commencementId = Number(request.params.id);
    if (!Number.isInteger(commencementId) || commencementId < 1) {
      throw AppError.invalid('Invalid commencement id.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGroupCommencement WHERE commencement_id = ? LIMIT 1`,
      [commencementId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Group commencement record not found.');
    }
    const existing = existingRows[0];
    if (existing.status === 'Commenced') {
      throw AppError.validation(
        'Commenced groups are locked. Critical financial and schedule fields cannot be edited.'
      );
    }

    const body = request.body ?? {};
    const groupId = intOrNull(body.groupId) ?? Number(existing.group_id);
    await assertGroupExists(groupId);
    await assertUniqueGroup(groupId, commencementId);

    const branchId = intOrNull(body.branchId) ?? Number(existing.branch_id);
    const psoId =
      body.psoId === undefined
        ? existing.pso_id
          ? Number(existing.pso_id)
          : null
        : intOrNull(body.psoId);
    const fdrId =
      body.fdrId === undefined
        ? existing.fdr_id
          ? Number(existing.fdr_id)
          : null
        : intOrNull(body.fdrId);
    const commencementDate =
      dateOnly(body.commencementDate) ?? dateOnly(existing.commencement_date);
    const firstAuctionDate =
      dateOnly(body.firstAuctionDate) ?? dateOnly(existing.first_auction_date);
    validateScheduleDates(commencementDate, firstAuctionDate);

    const file = request.file;
    const documentFileName = file?.originalname ?? existing.document_file_name;
    const documentFilePath = file
      ? `/uploads/group-commencement/${file.filename}`
      : existing.document_file_path;

    const nextStatus = parseStatus(body.status, existing.status as CommencementStatus);
    if (nextStatus === 'Commenced' && existing.status !== 'Commenced') {
      throw AppError.validation('Use the Commence Group action to mark as Commenced.');
    }

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGroupCommencement
         SET group_id = ?, branch_id = ?, pso_id = ?, fdr_id = ?,
             commencement_date = ?, first_auction_date = ?, auction_day = ?, auction_time = ?,
             commencement_venue = ?, first_installment_due_date = ?, collection_start_date = ?,
             group_manager_id = ?, assigned_agent_id = ?, commencement_remarks = ?,
             document_file_name = ?, document_file_path = ?, status = ?,
             updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE commencement_id = ?`,
        [
          groupId,
          branchId,
          psoId,
          fdrId,
          commencementDate,
          firstAuctionDate,
          emptyToNull(body.auctionDay) ?? existing.auction_day,
          body.auctionTime !== undefined
            ? timeOnly(body.auctionTime)
            : existing.auction_time,
          emptyToNull(body.commencementVenue) ?? existing.commencement_venue,
          body.firstInstallmentDueDate !== undefined
            ? dateOnly(body.firstInstallmentDueDate)
            : dateOnly(existing.first_installment_due_date),
          body.collectionStartDate !== undefined
            ? dateOnly(body.collectionStartDate)
            : dateOnly(existing.collection_start_date),
          body.groupManagerId !== undefined
            ? intOrNull(body.groupManagerId)
            : existing.group_manager_id
              ? Number(existing.group_manager_id)
              : null,
          body.assignedAgentId !== undefined
            ? intOrNull(body.assignedAgentId)
            : existing.assigned_agent_id
              ? Number(existing.assigned_agent_id)
              : null,
          emptyToNull(body.commencementRemarks) ?? existing.commencement_remarks,
          documentFileName,
          documentFilePath,
          nextStatus === 'Commenced' ? existing.status : nextStatus,
          request.user?.userId ?? null,
          commencementId,
        ]
      );

      if (file) {
        await connection.query(
          `INSERT INTO tblGroupCommencementDocument (
             commencement_id, file_name, file_path, uploaded_by
           ) VALUES (?, ?, ?, ?)`,
          [
            commencementId,
            documentFileName,
            documentFilePath,
            request.user?.userId ?? null,
          ]
        );
      }

      await writeHistory(
        connection,
        commencementId,
        existing.status !== nextStatus ? 'StatusChanged' : 'Updated',
        existing.status,
        nextStatus === 'Commenced' ? existing.status : nextStatus,
        {
          groupId,
          branchId,
          psoId,
          fdrId,
          commencementDate,
          firstAuctionDate,
        },
        request.user?.userId ?? null,
        emptyToNull(body.historyRemarks) ?? 'Group commencement updated'
      );

      await connection.commit();
      sendSuccess(response, { commencementId }, 'Group commencement updated successfully');
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Commencement code or group already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.patch(
  '/:id/verify',
  asyncHandler(async (request, response) => {
    const commencementId = Number(request.params.id);
    if (!Number.isInteger(commencementId) || commencementId < 1) {
      throw AppError.invalid('Invalid commencement id.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGroupCommencement WHERE commencement_id = ? LIMIT 1`,
      [commencementId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Group commencement record not found.');
    }
    if (existingRows[0].status === 'Commenced') {
      throw AppError.validation('Commenced records cannot be re-verified.');
    }

    const body = request.body ?? {};
    const psoVerified = boolToTiny(body.psoVerified);
    const fdrVerified = boolToTiny(body.fdrVerified);
    const subscriberEnrollmentVerified = boolToTiny(body.subscriberEnrollmentVerified);
    const requiredDocumentsVerified = boolToTiny(body.requiredDocumentsVerified);
    const verificationRemarks = emptyToNull(body.verificationRemarks);
    const verifiedBy = intOrNull(body.verifiedBy) ?? request.user?.userId ?? null;
    const verificationDate =
      dateOnly(body.verificationDate) ?? new Date().toISOString().slice(0, 10);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await ensureVerificationRow(connection, commencementId);
      await connection.query(
        `UPDATE tblGroupCommencementVerification
         SET pso_verified = ?, fdr_verified = ?, subscriber_enrollment_verified = ?,
             required_documents_verified = ?, verification_remarks = ?,
             verified_by = ?, verification_date = ?
         WHERE commencement_id = ?`,
        [
          psoVerified,
          fdrVerified,
          subscriberEnrollmentVerified,
          requiredDocumentsVerified,
          verificationRemarks,
          verifiedBy,
          verificationDate,
          commencementId,
        ]
      );

      const fromStatus = existingRows[0].status as string;
      let toStatus = fromStatus;
      if (fromStatus === 'Draft') {
        toStatus = 'Pending';
        await connection.query(
          `UPDATE tblGroupCommencement
           SET status = 'Pending', updated_by = ?, updated_at = CURRENT_TIMESTAMP
           WHERE commencement_id = ?`,
          [request.user?.userId ?? null, commencementId]
        );
      }

      await writeHistory(
        connection,
        commencementId,
        'Verified',
        fromStatus,
        toStatus,
        {
          psoVerified: Boolean(psoVerified),
          fdrVerified: Boolean(fdrVerified),
          subscriberEnrollmentVerified: Boolean(subscriberEnrollmentVerified),
          requiredDocumentsVerified: Boolean(requiredDocumentsVerified),
          verifiedBy,
          verificationDate,
        },
        request.user?.userId ?? null,
        verificationRemarks ?? 'Verification checklist saved'
      );

      await connection.commit();
      sendSuccess(
        response,
        {
          commencementId,
          status: toStatus,
          verification: await loadVerification(commencementId),
        },
        'Verification saved successfully'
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
  '/:id/approve',
  asyncHandler(async (request, response) => {
    const commencementId = Number(request.params.id);
    if (!Number.isInteger(commencementId) || commencementId < 1) {
      throw AppError.invalid('Invalid commencement id.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGroupCommencement WHERE commencement_id = ? LIMIT 1`,
      [commencementId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Group commencement record not found.');
    }
    const existing = existingRows[0];
    if (existing.status === 'Commenced') {
      throw AppError.validation('Commenced records cannot be approved again.');
    }
    if (existing.status === 'Approved') {
      throw AppError.validation('Group commencement is already Approved.');
    }

    const verification = await loadVerification(commencementId);
    if (!verification.psoVerified) {
      throw AppError.validation('PSO must be verified before approval.');
    }
    if (!verification.fdrVerified) {
      throw AppError.validation('FDR must be verified before approval.');
    }
    if (!verification.requiredDocumentsVerified) {
      throw AppError.validation('Required documents must be verified before approval.');
    }

    const commencementDate = dateOnly(existing.commencement_date);
    const firstAuctionDate = dateOnly(existing.first_auction_date);
    validateScheduleDates(commencementDate, firstAuctionDate, true);

    const groupId = Number(existing.group_id);
    const psoId = existing.pso_id ? Number(existing.pso_id) : null;
    const fdrId = existing.fdr_id ? Number(existing.fdr_id) : null;
    await assertPsoForAction(psoId, groupId);
    await assertFdrForAction(fdrId, groupId);

    const remarks = emptyToNull(request.body?.remarks) ?? 'Group commencement approved';
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGroupCommencement
         SET status = 'Approved', updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE commencement_id = ?`,
        [request.user?.userId ?? null, commencementId]
      );
      await writeHistory(
        connection,
        commencementId,
        'Approved',
        existing.status,
        'Approved',
        { psoId, fdrId, commencementDate },
        request.user?.userId ?? null,
        remarks
      );
      await connection.commit();
      sendSuccess(
        response,
        { commencementId, status: 'Approved' },
        'Group commencement approved'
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
  '/:id/commence',
  asyncHandler(async (request, response) => {
    const commencementId = Number(request.params.id);
    if (!Number.isInteger(commencementId) || commencementId < 1) {
      throw AppError.invalid('Invalid commencement id.');
    }

    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGroupCommencement WHERE commencement_id = ? LIMIT 1`,
      [commencementId]
    );
    if (!existingRows[0]) {
      throw AppError.notFound('Group commencement record not found.');
    }
    const existing = existingRows[0];
    if (existing.status === 'Commenced') {
      throw AppError.validation('Group is already Commenced.');
    }
    if (existing.status !== 'Approved') {
      throw AppError.validation('Only Approved commencements can be commenced.');
    }

    const verification = await loadVerification(commencementId);
    if (!verification.psoVerified || !verification.fdrVerified) {
      throw AppError.validation('PSO and FDR must be verified before commencing.');
    }
    if (!verification.requiredDocumentsVerified) {
      throw AppError.validation('Required documents must be verified before commencing.');
    }

    const commencementDate = dateOnly(existing.commencement_date);
    const firstAuctionDate = dateOnly(existing.first_auction_date);
    validateScheduleDates(commencementDate, firstAuctionDate, true);

    const groupId = Number(existing.group_id);
    const psoId = existing.pso_id ? Number(existing.pso_id) : null;
    const fdrId = existing.fdr_id ? Number(existing.fdr_id) : null;
    await assertPsoForAction(psoId, groupId);
    await assertFdrForAction(fdrId, groupId);

    const remarks =
      emptyToNull(request.body?.remarks) ??
      'Group commenced — schedule and financial links locked';

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      await connection.query(
        `UPDATE tblGroupCommencement
         SET status = 'Commenced', updated_by = ?, updated_at = CURRENT_TIMESTAMP
         WHERE commencement_id = ?`,
        [request.user?.userId ?? null, commencementId]
      );

      const [groupRows] = await connection.query<RowDataPacket[]>(
        `SELECT group_status FROM tblChitGroup WHERE group_id = ? LIMIT 1`,
        [groupId]
      );
      const previousGroupStatus = (groupRows[0]?.group_status as string | undefined) ?? null;

      await connection.query(
        `UPDATE tblChitGroup
         SET group_status = 'Active', updated_at = CURRENT_TIMESTAMP
         WHERE group_id = ?`,
        [groupId]
      );

      await connection.query(
        `INSERT INTO tblChitGroupStatusHistory (group_id, from_status, to_status, remarks, changed_by)
         VALUES (?, ?, 'Active', ?, ?)`,
        [groupId, previousGroupStatus, remarks, request.user?.userId ?? null]
      );

      await writeHistory(
        connection,
        commencementId,
        'Commenced',
        existing.status,
        'Commenced',
        {
          groupId,
          psoId,
          fdrId,
          commencementDate,
          locked: true,
          groupStatusSetTo: 'Active',
        },
        request.user?.userId ?? null,
        remarks
      );

      await connection.commit();
      sendSuccess(
        response,
        { commencementId, status: 'Commenced', groupId, groupStatus: 'Active' },
        'Group commenced successfully'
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
