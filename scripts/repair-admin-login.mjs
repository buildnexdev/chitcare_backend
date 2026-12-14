/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the repair admin login.
 */
import mysql from 'mysql2/promise';
import bcrypt from 'bcryptjs';

const pool = await mysql.createPool({
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || 'root',
  database: process.env.DB_NAME || 'chitcare_db',
});

try {
  const [users] = await pool.query(
    `SELECT UserId FROM tblUser WHERE UserName = 'admin' LIMIT 1`
  );
  let userId = Number(users[0]?.UserId ?? 0);

  if (!userId) {
    const [result] = await pool.query(
      `INSERT INTO tblUser (UserName, Email, FullName, PhoneNumber, Role, IsActive, firstName, lastName, emailID)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      ['admin', 'admin@chit.local', 'Chit Admin', '9876543210', 'Admin', 'Chit', 'Admin', 'admin@chit.local']
    );
    userId = Number(result.insertId);
    console.log('Created admin user', userId);
  } else {
    await pool.query(`UPDATE tblUser SET IsActive = 1 WHERE UserId = ?`, [userId]);
  }

  const hash = await bcrypt.hash('admin123', 10);
  await pool.query(`UPDATE tblUserPassword SET IsCurrent = 0 WHERE UserId = ? AND IsCurrent = 1`, [
    userId,
  ]);
  await pool.query(
    `INSERT INTO tblUserPassword (UserId, PasswordHash, IsCurrent) VALUES (?, ?, 1)`,
    [userId, hash]
  );
  console.log('Admin password reset to admin123');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
