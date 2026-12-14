/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the court routes for the suite file.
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
 * This function is used to define the generateCourtCode type.
*/
const generateCourtCode = async (connection: PoolConnection) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM tblCourt`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `CRT${String(next).padStart(3, '0')}`;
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
 * This function is used to define the assertCourtUniques type.
*/
const assertCourtUniques = async (
  branchId: number,
  courtName: string,
  courtShort: string,
  excludeCourtId?: number
) => {
  const nameParams: Array<string | number> = [courtName.toLowerCase()];
  let nameSql = `SELECT court_id FROM tblCourt WHERE LOWER(TRIM(court_name)) = ? AND isPublish = 1`;
  if (excludeCourtId) {
    nameSql += ' AND court_id <> ?';
    nameParams.push(excludeCourtId);
  }
  const [nameRows] = await pool.query<RowDataPacket[]>(nameSql, nameParams);
  if (nameRows[0]) {
    throw AppError.exists('Court name already exists.');
  }

  const shortParams: Array<string | number> = [branchId, courtShort];
  let shortSql = `SELECT court_id FROM tblCourt WHERE branch_id = ? AND court_short = ? AND isPublish = 1`;
  if (excludeCourtId) {
    shortSql += ' AND court_id <> ?';
    shortParams.push(excludeCourtId);
  }
  const [shortRows] = await pool.query<RowDataPacket[]>(shortSql, shortParams);
  if (shortRows[0]) {
    throw AppError.exists('Court short name already exists for this branch.');
  }
};

/*
 * This function is used to define the mapCourt type.
*/
const mapCourt = (row: RowDataPacket) => ({
  courtId: Number(row.court_id),
  courtCode: row.court_code,
  courtName: row.court_name,
  courtShort: row.court_short,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  cityId: row.city_id ? Number(row.city_id) : null,
  cityName: row.city_display_name ?? row.city_name ?? null,
  status: row.status,
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
  createdBy: row.created_by ? Number(row.created_by) : null,
});

/*
 * This function is used to define the listFromClause type.
*/
const listFromClause = async () => {
  const usePlaceCity = await hasPlaceCityTable();
  const cityJoin = usePlaceCity ? cityJoinClause('c') : '';
  const citySelect = usePlaceCity ? `, ${cityNameSelect('c')}` : `, c.city_name AS city_display_name`;
  return { cityJoin, citySelect };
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
    const dateFrom =
      typeof request.query.dateFrom === 'string' ? request.query.dateFrom.trim() : '';
    const dateTo = typeof request.query.dateTo === 'string' ? request.query.dateTo.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['c.isPublish = 1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(c.court_code LIKE ? OR c.court_name LIKE ? OR c.court_short LIKE ? OR c.city_name LIKE ? OR b.branchName LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }
    if (status === 'Active' || status === 'Inactive') {
      filters.push('c.status = ?');
      params.push(status);
    }
    if (branchId) {
      filters.push('c.branch_id = ?');
      params.push(branchId);
    }
    if (cityId) {
      filters.push('c.city_id = ?');
      params.push(cityId);
    }
    if (dateFrom) {
      filters.push('DATE(c.created_at) >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('DATE(c.created_at) <= ?');
      params.push(dateTo);
    }

    const where = filters.join(' AND ');
    const { cityJoin, citySelect } = await listFromClause();

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblCourt c
       LEFT JOIN tblBranch b ON b.branchID = c.branch_id
       ${cityJoin}
       WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         c.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code
         ${citySelect}
       FROM tblCourt c
       LEFT JOIN tblBranch b ON b.branchID = c.branch_id
       ${cityJoin}
       WHERE ${where}
       ORDER BY c.updated_at DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapCourt),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };

    if (data.total === 0) {
      sendNoData(response, data, 'No courts found');
      return;
    }

    sendSuccess(response, data);
  })
);

router.get(
  '/:courtId',
  asyncHandler(async (request, response) => {
    const courtId = Number(request.params.courtId);
    if (!Number.isInteger(courtId) || courtId < 1) {
      throw AppError.invalid('Invalid courtId.');
    }

    const { cityJoin, citySelect } = await listFromClause();
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT
         c.*,
         b.branchName AS branch_name,
         b.branchCode AS branch_code
         ${citySelect}
       FROM tblCourt c
       LEFT JOIN tblBranch b ON b.branchID = c.branch_id
       ${cityJoin}
       WHERE c.court_id = ? AND c.isPublish = 1
       LIMIT 1`,
      [courtId]
    );

    if (!rows[0]) {
      throw AppError.notFound('Court not found.');
    }

    sendSuccess(response, mapCourt(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const courtName = emptyToNull(body.courtName);
    const courtShort = emptyToNull(body.courtShort);
    const branchId = intOrNull(body.branchId);
    const cityName = emptyToNull(body.cityName);

    if (!courtName || !courtShort || !branchId || !cityName) {
      throw AppError.validation(
        'Court name, short name, branch, and city name are required.'
      );
    }

    await assertBranch(branchId);
    await assertCourtUniques(branchId, courtName, courtShort);

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const courtCode =
        emptyToNull(body.courtCode) ?? (await generateCourtCode(connection));
      const cityId = intOrNull(body.cityId);

      const [result] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblCourt (
           court_code, court_name, court_short, branch_id, city_id, city_name, status, created_by,
           createdBy, isActive, isPublish
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [
          courtCode,
          courtName,
          courtShort,
          branchId,
          cityId,
          cityName,
          parseStatus(body.status, 'Active'),
          request.user?.userId ?? null,
          request.user?.userId ?? null,
          parseStatus(body.status, 'Active') === 'Active' ? 1 : 0,
        ]
      );

      await connection.commit();
      sendSuccess(
        response,
        { courtId: Number(result.insertId), courtCode },
        'Court created successfully'
      );
    } catch (error: unknown) {
      await connection.rollback();
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Court code or short name already exists.');
      }
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:courtId',
  asyncHandler(async (request, response) => {
    const courtId = Number(request.params.courtId);
    if (!Number.isInteger(courtId) || courtId < 1) {
      throw AppError.invalid('Invalid courtId.');
    }

    const body = request.body ?? {};
    const courtName = emptyToNull(body.courtName);
    const courtShort = emptyToNull(body.courtShort);
    const branchId = intOrNull(body.branchId);
    const cityName = emptyToNull(body.cityName);

    if (!courtName || !courtShort || !branchId || !cityName) {
      throw AppError.validation(
        'Court name, short name, branch, and city name are required.'
      );
    }

    await assertBranch(branchId);
    await assertCourtUniques(branchId, courtName, courtShort, courtId);

    const courtCode = emptyToNull(body.courtCode);

    try {
      const [result] = await pool.query<ResultSetHeader>(
        `UPDATE tblCourt
         SET court_code = COALESCE(?, court_code),
             court_name = ?,
             court_short = ?,
             branch_id = ?,
             city_id = ?,
             city_name = ?,
             status = ?,
             isActive = ?,
             updatedBy = ?,
             updated_at = CURRENT_TIMESTAMP
         WHERE court_id = ? AND isPublish = 1`,
        [
          courtCode,
          courtName,
          courtShort,
          branchId,
          intOrNull(body.cityId),
          cityName,
          parseStatus(body.status, 'Active'),
          parseStatus(body.status, 'Active') === 'Active' ? 1 : 0,
          request.user?.userId ?? null,
          courtId,
        ]
      );

      if (result.affectedRows === 0) {
        throw AppError.notFound('Court not found.');
      }

      sendSuccess(response, { courtId }, 'Court updated successfully');
    } catch (error: unknown) {
      if (error instanceof AppError) throw error;
      if ((error as { code?: string })?.code === 'ER_DUP_ENTRY') {
        throw AppError.exists('Court code or short name already exists.');
      }
      throw error;
    }
  })
);

