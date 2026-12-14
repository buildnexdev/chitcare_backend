/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the dashboard overview routes.
 */
/*
  DESCRIPTION : Overall dashboard data for a date range (today / yesterday / week / month / custom).
*/
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();
router.use(requireAuthentication);

/*
 * This function is used to define the isoDate type.
*/
const isoDate = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/*
 * This function is used to define the dateOnly type.
*/
const dateOnly = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : null;

const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

/*
 * This function is used to define the rowsOf type.
*/
const rowsOf = async (sql: string, params: Array<string | number> = []) => {
  const [rows] = await pool.query<RowDataPacket[]>(sql, params);
  return rows;
};

/*
 * This function is used to define the num type.
*/
const num = (value: unknown) => Number(value ?? 0) || 0;

/*
 * This function is used to define the Bucket type.
*/
type Bucket = 'day' | 'week' | 'month';

/** Zero-filled chart buckets for the range. */
const buildBuckets = (from: string, to: string) => {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  const days = Math.max(0, Math.round((end.getTime() - start.getTime()) / 86400000));
  const bucket: Bucket = days <= 31 ? 'day' : days <= 180 ? 'week' : 'month';
  const keys: Array<{ key: string; label: string }> = [];
  const cursor = new Date(start);
  if (bucket === 'week') cursor.setDate(cursor.getDate() - ((cursor.getDay() + 6) % 7));
  if (bucket === 'month') cursor.setDate(1);
  while (cursor <= end && keys.length < 400) {
    if (bucket === 'month') {
      keys.push({
        key: isoDate(cursor).slice(0, 7),
        label: cursor.toLocaleString('en-IN', { month: 'short', year: '2-digit' }),
      });
      cursor.setMonth(cursor.getMonth() + 1);
    } else {
      keys.push({
        key: isoDate(cursor),
        label: cursor.toLocaleString('en-IN', { day: '2-digit', month: 'short' }),
      });
      cursor.setDate(cursor.getDate() + (bucket === 'week' ? 7 : 1));
    }
  }
  const keyExpr = (column: string) =>
    bucket === 'month'
      ? `DATE_FORMAT(${column}, '%Y-%m')`
      : bucket === 'week'
        ? `DATE_FORMAT(DATE_SUB(${column}, INTERVAL WEEKDAY(${column}) DAY), '%Y-%m-%d')`
        : `DATE_FORMAT(${column}, '%Y-%m-%d')`;
  return { bucket, keys, keyExpr, days: days + 1 };
};

const RECEIPT_ACTIVE = `(r.status = 'Active' OR r.status IS NULL)`;

