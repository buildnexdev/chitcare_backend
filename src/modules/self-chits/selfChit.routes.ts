/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the self chit routes for the self chits.
 */
import { Router } from 'express';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { allocateUniqueCode } from '../../shared/uniqueCode';

const router = Router();
router.use(requireAuthentication);

/*
 * This function is used to define the intOrNull type.
*/
const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : null;
};

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the addressLines type.
*/
const addressLines = (row: RowDataPacket) =>
  [row.address_line1, row.address_line2, row.city, row.district, row.state, row.pincode]
    .filter(Boolean)
    .join(', ');

/*
 * This function is used to define the mapPerson type.
*/
const mapPerson = (row: RowDataPacket) => ({
  memberId: Number(row.member_id),
  memberCode: row.member_code ?? null,
  memberName: row.member_name ?? null,
  fatherHusbandName: row.father_husband_name ?? null,
  mobileNumber: row.mobile_number ?? null,
  place: row.area_name ?? null,
  addressText: addressLines(row) || null,
});

/*
 * This function is used to define the mapListRow type.
*/
const mapListRow = (row: RowDataPacket, persons: ReturnType<typeof mapPerson>[]) => ({
  selfChitId: Number(row.self_chit_id),
  selfChitCode: row.self_chit_code ?? null,
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  branchCode: row.branch_code ?? null,
  primaryMemberId: Number(row.primary_member_id),
  primaryMemberCode: row.primary_member_code ?? null,
  primaryMemberName: row.primary_member_name ?? null,
  fatherHusbandName: row.father_husband_name ?? null,
  mobileNumber: row.mobile_number ?? null,
  personCount: persons.length,
  persons,
  status: row.status ?? 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

/*
 * This function is used to define the loadPersons type.
*/
const loadPersons = async (connection: PoolConnection | typeof pool, selfChitId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT scm.member_id, scm.sort_order,
            m.member_code, m.member_name, m.father_husband_name, m.mobile_number,
            a.area_name,
            addr.address_line1, addr.address_line2, addr.city, addr.district, addr.state, addr.pincode
     FROM tblSelfChitMember scm
     INNER JOIN tblMember m ON m.member_id = scm.member_id
     LEFT JOIN tblArea a ON a.area_id = m.area_id
     LEFT JOIN tblMemberAddress addr
       ON addr.member_id = m.member_id
      AND addr.address_id = (
        SELECT MIN(a2.address_id) FROM tblMemberAddress a2 WHERE a2.member_id = m.member_id
      )
     WHERE scm.self_chit_id = ?
     ORDER BY scm.sort_order ASC, scm.self_chit_member_id ASC`,
    [selfChitId]
  );
  return rows.map(mapPerson);
};

/*
 * This function is used to define the loadHeader type.
*/
const loadHeader = async (connection: PoolConnection, selfChitId: number) => {
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT sc.self_chit_id, sc.self_chit_code, sc.branch_id, sc.primary_member_id, sc.status, sc.remarks,
            sc.created_at, sc.updated_at,
            b.branchName AS branch_name, b.branchCode AS branch_code,
            m.member_code AS primary_member_code, m.member_name AS primary_member_name,
            m.father_husband_name, m.mobile_number,
            addr.address_line1, addr.address_line2, addr.city, addr.district, addr.state, addr.pincode
     FROM tblSelfChit sc
     INNER JOIN tblMember m ON m.member_id = sc.primary_member_id
     LEFT JOIN tblBranch b ON b.branchID = sc.branch_id
     LEFT JOIN tblMemberAddress addr
       ON addr.member_id = m.member_id
      AND addr.address_id = (
        SELECT MIN(a2.address_id) FROM tblMemberAddress a2 WHERE a2.member_id = m.member_id
      )
     WHERE sc.self_chit_id = ?
     LIMIT 1`,
    [selfChitId]
  );
  return rows[0] ?? null;
};

/*
 * This function is used to define the replaceMembers type.
*/
const replaceMembers = async (
  connection: PoolConnection,
  selfChitId: number,
  memberIds: number[]
) => {
  await connection.query(`DELETE FROM tblSelfChitMember WHERE self_chit_id = ?`, [selfChitId]);
  for (let index = 0; index < memberIds.length; index += 1) {
    await connection.query(
      `INSERT INTO tblSelfChitMember (self_chit_id, member_id, sort_order) VALUES (?, ?, ?)`,
      [selfChitId, memberIds[index], index + 1]
    );
  }
};

/*
 * This function is used to define the validateMembers type.
*/
const validateMembers = async (connection: PoolConnection, memberIds: number[]) => {
  if (!memberIds.length) {
    throw AppError.invalid('Add at least one subscriber to the self chit.');
  }
  const unique = [...new Set(memberIds)];
  if (unique.length !== memberIds.length) {
    throw AppError.invalid('Duplicate subscribers are not allowed.');
  }
  const placeholders = unique.map(() => '?').join(',');
  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT member_id FROM tblMember WHERE member_id IN (${placeholders}) AND status = 'Active'`,
    unique
  );
  if (rows.length !== unique.length) {
    throw AppError.invalid('One or more selected subscribers are invalid or inactive.');
  }
};

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 25) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const search = emptyToNull(request.query.search);
    const createdFrom = emptyToNull(request.query.createdFrom);
    const createdTo = emptyToNull(request.query.createdTo);
    const status = emptyToNull(request.query.status) ?? 'Active';

    const where: string[] = ['sc.status = ?'];
    const params: Array<string | number> = [status];

    if (branchId) {
      where.push('sc.branch_id = ?');
      params.push(branchId);
    }
    if (search) {
      where.push(
        `(m.member_name LIKE ? OR m.member_code LIKE ? OR m.mobile_number LIKE ? OR m.father_husband_name LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }
    if (createdFrom) {
      where.push('DATE(sc.created_at) >= ?');
      params.push(createdFrom);
    }
    if (createdTo) {
      where.push('DATE(sc.created_at) <= ?');
      params.push(createdTo);
    }

    const whereSql = `WHERE ${where.join(' AND ')}`;

    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total
       FROM tblSelfChit sc
       INNER JOIN tblMember m ON m.member_id = sc.primary_member_id
       ${whereSql}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT sc.self_chit_id, sc.self_chit_code, sc.branch_id, sc.primary_member_id, sc.status,
              sc.created_at, sc.updated_at,
              b.branchName AS branch_name, b.branchCode AS branch_code,
              m.member_code AS primary_member_code, m.member_name AS primary_member_name,
              m.father_husband_name, m.mobile_number
       FROM tblSelfChit sc
       INNER JOIN tblMember m ON m.member_id = sc.primary_member_id
       LEFT JOIN tblBranch b ON b.branchID = sc.branch_id
       ${whereSql}
       ORDER BY sc.self_chit_id DESC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = [];
    for (const row of rows) {
      const persons = await loadPersons(pool, Number(row.self_chit_id));
      data.push(mapListRow(row, persons));
    }

    if (!data.length) {
      return sendNoData(response, { data: [], total, page, pageSize });
    }
    return sendSuccess(response, { data, total, page, pageSize });
  })
);

