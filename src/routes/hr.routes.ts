/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the hr routes.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../auth';
import { pool } from '../db';

const router = Router();

const resources = [
  'employees',
  'departments',
  'designations',
  'attendance',
  'shifts',
  'leaves',
  'holidays',
  'payroll',
  'advances',
  'documents',
  'performance',
  'settings',
] as const;

/*
 * This function is used to define the Resource type.
*/
type Resource = (typeof resources)[number];

/*
 * This function is used to define the Payload type.
*/
type Payload = Record<string, unknown>;

const requiredFields: Partial<Record<Resource, string[]>> = {
  employees: ['name', 'department', 'designation', 'joiningDate'],
  departments: ['name'],
  designations: ['name', 'department'],
  attendance: ['employeeName', 'date', 'status'],
  shifts: ['name', 'startTime', 'endTime'],
  leaves: ['employeeName', 'type', 'startDate', 'endDate'],
  holidays: ['name', 'date'],
  payroll: ['employeeName', 'periodMonth', 'baseSalary'],
  advances: ['employeeName', 'type', 'amount', 'date'],
  documents: ['employeeName', 'documentType', 'documentName'],
  performance: ['employeeName', 'reviewPeriod', 'rating'],
  settings: ['key', 'value'],
};

/*
 * This function is used to define the uniqueKeyFor type.
*/
const uniqueKeyFor = (resource: Resource, payload: Payload): string | null => {
  switch (resource) {
    case 'departments':
      return String(payload.name ?? '').trim().toLowerCase() || null;
    case 'designations':
      return `${String(payload.department ?? '').trim().toLowerCase()}::${String(payload.name ?? '').trim().toLowerCase()}` || null;
    case 'employees':
      return String(payload.employeeCode ?? payload.email ?? payload.name ?? '')
        .trim()
        .toLowerCase() || null;
    case 'holidays':
      return `${String(payload.date ?? '')}::${String(payload.name ?? '').trim().toLowerCase()}` || null;
    case 'settings':
      return String(payload.key ?? '').trim().toLowerCase() || null;
    default:
      return null;
  }
};

/*
 * This function is used to define the isResource type.
*/
const isResource = (value: string): value is Resource =>
  resources.includes(value as Resource);

/*
 * This function is used to define the asPayload type.
*/
const asPayload = (body: unknown): Payload | null =>
  body && typeof body === 'object' && !Array.isArray(body) ? (body as Payload) : null;

/*
 * This function is used to define the validatePayload type.
*/
const validatePayload = (resource: Resource, payload: Payload): string | null => {
  for (const field of requiredFields[resource] ?? []) {
    const value = payload[field];
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
      return `${field} is required.`;
    }
  }
  return null;
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => {
  const payload =
    typeof row.Payload === 'string' ? JSON.parse(row.Payload) : (row.Payload as Payload);
  return {
    id: String(row.RecordId),
    resource: String(row.Resource),
    status: row.Status ? String(row.Status) : null,
    data: payload,
    createdAt: String(row.CreatedAt),
    updatedAt: String(row.UpdatedAt),
  };
};

router.use(requireAuthentication);