router.get(
  '/overview',
  asyncHandler(async (request, response) => {
    const today = isoDate(new Date());
    let from = dateOnly(request.query.from) ?? today;
    let to = dateOnly(request.query.to) ?? today;
    if (from > to) [from, to] = [to, from];

    const { bucket, keys, keyExpr, days } = buildBuckets(from, to);
    const prevTo = isoDate(new Date(new Date(`${from}T00:00:00`).getTime() - 86400000));
    const prevFrom = isoDate(new Date(new Date(`${from}T00:00:00`).getTime() - days * 86400000));

    const inRange = (column: string) => `${column} >= ? AND ${column} < DATE_ADD(?, INTERVAL 1 DAY)`;
    const series = <T extends Record<string, number>>(
      rows: RowDataPacket[],
      map: (row: RowDataPacket) => T,
      empty: T
    ) => {
      const byKey = new Map(rows.map((row) => [String(row.k), map(row)]));
      return keys.map(({ key, label }) => ({ key, label, ...(byKey.get(key) ?? empty) }));
    };

    /* ---------- Row 2 : totals ---------- */
    const totals = await safe(async () => {
      const [m] = await rowsOf(`SELECT COUNT(*) total, SUM(status = 'Active') active FROM tblMember`);
      const [g] = await rowsOf(
        `SELECT COUNT(*) total, SUM(LOWER(group_status) IN ('active','running','commenced')) active FROM tblChitGroup`
      );
      const [b] = await rowsOf(`SELECT COUNT(*) total, SUM(isActive = 1 AND isPublish = 1) active FROM tblBranch`);
      const [a] = await rowsOf(
        `SELECT COUNT(*) total, SUM(LOWER(COALESCE(agent_status,'active')) = 'active') active FROM tblAgent WHERE isPublish = 1`
      );
      const [newM] = await rowsOf(
        `SELECT COUNT(*) total FROM tblMember WHERE ${inRange('COALESCE(registration_date, DATE(created_at))')}`,
        [from, to]
      );
      const [newG] = await rowsOf(`SELECT COUNT(*) total FROM tblChitGroup WHERE ${inRange('DATE(created_at)')}`, [from, to]);
      const [newA] = await rowsOf(
        `SELECT COUNT(*) total FROM tblAgent WHERE ${inRange('COALESCE(joining_date, DATE(created_at))')}`,
        [from, to]
      );
      return {
        members: { total: num(m?.total), active: num(m?.active), newInRange: num(newM?.total) },
        chits: { total: num(g?.total), active: num(g?.active), newInRange: num(newG?.total) },
        branches: { total: num(b?.total), active: num(b?.active) },
        agents: { total: num(a?.total), active: num(a?.active), newInRange: num(newA?.total) },
      };
    }, {
      members: { total: 0, active: 0, newInRange: 0 },
      chits: { total: 0, active: 0, newInRange: 0 },
      branches: { total: 0, active: 0 },
      agents: { total: 0, active: 0, newInRange: 0 },
    });

    /* ---------- Row 3 : collection & business ---------- */
    const collection = await safe(async () => {
      const [sum] = await rowsOf(
        `SELECT COALESCE(SUM(r.receipt_amount),0) amount, COUNT(*) receipts
         FROM tblReceipt r WHERE ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')}`,
        [from, to]
      );
      const [prev] = await rowsOf(
        `SELECT COALESCE(SUM(r.receipt_amount),0) amount
         FROM tblReceipt r WHERE ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')}`,
        [prevFrom, prevTo]
      );
      const trendRows = await rowsOf(
        `SELECT ${keyExpr('r.receipt_date')} k, COALESCE(SUM(r.receipt_amount),0) amount, COUNT(*) receipts
         FROM tblReceipt r WHERE ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')} GROUP BY k`,
        [from, to]
      );
      const modeRows = await rowsOf(
        `SELECT COALESCE(NULLIF(r.payment_mode,''), 'Other') label, COALESCE(SUM(r.receipt_amount),0) value
         FROM tblReceipt r WHERE ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')}
         GROUP BY label ORDER BY value DESC`,
        [from, to]
      );
      const typeRows = await rowsOf(
        `SELECT COALESCE(NULLIF(r.receipt_type,''), 'Other') label, COALESCE(SUM(r.receipt_amount),0) value
         FROM tblReceipt r WHERE ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')}
         GROUP BY label ORDER BY value DESC`,
        [from, to]
      );
      return {
        total: num(sum?.amount),
        receipts: num(sum?.receipts),
        previousTotal: num(prev?.amount),
        trend: series(trendRows, (row) => ({ amount: num(row.amount), receipts: num(row.receipts) }), {
          amount: 0,
          receipts: 0,
        }),
        byMode: modeRows.map((row) => ({ label: String(row.label), value: num(row.value) })),
        byType: typeRows.map((row) => ({ label: String(row.label), value: num(row.value) })),
      };
    }, { total: 0, receipts: 0, previousTotal: 0, trend: series([], () => ({ amount: 0, receipts: 0 }), { amount: 0, receipts: 0 }), byMode: [], byType: [] });

    const business = await safe(async () => {
      const [enr] = await rowsOf(
        `SELECT COUNT(*) total, COALESCE(SUM(subscription_amount),0) value
         FROM tblChitGroupMember WHERE ${inRange('COALESCE(enrollment_date, DATE(created_at))')}`,
        [from, to]
      );
      const [auc] = await rowsOf(
        `SELECT COUNT(*) total, COALESCE(SUM(chit_value),0) value
         FROM tblAuctionEntry WHERE ${inRange('auction_date')}`,
        [from, to]
      );
      const enrollRows = await rowsOf(
        `SELECT ${keyExpr('COALESCE(enrollment_date, DATE(created_at))')} k, COUNT(*) enrollments
         FROM tblChitGroupMember WHERE ${inRange('COALESCE(enrollment_date, DATE(created_at))')} GROUP BY k`,
        [from, to]
      );
      const auctionRows = await safe(
        () =>
          rowsOf(
            `SELECT ${keyExpr('auction_date')} k, COUNT(*) auctions
             FROM tblAuctionEntry WHERE ${inRange('auction_date')} GROUP BY k`,
            [from, to]
          ),
        [] as RowDataPacket[]
      );
      const memberRows = await rowsOf(
        `SELECT ${keyExpr('COALESCE(registration_date, DATE(created_at))')} k, COUNT(*) members
         FROM tblMember WHERE ${inRange('COALESCE(registration_date, DATE(created_at))')} GROUP BY k`,
        [from, to]
      );
      const enrollMap = new Map(enrollRows.map((row) => [String(row.k), num(row.enrollments)]));
      const auctionMap = new Map(auctionRows.map((row) => [String(row.k), num(row.auctions)]));
      const memberMap = new Map(memberRows.map((row) => [String(row.k), num(row.members)]));
      return {
        enrollments: num(enr?.total),
        enrollmentValue: num(enr?.value),
        auctions: num(auc?.total),
        auctionValue: num(auc?.value),
        series: keys.map(({ key, label }) => ({
          key,
          label,
          members: memberMap.get(key) ?? 0,
          enrollments: enrollMap.get(key) ?? 0,
          auctions: auctionMap.get(key) ?? 0,
        })),
      };
    }, { enrollments: 0, enrollmentValue: 0, auctions: 0, auctionValue: 0, series: [] as Array<{ key: string; label: string; members: number; enrollments: number; auctions: number }> });

    /* ---------- Row 4 : members & agents ---------- */
    const members = await safe(async () => {
      const status = await rowsOf(
        `SELECT COALESCE(NULLIF(status,''),'Unknown') label, COUNT(*) value FROM tblMember GROUP BY label ORDER BY value DESC`
      );
      const gender = await rowsOf(
        `SELECT COALESCE(NULLIF(gender,''),'Not set') label, COUNT(*) value FROM tblMember GROUP BY label ORDER BY value DESC`
      );
      const type = await rowsOf(
        `SELECT COALESCE(NULLIF(member_type,''),'Not set') label, COUNT(*) value FROM tblMember GROUP BY label ORDER BY value DESC`
      );
      const byBranch = await rowsOf(
        `SELECT COALESCE(b.branchName,'No branch') label, COUNT(*) value
         FROM tblMember m LEFT JOIN tblBranch b ON b.branchID = m.branch_id GROUP BY label ORDER BY value DESC LIMIT 8`
      );
      const map = (rows: RowDataPacket[]) => rows.map((row) => ({ label: String(row.label), value: num(row.value) }));
      return { byStatus: map(status), byGender: map(gender), byType: map(type), byBranch: map(byBranch) };
    }, { byStatus: [], byGender: [], byType: [], byBranch: [] } as Record<string, Array<{ label: string; value: number }>>);

    const agents = await safe(async () => {
      const status = await rowsOf(
        `SELECT COALESCE(NULLIF(agent_status,''),'Unknown') label, COUNT(*) value FROM tblAgent WHERE isPublish = 1 GROUP BY label ORDER BY value DESC`
      );
      const top = await rowsOf(
        `SELECT a.agent_name label, COALESCE(SUM(r.receipt_amount),0) value, COUNT(r.receipt_id) receipts
         FROM tblAgent a
         LEFT JOIN tblReceipt r ON r.collection_agent_id = a.agent_id AND ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')}
         WHERE a.isPublish = 1 GROUP BY a.agent_id, a.agent_name ORDER BY value DESC, a.agent_name LIMIT 8`,
        [from, to]
      );
      const memberLoad = await rowsOf(
        `SELECT a.agent_name label, COUNT(m.member_id) value
         FROM tblAgent a LEFT JOIN tblMember m ON m.agent_id = a.agent_id
         WHERE a.isPublish = 1 GROUP BY a.agent_id, a.agent_name ORDER BY value DESC, a.agent_name LIMIT 8`
      );
      return {
        byStatus: status.map((row) => ({ label: String(row.label), value: num(row.value) })),
        topCollection: top.map((row) => ({ label: String(row.label), value: num(row.value), receipts: num(row.receipts) })),
        memberLoad: memberLoad.map((row) => ({ label: String(row.label), value: num(row.value) })),
      };
    }, { byStatus: [], topCollection: [], memberLoad: [] } as {
      byStatus: Array<{ label: string; value: number }>;
      topCollection: Array<{ label: string; value: number; receipts: number }>;
      memberLoad: Array<{ label: string; value: number }>;
    });

    /* ---------- Row 5 : branches & staff ---------- */
    const branches = await safe(async () => {
      const rows = await rowsOf(
        `SELECT b.branchID id, b.branchName name,
           (SELECT COUNT(*) FROM tblMember m WHERE m.branch_id = b.branchID) members,
           (SELECT COUNT(*) FROM tblChitGroup g WHERE g.branch_id = b.branchID) chits,
           (SELECT COUNT(*) FROM tblAgent a WHERE a.branchId = b.branchID AND a.isPublish = 1) agents,
           (SELECT COUNT(*) FROM tblUserOfficialDetails o WHERE o.branchId = b.branchID AND o.isPublish = 1) staff,
           (SELECT COALESCE(SUM(r.receipt_amount),0) FROM tblReceipt r
              WHERE r.branch_id = b.branchID AND ${RECEIPT_ACTIVE} AND ${inRange('r.receipt_date')}) collection
         FROM tblBranch b ORDER BY b.branchName LIMIT 12`,
        [from, to]
      );
      return rows.map((row) => ({
        id: num(row.id),
        name: String(row.name),
        members: num(row.members),
        chits: num(row.chits),
        agents: num(row.agents),
        staff: num(row.staff),
        collection: num(row.collection),
      }));
    }, [] as Array<{ id: number; name: string; members: number; chits: number; agents: number; staff: number; collection: number }>);

    const staff = await safe(async () => {
      const [t] = await rowsOf(`SELECT COUNT(*) total FROM tblUserOfficialDetails WHERE isPublish = 1`);
      const [n] = await rowsOf(
        `SELECT COUNT(*) total FROM tblUserOfficialDetails WHERE isPublish = 1 AND ${inRange('joiningDate')}`,
        [from, to]
      );
      const dept = await rowsOf(
        `SELECT COALESCE(NULLIF(department,''),'Not set') label, COUNT(*) value
         FROM tblUserOfficialDetails WHERE isPublish = 1 GROUP BY label ORDER BY value DESC LIMIT 8`
      );
      const status = await rowsOf(
        `SELECT COALESCE(NULLIF(employeeStatus,''),'Unknown') label, COUNT(*) value
         FROM tblUserOfficialDetails WHERE isPublish = 1 GROUP BY label ORDER BY value DESC`
      );
      const designation = await rowsOf(
        `SELECT COALESCE(NULLIF(designation,''),'Not set') label, COUNT(*) value
         FROM tblUserOfficialDetails WHERE isPublish = 1 GROUP BY label ORDER BY value DESC LIMIT 8`
      );
      const attendance = await safe(
        () =>
          rowsOf(
            `SELECT COALESCE(NULLIF(status,''),'Unknown') label, COUNT(*) value
             FROM tblEmployeeAttendance WHERE ${inRange('attendanceDate')} GROUP BY label ORDER BY value DESC`,
            [from, to]
          ),
        [] as RowDataPacket[]
      );
      const map = (rows: RowDataPacket[]) => rows.map((row) => ({ label: String(row.label), value: num(row.value) }));
      return {
        total: num(t?.total),
        newInRange: num(n?.total),
        byDepartment: map(dept),
        byStatus: map(status),
        byDesignation: map(designation),
        attendance: map(attendance),
      };
    }, {
      total: 0,
      newInRange: 0,
      byDepartment: [],
      byStatus: [],
      byDesignation: [],
      attendance: [],
    } as Record<string, unknown>);

    sendSuccess(response, {
      range: { from, to, bucket, days, previousFrom: prevFrom, previousTo: prevTo },
      totals,
      collection,
      business,
      members,
      agents,
      branches,
      staff,
    });
  })
);

export default router;
