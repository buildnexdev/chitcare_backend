/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the pos routes.
 */
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();

const uploadsRoot = path.join(process.cwd(), 'uploads', 'pos');
fs.mkdirSync(uploadsRoot, { recursive: true });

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
 * This function is used to define the isStaffAgent type.
*/
const isStaffAgent = (remarks: unknown) => {
  const raw = remarks ? String(remarks) : '';
  if (!raw) return false;
  if (raw.includes('"introducedAsAgent":true')) return false;
  return raw.includes('"introducedAsStaff":true');
};

router.use(requireAuthentication);

router.get(
  '/agents',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.query.branchId);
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
    filters.push(
      `(a.remarks IS NULL OR a.remarks NOT LIKE '%"introducedAsStaff":true%' OR a.remarks LIKE '%"introducedAsAgent":true%')`
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT a.agent_id, a.agent_code, a.agent_name
       FROM tblAgent a
       WHERE ${filters.join(' AND ')}
       ORDER BY a.agent_name ASC
       LIMIT 500`,
      params
    );
    const data = rows.map((row) => ({
      agentId: Number(row.agent_id),
      agentCode: row.agent_code ?? '',
      agentName: row.agent_name ?? '',
      isStaff: isStaffAgent(row.remarks),
    }));
    sendSuccess(response, data);
  })
);

router.post(
  '/download',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const agentId = intOrNull(body.agentId);
    if (!branchId) throw AppError.validation('branchId is required.');
    if (!agentId) throw AppError.validation('agentId is required.');

    const [agentRows] = await pool.query<RowDataPacket[]>(
      `SELECT agent_id, agent_code, agent_name FROM tblAgent WHERE agent_id = ? LIMIT 1`,
      [agentId]
    );
    if (!agentRows[0]) throw AppError.notFound('Collection agent not found.');

    const payload = {
      generatedAt: new Date().toISOString(),
      branchId,
      agent: {
        agentId,
        agentCode: agentRows[0].agent_code ?? '',
        agentName: agentRows[0].agent_name ?? '',
      },
      outstanding: [] as unknown[],
    };

    const fileName = `pos-outstanding-${agentId}.json`;
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    response.status(200).send(JSON.stringify(payload, null, 2));
  })
);

router.post(
  '/upload',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const agentId = intOrNull(body.agentId);
    const fileName = emptyToNull(body.fileName);
    const content = body.content;

    if (!fileName) throw AppError.validation('fileName is required.');
    if (content === undefined || content === null || content === '') {
      throw AppError.validation('content is required.');
    }

    let buffer: Buffer;
    if (typeof content === 'string') {
      try {
        buffer = Buffer.from(content, 'base64');
      } catch {
        buffer = Buffer.from(content, 'utf8');
      }
    } else {
      throw AppError.validation('content must be a base64 string.');
    }

    const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storedName = `${Date.now()}-${safeName}`;
    const filePath = path.join(uploadsRoot, storedName);
    fs.writeFileSync(filePath, buffer);

    const createdBy = intOrNull(body.createdBy);
    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblPosUploadLog (
         branch_id, agent_id, file_name, file_path, status, message, created_by
       ) VALUES (?, ?, ?, ?, 'Uploaded', ?, ?)`,
      [
        branchId,
        agentId,
        fileName,
        `/uploads/pos/${storedName}`,
        'POS data uploaded successfully.',
        createdBy,
      ]
    );

    sendSuccess(
      response,
      { uploadId: result.insertId, fileName, filePath: `/uploads/pos/${storedName}` },
      'POS data uploaded successfully.'
    );
  })
);

export default router;