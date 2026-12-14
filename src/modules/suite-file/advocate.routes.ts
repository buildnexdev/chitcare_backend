/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the advocate routes for the suite file.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { cityJoinClause, cityNameSelect, hasPlaceCityTable } from './placeCitySql';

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
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback = 'Active') => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the generateAdvocateCode type.
*/
const generateAdvocateCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblAdvocate`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `ADV${String(next).padStart(3, '0')}`;
};

/*
 * This function is used to define the assertBranch type.
*/
const assertBranch = async (branchId: number) => {
  const [branchRows] = await pool.query<RowDataPacket[]>(
    `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  if (!branchRows[0]) {
    throw AppError.validation('Selected branch was not found.');
  }
};

/*
 * This function is used to define the assertAdvocateNameUnique type.
*/
const assertAdvocateNameUnique = async (advocateName: string, excludeId?: number) => {
  const params: Array<string | number> = [advocateName.toLowerCase()];
  let sql = `SELECT advocate_id FROM tblAdvocate WHERE LOWER(TRIM(advocate_name)) = ? AND isPublish = 1`;
  if (excludeId) {
    sql += ' AND advocate_id <> ?';
    params.push(excludeId);
  }
  const [rows] = await pool.query<RowDataPacket[]>(sql, params);
  if (rows[0]) {
    throw AppError.exists('Advocate name already exists.');
  }
};

/*
 * This function is used to define the mapAdvocate type.
*/
const mapAdvocate = (row: RowDataPacket) => {
  const address1 = row.address1 ?? null;
  const address =
    row.address ??
    ([address1, row.address2, row.address3].filter(Boolean).join(', ') || null);
  return {
    advocateId: Number(row.advocate_id),
    advocateCode: row.advocate_code,
    advocateName: row.advocate_name,
    advocateShort: row.advocate_short,
    branchId: Number(row.branch_id),
    branchName: row.branch_name ?? null,
    branchCode: row.branch_code ?? null,
    appointmentDate: row.appointment_date ?? null,
    cityId: row.city_id ? Number(row.city_id) : null,
    cityName: row.city_display_name ?? row.city_name ?? null,
    address,
    address1,
    address2: row.address2 ?? null,
    address3: row.address3 ?? null,
    phoneOff1: row.phone_off1 ?? null,
    phoneOff2: row.phone_off2 ?? null,
    phoneRes1: row.phone_res1 ?? null,
    phoneRes2: row.phone_res2 ?? null,
    mobile: row.mobile ?? null,
    email: row.email ?? null,
    status: row.status,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
    createdBy: row.created_by ? Number(row.created_by) : null,
  };
};

/*
 * This function is used to define the listFromClause type.
*/
const listFromClause = async () => {
  const usePlaceCity = await hasPlaceCityTable();
  const cityJoin = usePlaceCity ? cityJoinClause('a') : '';
  const citySelect = usePlaceCity
    ? `, ${cityNameSelect('a')}`
    : `, a.city_name AS city_display_name`;
  return { cityJoin, citySelect };
};

/*
 * This function is used to define the contactFieldsFromBody type.
*/
const contactFieldsFromBody = (body: Record<string, unknown>) => {
  const address1 = emptyToNull(body.address1) ?? emptyToNull(body.address);
  return {
    address1,
    address2: emptyToNull(body.address2),
    address3: emptyToNull(body.address3),
    phoneOff1: emptyToNull(body.phoneOff1),
    phoneOff2: emptyToNull(body.phoneOff2),
    phoneRes1: emptyToNull(body.phoneRes1),
    phoneRes2: emptyToNull(body.phoneRes2),
    mobile: emptyToNull(body.mobile),
    email: emptyToNull(body.email),
    // Keep legacy address in sync with address1 for older consumers
    address: address1,
  };
};

