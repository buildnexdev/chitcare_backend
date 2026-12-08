import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();

const tableExistsCache = new Map<string, boolean>();

const tableExists = async (tableName: string): Promise<boolean> => {
  const cached = tableExistsCache.get(tableName);
  if (cached !== undefined) return cached;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT 1 AS ok
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = ?
       LIMIT 1`,
      [tableName]
    );
    const exists = rows.length > 0;
    tableExistsCache.set(tableName, exists);
    return exists;
  } catch {
    tableExistsCache.set(tableName, false);
    return false;
  }
};

const countOrZero = async (sql: string, params: Array<string | number> = []) => {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(sql, params);
    return Number(rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
};

router.use(requireAuthentication);

router.get(
  '/lookups/financial-year',
  asyncHandler(async (_request, response) => {
    if (!(await tableExists('tblFinancialYear'))) {
      sendSuccess(response, null);
      return;
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, start_date, end_date, status
       FROM tblFinancialYear
       WHERE status = 'Active'
       ORDER BY start_date DESC, financial_year_id DESC
       LIMIT 1`
    );

    const row = rows[0];
    if (!row) {
      sendSuccess(response, null);
      return;
    }

    sendSuccess(response, {
      financialYearId: Number(row.financial_year_id),
      yearCode: row.year_code ?? null,
      yearName: row.year_name ?? null,
      startDate: row.start_date ? String(row.start_date).slice(0, 10) : null,
      endDate: row.end_date ? String(row.end_date).slice(0, 10) : null,
      status: row.status ?? null,
    });
  })
);