router.get(
  '/:selfChitId',
  asyncHandler(async (request, response) => {
    const selfChitId = Number(request.params.selfChitId);
    if (!Number.isInteger(selfChitId) || selfChitId <= 0) {
      throw AppError.invalid('Invalid self chit id.');
    }

    const connection = await pool.getConnection();
    try {
      const header = await loadHeader(connection, selfChitId);
      if (!header || header.status === 'Deleted') {
        throw AppError.notFound('Self chit not found.');
      }
      const persons = await loadPersons(connection, selfChitId);
      return sendSuccess(response, {
        ...mapListRow(header, persons),
        primaryAddressText: addressLines(header) || null,
        remarks: header.remarks ?? null,
      });
    } finally {
      connection.release();
    }
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const branchId = intOrNull(request.body?.branchId);
    const primaryMemberId = intOrNull(request.body?.primaryMemberId);
    const remarks = emptyToNull(request.body?.remarks);
    const memberIds = Array.isArray(request.body?.memberIds)
      ? request.body.memberIds
          .map((id: unknown) => Number(id))
          .filter((id: number) => Number.isInteger(id) && id > 0)
      : [];

    if (!branchId) throw AppError.invalid('Branch is required.');
    if (!primaryMemberId) throw AppError.invalid('Self chit person is required.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [branchRows] = await connection.query<RowDataPacket[]>(
        `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
        [branchId]
      );
      if (!branchRows[0]) throw AppError.notFound('Branch not found.');

      const [primaryRows] = await connection.query<RowDataPacket[]>(
        `SELECT member_id FROM tblMember WHERE member_id = ? AND status = 'Active' LIMIT 1`,
        [primaryMemberId]
      );
      if (!primaryRows[0]) throw AppError.notFound('Self chit person not found or inactive.');

      await validateMembers(connection, memberIds);

      const selfChitCode = await allocateUniqueCode('selfChit', connection);
      const [insertResult] = await connection.query<ResultSetHeader>(
        `INSERT INTO tblSelfChit (self_chit_code, branch_id, primary_member_id, status, remarks, created_by)
         VALUES (?, ?, ?, 'Active', ?, ?)`,
        [selfChitCode, branchId, primaryMemberId, remarks, request.user?.userId ?? null]
      );
      const selfChitId = Number(insertResult.insertId);
      await replaceMembers(connection, selfChitId, memberIds);
      await connection.commit();

      const header = await loadHeader(connection, selfChitId);
      const persons = await loadPersons(connection, selfChitId);
      return sendSuccess(
        response,
        {
          ...mapListRow(header!, persons),
          primaryAddressText: addressLines(header!) || null,
          remarks: header?.remarks ?? null,
        },
        'Self chit created.',
        201
      );
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.put(
  '/:selfChitId',
  asyncHandler(async (request, response) => {
    const selfChitId = Number(request.params.selfChitId);
    if (!Number.isInteger(selfChitId) || selfChitId <= 0) {
      throw AppError.invalid('Invalid self chit id.');
    }

    const branchId = intOrNull(request.body?.branchId);
    const primaryMemberId = intOrNull(request.body?.primaryMemberId);
    const remarks = emptyToNull(request.body?.remarks);
    const memberIds = Array.isArray(request.body?.memberIds)
      ? request.body.memberIds
          .map((id: unknown) => Number(id))
          .filter((id: number) => Number.isInteger(id) && id > 0)
      : [];

    if (!branchId) throw AppError.invalid('Branch is required.');
    if (!primaryMemberId) throw AppError.invalid('Self chit person is required.');

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const [existingRows] = await connection.query<RowDataPacket[]>(
        `SELECT self_chit_id, status FROM tblSelfChit WHERE self_chit_id = ? LIMIT 1`,
        [selfChitId]
      );
      if (!existingRows[0] || existingRows[0].status === 'Deleted') {
        throw AppError.notFound('Self chit not found.');
      }

      const [primaryRows] = await connection.query<RowDataPacket[]>(
        `SELECT member_id FROM tblMember WHERE member_id = ? AND status = 'Active' LIMIT 1`,
        [primaryMemberId]
      );
      if (!primaryRows[0]) throw AppError.notFound('Self chit person not found or inactive.');

      await validateMembers(connection, memberIds);

      await connection.query(
        `UPDATE tblSelfChit
         SET branch_id = ?, primary_member_id = ?, remarks = ?
         WHERE self_chit_id = ?`,
        [branchId, primaryMemberId, remarks, selfChitId]
      );
      await replaceMembers(connection, selfChitId, memberIds);
      await connection.commit();

      const header = await loadHeader(connection, selfChitId);
      const persons = await loadPersons(connection, selfChitId);
      return sendSuccess(response, {
        ...mapListRow(header!, persons),
        primaryAddressText: addressLines(header!) || null,
        remarks: header?.remarks ?? null,
      });
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  })
);

router.delete(
  '/:selfChitId',
  asyncHandler(async (request, response) => {
    const selfChitId = Number(request.params.selfChitId);
    if (!Number.isInteger(selfChitId) || selfChitId <= 0) {
      throw AppError.invalid('Invalid self chit id.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblSelfChit SET status = 'Deleted' WHERE self_chit_id = ? AND status <> 'Deleted'`,
      [selfChitId]
    );
    if (!result.affectedRows) {
      throw AppError.notFound('Self chit not found.');
    }
    return sendSuccess(response, { selfChitId }, 'Self chit deleted.');
  })
);

export default router;
