/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the role routes.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../auth';
import { pool } from '../db';

const router = Router();

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

router.use(requireAuthentication);

router.get('/', async (request, response) => {
  try {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;

    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(`(r.roleCode LIKE ? OR r.roleName LIKE ?)`);
      const like = `%${search}%`;
      params.push(like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblRole r WHERE ${where}`,
      params
    );

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT r.*
       FROM tblRole r
       WHERE ${where}
       ORDER BY r.roleName ASC
       LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    response.json({
      data: rows.map((row) => ({
        roleID: Number(row.roleID),
        roleCode: row.roleCode,
        roleName: row.roleName,
        isActive: Boolean(row.isActive),
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      })),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    });
  } catch (error) {
    console.error('Role list error:', error);
    response.status(500).json({ error: 'Unable to load roles.' });
  }
});

router.post('/', async (request, response) => {
  try {
    const body = request.body ?? {};
    const roleCode = emptyToNull(body.roleCode);
    const roleName = emptyToNull(body.roleName);

    if (!roleCode || !roleName) {
      response.status(400).json({ error: 'Role code and role name are required.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblRole (roleCode, roleName, level, isActive)
       VALUES (?, ?, 1, 1)`,
      [roleCode, roleName]
    );

    response.status(201).json({ success: true, roleID: Number(result.insertId) });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'Role code already exists.' });
      return;
    }
    console.error('Role create error:', error);
    response.status(500).json({ error: 'Unable to create role.' });
  }
});

router.put('/:roleID', async (request, response) => {
  try {
    const roleID = Number(request.params.roleID);
    if (!Number.isInteger(roleID) || roleID < 1) {
      response.status(400).json({ error: 'Invalid roleID.' });
      return;
    }

    const body = request.body ?? {};
    const roleCode = emptyToNull(body.roleCode);
    const roleName = emptyToNull(body.roleName);

    if (!roleCode || !roleName) {
      response.status(400).json({ error: 'Role code and role name are required.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblRole
       SET roleCode = ?, roleName = ?, isActive = ?, updatedAt = CURRENT_TIMESTAMP
       WHERE roleID = ?`,
      [
        roleCode,
        roleName,
        body.isActive === false || body.isActive === 0 ? 0 : 1,
        roleID,
      ]
    );

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'Role not found.' });
      return;
    }

    response.json({ success: true, roleID });
  } catch (error: unknown) {
    const code = (error as { code?: string })?.code;
    if (code === 'ER_DUP_ENTRY') {
      response.status(409).json({ error: 'Role code already exists.' });
      return;
    }
    console.error('Role update error:', error);
    response.status(500).json({ error: 'Unable to update role.' });
  }
});

router.delete('/:roleID', async (request, response) => {
  try {
    const roleID = Number(request.params.roleID);
    if (!Number.isInteger(roleID) || roleID < 1) {
      response.status(400).json({ error: 'Invalid roleID.' });
      return;
    }

    const [result] = await pool.query<ResultSetHeader>(`DELETE FROM tblRole WHERE roleID = ?`, [
      roleID,
    ]);

    if (result.affectedRows === 0) {
      response.status(404).json({ error: 'Role not found.' });
      return;
    }

    response.json({ success: true });
  } catch (error) {
    console.error('Role delete error:', error);
    response.status(500).json({ error: 'Unable to delete role.' });
  }
});

export default router;