router.get(
  '/',
  asyncHandler(async (_request, response) => {
    const hasAgent = await tableExists('tblAgent');
    const hasReceipt = await tableExists('tblReceipt');
    const hasLoginHistory = await tableExists('tblLoginHistory');
    const hasStatusHistory = await tableExists('tblChitGroupStatusHistory');
    const hasPso = await tableExists('tblPso');
    const hasCommencement = await tableExists('tblGroupCommencement');
    const hasGroupMember = await tableExists('tblChitGroupMember');

    // Members: prefer Active status (tblMember.status defaults to Active in member.routes)
    const totalMembers = await countOrZero(
      `SELECT COUNT(*) AS total FROM tblMember WHERE status = 'Active'`
    );

    const activeChitGroups = await countOrZero(
      `SELECT COUNT(*) AS total FROM tblChitGroup WHERE group_status = 'Active'`
    );
    const totalChitGroups = await countOrZero(`SELECT COUNT(*) AS total FROM tblChitGroup`);
    const totalBranches = await countOrZero(`SELECT COUNT(*) AS total FROM tblBranch`);
    const totalAgents = hasAgent
      ? await countOrZero(`SELECT COUNT(*) AS total FROM tblAgent`)
      : 0;

    const pendingPso = hasPso
      ? await countOrZero(`SELECT COUNT(*) AS total FROM tblPso WHERE pso_status = 'Pending'`)
      : 0;
    const pendingCommencements = hasCommencement
      ? await countOrZero(
          `SELECT COUNT(*) AS total FROM tblGroupCommencement WHERE status = 'Pending'`
        )
      : 0;
    const pendingSubscribers = hasGroupMember
      ? await countOrZero(
          `SELECT COUNT(*) AS total FROM tblChitGroupMember WHERE approval_status = 'Pending'`
        )
      : 0;
    const pendingApprovals = pendingPso + pendingCommencements + pendingSubscribers;

    // todayAuctions: no dedicated auction event/transaction table for daily auction runs yet
    // (only tblChitGroupAuction config exists). Keep honest empty until auction schedule posting lands.
    const todayAuctions = 0;

    // Collection KPIs from tblReceipt when available.
    let todayCollection = 0;
    let thisMonthCollection = 0;
    let lastMonthCollection = 0;
    let totalCollection = 0;
    let monthlyTrend: Array<{ month: string; label: string; amount: number }> = [];
    if (hasReceipt) {
      try {
        const [receiptRows] = await pool.query<RowDataPacket[]>(
          `SELECT
             COALESCE(SUM(CASE WHEN DATE(receipt_date) = CURDATE() THEN receipt_amount ELSE 0 END), 0) AS today_total,
             COALESCE(SUM(CASE
               WHEN receipt_date >= DATE_FORMAT(CURDATE(), '%Y-%m-01')
                AND receipt_date < DATE_ADD(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 1 MONTH)
               THEN receipt_amount ELSE 0 END), 0) AS month_total,
             COALESCE(SUM(CASE
               WHEN receipt_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 1 MONTH), '%Y-%m-01')
                AND receipt_date < DATE_FORMAT(CURDATE(), '%Y-%m-01')
               THEN receipt_amount ELSE 0 END), 0) AS last_month_total,
             COALESCE(SUM(receipt_amount), 0) AS grand_total
           FROM tblReceipt
           WHERE status = 'Active' OR status IS NULL`
        );
        todayCollection = Number(receiptRows[0]?.today_total ?? 0);
        thisMonthCollection = Number(receiptRows[0]?.month_total ?? 0);
        lastMonthCollection = Number(receiptRows[0]?.last_month_total ?? 0);
        totalCollection = Number(receiptRows[0]?.grand_total ?? 0);
      } catch {
        todayCollection = 0;
        thisMonthCollection = 0;
        lastMonthCollection = 0;
        totalCollection = 0;
      }

      try {
        const [trendRows] = await pool.query<RowDataPacket[]>(
          `SELECT DATE_FORMAT(receipt_date, '%Y-%m') AS month_key,
                  DATE_FORMAT(receipt_date, '%b %Y') AS month_label,
                  COALESCE(SUM(receipt_amount), 0) AS amount
           FROM tblReceipt
           WHERE (status = 'Active' OR status IS NULL)
             AND receipt_date >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL 5 MONTH), '%Y-%m-01')
           GROUP BY DATE_FORMAT(receipt_date, '%Y-%m'), DATE_FORMAT(receipt_date, '%b %Y')
           ORDER BY month_key ASC`
        );
        monthlyTrend = trendRows.map((row) => ({
          month: String(row.month_key ?? ''),
          label: String(row.month_label ?? row.month_key ?? ''),
          amount: Number(row.amount ?? 0),
        }));
      } catch {
        monthlyTrend = [];
      }
    }
    const totalOutstanding = 0;

    type ActivityItem = {
      id: string;
      type: string;
      title: string;
      detail: string | null;
      occurredAt: string | null;
    };
    const activities: ActivityItem[] = [];

    if (hasLoginHistory) {
      try {
        const [loginRows] = await pool.query<RowDataPacket[]>(
          `SELECT login_history_id, user_name, login_status, login_at, ip_address
           FROM tblLoginHistory
           ORDER BY login_at DESC
           LIMIT 10`
        );
        for (const row of loginRows) {
          activities.push({
            id: `login-${row.login_history_id}`,
            type: 'login',
            title: `${row.user_name ?? 'User'} logged in`,
            detail: [row.login_status, row.ip_address].filter(Boolean).join(' · ') || null,
            occurredAt: row.login_at ? String(row.login_at) : null,
          });
        }
      } catch {
        // ignore and fall through to other sources
      }
    }

    if (activities.length < 10 && hasStatusHistory) {
      try {
        const [statusRows] = await pool.query<RowDataPacket[]>(
          `SELECT h.history_id, h.group_id, h.from_status, h.to_status, h.remarks, h.changed_at,
                  g.group_code, g.group_name
           FROM tblChitGroupStatusHistory h
           LEFT JOIN tblChitGroup g ON g.group_id = h.group_id
           ORDER BY h.changed_at DESC, h.history_id DESC
           LIMIT ?`,
          [10 - activities.length]
        );
        for (const row of statusRows) {
          const label = row.group_code || row.group_name || `Group #${row.group_id}`;
          activities.push({
            id: `status-${row.history_id}`,
            type: 'group-status',
            title: `${label}: ${row.from_status ?? '—'} → ${row.to_status ?? '—'}`,
            detail: row.remarks ? String(row.remarks) : null,
            occurredAt: row.changed_at ? String(row.changed_at) : null,
          });
        }
      } catch {
        // ignore
      }
    }

    if (activities.length < 10) {
      try {
        const [groupRows] = await pool.query<RowDataPacket[]>(
          `SELECT group_id, group_code, group_name, group_status, updated_at, created_at
           FROM tblChitGroup
           ORDER BY COALESCE(updated_at, created_at) DESC
           LIMIT ?`,
          [10 - activities.length]
        );
        for (const row of groupRows) {
          activities.push({
            id: `group-${row.group_id}`,
            type: 'group',
            title: `${row.group_code ?? row.group_name ?? `Group #${row.group_id}`} updated`,
            detail: row.group_status ? `Status: ${row.group_status}` : null,
            occurredAt: row.updated_at
              ? String(row.updated_at)
              : row.created_at
                ? String(row.created_at)
                : null,
          });
        }
      } catch {
        // ignore
      }
    }

    activities.sort((a, b) => {
      const ta = a.occurredAt ? Date.parse(a.occurredAt) : 0;
      const tb = b.occurredAt ? Date.parse(b.occurredAt) : 0;
      return tb - ta;
    });
    const recentActivities = activities.slice(0, 10);

    let branchSummary: Array<{
      branchId: number;
      branchCode: string | null;
      branchName: string;
      memberCount: number;
      groupCount: number;
    }> = [];
    try {
      const [branchRows] = await pool.query<RowDataPacket[]>(
        `SELECT b.branchID AS branch_id,
                b.branchCode AS branch_code,
                b.branchName AS branch_name,
                (SELECT COUNT(*) FROM tblMember m
                  WHERE m.branch_id = b.branchID AND m.status = 'Active') AS member_count,
                (SELECT COUNT(*) FROM tblChitGroup g
                  WHERE g.branch_id = b.branchID) AS group_count
         FROM tblBranch b
         ORDER BY b.branchName ASC`
      );
      branchSummary = branchRows.map((row) => ({
        branchId: Number(row.branch_id),
        branchCode: row.branch_code ?? null,
        branchName: row.branch_name ?? `Branch ${row.branch_id}`,
        memberCount: Number(row.member_count ?? 0),
        groupCount: Number(row.group_count ?? 0),
      }));
    } catch {
      branchSummary = [];
    }

    let groupsByStatus: Array<{ status: string; count: number }> = [];
    try {
      const [statusRows] = await pool.query<RowDataPacket[]>(
        `SELECT COALESCE(group_status, 'Unknown') AS status, COUNT(*) AS count
         FROM tblChitGroup
         GROUP BY group_status
         ORDER BY count DESC, status ASC`
      );
      groupsByStatus = statusRows.map((row) => ({
        status: String(row.status ?? 'Unknown'),
        count: Number(row.count ?? 0),
      }));
    } catch {
      groupsByStatus = [];
    }

    sendSuccess(response, {
      totalMembers,
      activeChitGroups,
      totalChitGroups,
      totalBranches,
      totalAgents,
      pendingApprovals,
      todayAuctions,
      todayCollection,
      thisMonthCollection,
      lastMonthCollection,
      totalCollection,
      totalOutstanding,
      monthlyTrend,
      recentActivities,
      branchSummary,
      groupsByStatus,
    });
  })
);

export default router;
