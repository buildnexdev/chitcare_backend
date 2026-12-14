/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the scope schema for the shared access scope.
 */
import type { Pool, RowDataPacket } from 'mysql2/promise';
import { loadScopeMetadata } from './scopeMetadata';

const DEFAULT_COMPANY_ID = 1;

/*
 * This function is used to define the safe type.
*/
const safe = async (label: string, work: () => Promise<unknown>): Promise<void> => {
  try {
    await work();
  } catch (error) {
    console.warn(`[access-scope] ${label} skipped:`, (error as Error).message);
  }
};

/*
  One-time / idempotent preparation for company + branch isolation:
   - tblUser.isAdmin (1 = company admin, 0 = branch user)
   - every legacy row without a company is attached to the default company
   - branch columns of a few primary tables are back-filled from the owning user
*/
export async function ensureAccessScopeSchema(pool: Pool, database: string): Promise<void> {
  const [adminCol] = await pool.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS count FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'tblUser' AND LOWER(COLUMN_NAME) = 'isadmin'`,
    [database]
  );
  const firstRun = Number(adminCol[0]?.count ?? 0) === 0;
  if (firstRun) {
    await safe('tblUser.isAdmin', async () => {
      await pool.query('ALTER TABLE `tblUser` ADD COLUMN `isAdmin` TINYINT(1) NULL DEFAULT NULL');
    });
    await safe('isAdmin backfill', async () => {
      await pool.query(
        `UPDATE tblUser SET isAdmin = CASE WHEN LOWER(Role) IN ('admin', 'administrator', 'super admin', 'superadmin') THEN 1 ELSE 0 END
         WHERE isAdmin IS NULL`
      );
    });
  }

  // Company master: tblCompanySettings.company_setting_id IS the company id used by tblUser.companyId everywhere.
  await safe('company master', async () => {
    await pool.query(
      `INSERT INTO tblCompanySettings (company_setting_id, company_name, company_short_name, company_code, companyId)
       SELECT ?, 'Chit Solution', 'Chit Solution', 'COMP-001', ? FROM DUAL
       WHERE NOT EXISTS (SELECT 1 FROM tblCompanySettings WHERE company_setting_id = ?)`,
      [DEFAULT_COMPANY_ID, DEFAULT_COMPANY_ID, DEFAULT_COMPANY_ID]
    );
    await pool.query(
      `UPDATE tblCompanySettings SET companyId = company_setting_id, updated_at = updated_at
       WHERE companyId IS NULL OR companyId <> company_setting_id`
    );
  });

  // Master data of the default company.
  await safe('tblBranch.companyId', async () => {
    await pool.query('UPDATE tblBranch SET companyId = ? WHERE companyId IS NULL', [DEFAULT_COMPANY_ID]);
  });
  if (firstRun) {
    await safe('tblUser.companyId', async () => {
      await pool.query('UPDATE tblUser SET companyId = ? WHERE companyId IS NULL', [DEFAULT_COMPANY_ID]);
    });
  }

  // Attach legacy rows (companyId NULL) of every other company-scoped table to the default company.
  const [tables] = await pool.query<RowDataPacket[]>(
    `SELECT c.TABLE_NAME AS tableName, c.COLUMN_NAME AS columnName
     FROM information_schema.COLUMNS c
     JOIN information_schema.TABLES t
       ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME AND t.TABLE_TYPE = 'BASE TABLE'
     WHERE c.TABLE_SCHEMA = ? AND LOWER(c.COLUMN_NAME) = 'companyid'`,
    [database]
  );
  const [onUpdate] = await pool.query<RowDataPacket[]>(
    `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = ? AND LOWER(EXTRA) LIKE '%on update%'`,
    [database]
  );
  const keepStamp = new Map<string, string[]>();
  for (const row of onUpdate) {
    const key = String(row.tableName).toLowerCase();
    keepStamp.set(key, [...(keepStamp.get(key) ?? []), String(row.columnName)]);
  }
  for (const row of tables) {
    const table = String(row.tableName);
    const key = table.toLowerCase();
    if (key === 'tbluser' || key === 'tblbranch' || key === 'tblpermission' || key === 'tbltoken') continue;
    const stamps = (keepStamp.get(key) ?? []).map((col) => `, \`${col}\` = \`${col}\``).join('');
    await safe(`${table}.companyId`, async () => {
      await pool.query(
        `UPDATE \`${table}\` SET \`${row.columnName}\` = ?${stamps} WHERE \`${row.columnName}\` IS NULL`,
        [DEFAULT_COMPANY_ID]
      );
    });
  }

  // Branch back-fill for primary tables that only carry the standard camelCase branchId column.
  await safe('attendance branch', async () => {
    await pool.query(
      `UPDATE tblEmployeeAttendance a JOIN tblUser u ON u.UserId = a.userID
       SET a.branchId = u.branchID, a.updatedAt = a.updatedAt WHERE a.branchId IS NULL AND u.branchID IS NOT NULL`
    );
  });
  await safe('leave branch', async () => {
    await pool.query(
      `UPDATE tblLeaveApplication a JOIN tblUser u ON u.UserId = a.userID
       SET a.branchId = u.branchID, a.updatedAt = a.updatedAt WHERE a.branchId IS NULL AND u.branchID IS NOT NULL`
    );
  });
  await safe('ticket branch', async () => {
    await pool.query(
      `UPDATE tblSupportTicket a JOIN tblUser u ON u.UserId = a.raisedBy
       SET a.branchId = u.branchID, a.updatedAt = a.updatedAt WHERE a.branchId IS NULL AND u.branchID IS NOT NULL`
    );
    await pool.query(
      `UPDATE tblSupportTicketReply r JOIN tblSupportTicket t ON t.ticketID = r.ticketID
       SET r.branchId = t.branchId, r.updatedAt = r.updatedAt WHERE r.branchId IS NULL AND t.branchId IS NOT NULL`
    );
  });
  await safe('receipt branch', async () => {
    await pool.query(
      `UPDATE tblReceipt SET branch_id = collection_at_branch_id, updated_at = updated_at
       WHERE branch_id IS NULL AND collection_at_branch_id IS NOT NULL`
    );
  });

  await loadScopeMetadata(pool);
}