router.use(requireAuthentication);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const status =
      typeof request.query.status === 'string' ? request.query.status.trim() : '';
    const branchId = intOrNull(request.query.branchId);
    const cityId = intOrNull(request.query.cityId);
    const cityName =
      typeof request.query.cityName === 'string' ? request.query.cityName.trim() : '';
    const dateFrom =
      typeof request.query.dateFrom === 'string' ? request.query.dateFrom.trim() : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['a.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(a.advocate_code LIKE ? OR a.advocate_name LIKE ? OR a.advocate_short LIKE ? OR a.city_name LIKE ? OR a.address LIKE ? OR a.address1 LIKE ? OR a.mobile LIKE ? OR a.email LIKE ? OR b.branchName LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like, like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('a.status = ?');
      params.push(status);
    }
    if (branchId) {
      filters.push('a.branch_id = ?');
      params.push(branchId);
    }
    if (cityId) {
      filters.push('a.city_id = ?');
      params.push(cityId);
    }
    if (cityName && cityName.toLowerCase() !== 'all' && cityName.toLowerCase() !== 'all cities') {
      filters.push('a.city_name LIKE ?');
      params.push(`%${cityName}%`);
    }
    if (dateFrom) {
      filters.push('(DATE(a.created_at) >= ? OR a.appointment_date >= ?)');
      params.push(dateFrom, dateFrom);
    }
    if (dateTo) {
      filters.push('(DATE(a.created_at) <= ? OR a.appointment_date <= ?)');
      params.push(dateTo, dateTo);
    }

    const where = filters.join(' AND ');
    const { cityJoin, citySelect } = await listFromClause();

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblAdvocate a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       ${cityJoin}
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code
         ${citySelect}
       FROM tblAdvocate a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       ${cityJoin}
       WHERE ${where}
       ORDER BY a.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapAdvocate),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No advocates found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:advocateId',
  asyncHandler(async (request, response) => {
    const advocateId = Number(request.params.advocateId);
    if (!Number.isInteger(advocateId) || advocateId < 1) {
      throw AppError.invalid('Invalid advocateId.');
    }

    const { cityJoin, citySelect } = await listFromClause();
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         a.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code
         ${citySelect}
       FROM tblAdvocate a
       LEFT JOIN tblBranch b ON b.branchID = a.branch_id
       ${cityJoin}
       WHERE a.advocate_id = ? AND a.isPublish = 1
       LIMIT 1`,
      [advocateId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Advocate not found.');
    }

    sendSuccess(response, mapAdvocate(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const advocateName = emptyToNull(body.advocateName);
    const advocateShort = emptyToNull(body.advocateShort);
    const branchId = intOrNull(body.branchId);
    const appointmentDate = emptyToNull(body.appointmentDate);

    if (!advocateName || !advocateShort || !branchId || !appointmentDate) {
      throw AppError.validation(
        'Advocate name, short name, branch, and appointment date are required.'
      );
    }

    await assertBranch(branchId);
    await assertAdvocateNameUnique(advocateName);

    const contact = contactFieldsFromBody(body);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const advocateCode =
        emptyToNull(body.advocateCode) ?? (await generateAdvocateCode(connection));

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblAdvocate (
           advocate_code, advocate_name, advocate_short, branch_id, appointment_date,
           city_id, city_name, address, address1, address2, address3,
           phone_off1, phone_off2, phone_res1, phone_res2, mobile, email,
           status, created_by, createdBy, isActive, isPublish
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          advocateCode,
          advocateName,
          advocateShort,
          branchId,
          appointmentDate,
          intOrNull(body.cityId),
          emptyToNull(body.cityName),
          contact.address,
          contact.address1,
          contact.address2,
          contact.address3,
          contact.phoneOff1,
          contact.phoneOff2,
          contact.phoneRes1,
          contact.phoneRes2,
          contact.mobile,
          contact.email,
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
          request.user?.userId ?? null,
          parseStatus(body.status, 'Active') === 'Active' ? 1 : 0,
        ]
      );

      await connection.commit();
      sendSuccess(
        response,
        { advocateId: Number(result.insertId), advocateCode },
        'Advocate created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Advocate code already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:advocateId',
  asyncHandler(async (request, response) => {
    const advocateId = Number(request.params.advocateId);
    if (!Number.isInteger(advocateId) || advocateId < 1) {
      throw AppError.invalid('Invalid advocateId.');
    }

    const body = (request.body ?? {}) as Record<string, unknown>;
    const advocateName = emptyToNull(body.advocateName);
    const advocateShort = emptyToNull(body.advocateShort);
    const branchId = intOrNull(body.branchId);
    const appointmentDate = emptyToNull(body.appointmentDate);

    if (!advocateName || !advocateShort || !branchId || !appointmentDate) {
      throw AppError.validation(
        'Advocate name, short name, branch, and appointment date are required.'
      );
    }

    await assertBranch(branchId);
    await assertAdvocateNameUnique(advocateName, advocateId);

    const advocateCode = emptyToNull(body.advocateCode);
    const contact = contactFieldsFromBody(body);

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblAdvocate
         SET advocate_code = COALESCE(?, advocate_code),
             advocate_name = ?,
             advocate_short = ?,
             branch_id = ?,
             appointment_date = ?,
             city_id = ?,
             city_name = ?,
             address = ?,
             address1 = ?,
             address2 = ?,
             address3 = ?,
             phone_off1 = ?,
             phone_off2 = ?,
             phone_res1 = ?,
             phone_res2 = ?,
             mobile = ?,
             email = ?,
             status = ?,
             isActive = ?,
             updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE advocate_id = ? AND isPublish = 1`,
        [
          advocateCode,
          advocateName,
          advocateShort,
          branchId,
          appointmentDate,
          intOrNull(body.cityId),
          emptyToNull(body.cityName),
          contact.address,
          contact.address1,
          contact.address2,
          contact.address3,
          contact.phoneOff1,
          contact.phoneOff2,
          contact.phoneRes1,
          contact.phoneRes2,
          contact.mobile,
          contact.email,
          parseStatus(body.status, 'Active'),
          parseStatus(body.status, 'Active') === 'Active' ? 1 : 0,
          request.user?.userId ?? null,
          advocateId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Advocate not found.');
      }

      sendSuccess(response, { advocateId }, 'Advocate updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Advocate code already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:advocateId/status',
  asyncHandler(async (request, response) => {
    const advocateId = Number(request.params.advocateId);
    if (!Number.isInteger(advocateId) || advocateId < 1) {
      throw AppError.invalid('Invalid advocateId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT advocate_id, status FROM tblAdvocate WHERE advocate_id = ? AND isPublish = 1 LIMIT 1`,
      [advocateId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Advocate not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    await pool.query(
      `UPDATE tblAdvocate
       SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
       WHERE advocate_id = ?`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, advocateId]
    );

    sendSuccess(
      response,
      { advocateId, status: nextStatus },
      nextStatus === 'Inactive' ? 'Advocate deactivated' : 'Advocate activated'
    );
  })
);

router.delete(
  '/:advocateId',
  asyncHandler(async (request, response) => {
    const advocateId = Number(request.params.advocateId);
    if (!Number.isInteger(advocateId) || advocateId < 1) {
      throw AppError.invalid('Invalid advocateId.');
    }

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT
         (SELECT COUNT(*) FROM tblSuitFile
          WHERE advocate_id = ? AND status = 'Active' AND isPublish = 1) +
         (SELECT COUNT(*) FROM tblLegalHandover
          WHERE assigned_advocate_id = ? AND status = 'Active' AND isPublish = 1) AS total`,
      [advocateId, advocateId]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Cannot delete advocate while active suit files or handovers are linked.'
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblAdvocate
       SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE advocate_id = ? AND isPublish = 1`,
      [request.user?.userId ?? null, advocateId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Advocate not found.');
    }

    sendSuccess(response, { advocateId }, 'Advocate deleted');
  })
);

export default router;