router.get('/dashboard', async (_request, response) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT Resource, Status, COUNT(*) AS total
       FROM tblHrRecord
       GROUP BY Resource, Status`
    );

    const counts: Record<string, Record<string, number>> = {};
    for (const row of rows) {
      const resource = String(row.Resource);
      const status = String(row.Status ?? 'All');
      counts[resource] ??= {};
      counts[resource][status] = Number(row.total);
      counts[resource].All = (counts[resource].All ?? 0) + Number(row.total);
    }

    response.json({
      counts,
      metrics: {
        employees: counts.employees?.All ?? 0,
        departments: counts.departments?.All ?? 0,
        attendance: counts.attendance?.All ?? 0,
        leaves: counts.leaves?.All ?? 0,
        payroll: counts.payroll?.All ?? 0,
      },
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('HR dashboard error:', error);
    response.status(500).json({ error: 'Unable to load HR dashboard.' });
  }
});

router.get('/:resource', async (request, response) => {
  try {
    const resource = String(request.params.resource);
    if (!isResource(resource)) {
      response.status(404).json({ error: 'Unknown HR resource.' });
      return;
    }

    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status = typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['Resource = ?'];
    const params: Array<string | number> = [resource];

    if (status) {
      filters.push('Status = ?');
      params.push(status);
    }
    if (search) {
      filters.push('CAST(Payload AS CHAR) LIKE ?');
      params.push(`%${search}%`);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblHrRecord WHERE ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT RecordId, Resource, Status, Payload, CreatedAt, UpdatedAt
       FROM tblHrRecord
       WHERE ${where}
       ORDER BY UpdatedAt DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    response.json({
      data: rows.map(mapRow),
      page,
      pageSize,
      total,
    });
  } catch (error) {
    console.error('HR list error:', error);
    response.status(500).json({ error: 'Unable to load HR records.' });
  }
});

router.post('/:resource', async (request, response) => {
  try {
    const resource = String(request.params.resource);
    if (!isResource(resource)) {
      response.status(404).json({ error: 'Unknown HR resource.' });
      return;
    }

    const payload = asPayload(request.body);
    if (!payload) {
      response.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const validationError = validatePayload(resource, payload);
    if (validationError) {
      response.status(400).json({ error: validationError });
      return;
    }

    const id = randomUUID();
    const status = typeof payload.status === 'string' ? payload.status : 'Active';
    const uniqueKey = uniqueKeyFor(resource, payload);

    await pool.query<ResultSetHeader>(
      `INSERT INTO tblHrRecord
        (RecordId, Resource, Status, UniqueKey, Payload, CreatedBy, UpdatedBy)
       VALUES (?, ?, ?, ?, CAST(? AS JSON), ?, ?)`,
      [
        id,
        resource,
        status,
        uniqueKey,
        JSON.stringify(payload),
        request.user?.userId ?? null,
        request.user?.userId ?? null,
      ]
    );

    response.status(201).json({
      id,
      resource,
      status,
      data: payload,
    });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'A record with the same unique key already exists.' });
      return;
    }
    console.error('HR create error:', error);
    response.status(500).json({ error: 'Unable to create HR record.' });
  }
});

router.put('/:resource/:id', async (request, response) => {
  try {
    const resource = String(request.params.resource);
    const id = String(request.params.id);
    if (!isResource(resource)) {
      response.status(404).json({ error: 'Unknown HR resource.' });
      return;
    }

    const payload = asPayload(request.body);
    if (!payload) {
      response.status(400).json({ error: 'Request body must be a JSON object.' });
      return;
    }

    const validationError = validatePayload(resource, payload);
    if (validationError) {
      response.status(400).json({ error: validationError });
      return;
    }

    const status = typeof payload.status === 'string' ? payload.status : 'Active';
    const uniqueKey = uniqueKeyFor(resource, payload);

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblHrRecord
       SET Status = ?, UniqueKey = ?, Payload = CAST(? AS JSON), UpdatedBy = ?, UpdatedAt = CURRENT_TIMESTAMP
       WHERE RecordId = ? AND Resource = ?`,
      [status, uniqueKey, JSON.stringify(payload), request.user?.userId ?? null, id, resource]
    );

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'HR record not found.' });
      return;
    }

    response.json({ id, resource, status, data: payload });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'A record with the same unique key already exists.' });
      return;
    }
    console.error('HR update error:', error);
    response.status(500).json({ error: 'Unable to update HR record.' });
  }
});

router.delete('/:resource/:id', async (request, response) => {
  try {
    const resource = String(request.params.resource);
    const id = String(request.params.id);
    if (!isResource(resource)) {
      response.status(404).json({ error: 'Unknown HR resource.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `DELETE FROM tblHrRecord WHERE RecordId = ? AND Resource = ?`,
      [id, resource]
    );

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'HR record not found.' });
      return;
    }

    response.json({ success: true });
  } catch (error) {
    console.error('HR delete error:', error);
    response.status(500).json({ error: 'Unable to delete HR record.' });
  }
});

export default router;