router.patch(
  '/:courtId/status',
  asyncHandler(async (request, response) => {
    const courtId = Number(request.params.courtId);
    if (!Number.isInteger(courtId) || courtId < 1) {
      throw AppError.invalid('Invalid courtId.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT court_id, status FROM tblCourt WHERE court_id = ? AND isPublish = 1 LIMIT 1`,
      [courtId]
    );
    if (!rows[0]) {
      throw AppError.notFound('Court not found.');
    }

    const nextStatus = rows[0].status === 'Active' ? 'Inactive' : 'Active';
    await pool.query(
      `UPDATE tblCourt
       SET status = ?, isActive = ?, updatedBy = ?, updated_at = CURRENT_TIMESTAMP
       WHERE court_id = ?`,
      [nextStatus, nextStatus === 'Active' ? 1 : 0, request.user?.userId ?? null, courtId]
    );

    sendSuccess(
      response,
      { courtId, status: nextStatus },
      nextStatus === 'Inactive' ? 'Court deactivated' : 'Court activated'
    );
  })
);

router.delete(
  '/:courtId',
  asyncHandler(async (request, response) => {
    const courtId = Number(request.params.courtId);
    if (!Number.isInteger(courtId) || courtId < 1) {
      throw AppError.invalid('Invalid courtId.');
    }

    const [deps] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFile
       WHERE court_id = ? AND status = 'Active' AND isPublish = 1`,
      [courtId]
    );
    if (Number(deps[0]?.total ?? 0) > 0) {
      throw AppError.validation(
        'Cannot delete court while active suit files are linked to it.'
      );
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblCourt
       SET status = 'Inactive', isActive = 0, isPublish = 0, updatedBy = ?,
           updated_at = CURRENT_TIMESTAMP
       WHERE court_id = ? AND isPublish = 1`,
      [request.user?.userId ?? null, courtId]
    );

    if (result.affectedRows === 0) {
      throw AppError.notFound('Court not found.');
    }

    sendSuccess(response, { courtId }, 'Court deleted');
  })
);

export default router;