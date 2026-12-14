/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the scope test users.
 */
/*
  Creates / removes throw-away users for access-scope testing.
    node ../../node_modules/tsx/dist/cli.mjs scripts/scope-test-users.ts create
    node ../../node_modules/tsx/dist/cli.mjs scripts/scope-test-users.ts remove
*/
import bcrypt from 'bcryptjs';
import mysql from 'mysql2/promise';
import { mysqlBaseOptions, mysqlDatabase } from '../src/database/mysqlConfig';

const USERS = [
  { name: 'zz_branch1', isAdmin: 0, company: 1, branch: 1 },
  { name: 'zz_branch2', isAdmin: 0, company: 1, branch: 2 },
  { name: 'zz_admin_c0', isAdmin: 1, company: 0, branch: null },
  { name: 'zz_admin_c2', isAdmin: 1, company: 2, branch: null },
  { name: 'zz_branch_nobranch', isAdmin: 0, company: 1, branch: null },
  { name: 'zz_branch_c0', isAdmin: 0, company: 0, branch: 1 },
];

(async () => {
  const pool = mysql.createPool({ ...mysqlBaseOptions, database: mysqlDatabase });
  const mode = process.argv[2];
  if (mode === 'remove') {
    const [rows] = await pool.query<mysql.RowDataPacket[]>(`SELECT UserId FROM tblUser WHERE UserName LIKE 'zz\\_%'`);
    await pool.query(`DELETE FROM tblSupportTicketReply WHERE ticketID IN (SELECT ticketID FROM tblSupportTicket WHERE subject = 'scope test b2')`);
    await pool.query(`DELETE FROM tblSupportTicketAttachment WHERE ticketID IN (SELECT ticketID FROM tblSupportTicket WHERE subject = 'scope test b2')`);
    await pool.query(`DELETE FROM tblSupportTicket WHERE subject = 'scope test b2'`);
    await pool.query(`DELETE FROM tblDepartment WHERE department_name LIKE 'ZZ%'`);
    for (const r of rows) {
      await pool.query('DELETE FROM tblUserOfficialDetails WHERE userID = ?', [r.UserId]);
      await pool.query('DELETE FROM tblUserPassword WHERE UserId = ?', [r.UserId]);
      await pool.query('DELETE FROM tblToken WHERE UserId = ?', [r.UserId]);
      await pool.query('DELETE FROM tblUser WHERE UserId = ?', [r.UserId]);
    }
    await pool.query(`DELETE FROM tblLoginHistory WHERE user_name LIKE 'zz\\_%'`);
    console.log('removed', rows.length);
  } else {
    const hash = await bcrypt.hash('Test@1234', 10);
    for (const u of USERS) {
      const [res] = await pool.query<mysql.ResultSetHeader>(
        `INSERT INTO tblUser (UserName, Email, FullName, Role, IsActive, branchID, companyId, isAdmin)
         VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
        [u.name, `${u.name}@test.local`, u.name, u.isAdmin ? 'Admin' : 'Employee', u.branch, u.company, u.isAdmin]
      );
      await pool.query('INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)', [res.insertId, hash]);
    }
    console.log('created', USERS.length);
  }
  await pool.end();
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
