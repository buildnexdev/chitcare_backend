/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the member transfer routes for the member transfers.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';
import { stampUniqueCode } from '../../shared/uniqueCode';

const router = Router();

/*
 * This function is used to define the memberNameExpr type.
*/
const memberNameExpr = (alias: string) =>
  `COALESCE(NULLIF(TRIM(${alias}.member_name), ''), CONCAT('Member #', ${alias}.member_id))`;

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
 * This function is used to define the bool01 type.
*/
const bool01 = (value: unknown) =>
  value === true || value === 1 || value === '1' || value === 'true' ? 1 : 0;

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => ({
  transferId: Number(row.transfer_id),
  branchId: Number(row.branch_id),
  branchName: row.branch_name ?? null,
  groupId: Number(row.group_id),
  groupCode: row.group_code ?? null,
  groupName: row.group_name ?? null,
  groupMemberId: row.group_member_id != null ? Number(row.group_member_id) : null,
  ticketNumber: row.ticket_number ?? null,
  transferDate: row.transfer_date ? String(row.transfer_date).slice(0, 10) : null,
  transferorName: row.transferor_name ?? '',
  transfereeName: row.transferee_name ?? '',
  transfereeMemberId: row.transferee_member_id != null ? Number(row.transferee_member_id) : null,
  businessAgent: row.business_agent ?? null,
  collectionAgent: row.collection_agent ?? null,
  authorizedBy: row.authorized_by ?? null,
  reasons: row.reasons ?? null,
  addressCorr: (row.address_corr as 'Home' | 'Office') || 'Home',
  enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
  transferorAddress: row.transferor_address ?? null,
  transfereeAddress: row.transferee_address ?? null,
  nomineeName: row.nominee_name ?? null,
  nomineeRelation: row.nominee_relation ?? null,
  nomineeAge: row.nominee_age != null ? Number(row.nominee_age) : null,
  fillSubscriberAddress: Boolean(row.fill_subscriber_address),
  nomineeDoorNo: row.nominee_door_no ?? null,
  nomineeStreet: row.nominee_street ?? null,
  nomineeAddress: row.nominee_address ?? null,
  nomineePhone: row.nominee_phone ?? null,
  nomineeCity: row.nominee_city ?? null,
  nomineeDistrict: row.nominee_district ?? null,
  nomineeState: row.nominee_state ?? null,
  nomineeCountry: row.nominee_country ?? null,
  nomineePincode: row.nominee_pincode ?? null,
  status: (row.status as 'Active' | 'Cancelled') || 'Active',
  createdAt: row.created_at ?? null,
  updatedAt: row.updated_at ?? null,
});

const SELECT_SQL = `
  SELECT t.*,
         b.branchName AS branch_name,
         g.group_code,
         g.group_name
  FROM tblMemberTransfer t
  LEFT JOIN tblBranch b ON b.branchID = t.branch_id
  LEFT JOIN tblChitGroup g ON g.group_id = t.group_id
`;

/*
 * This function is used to define the buildTransferorPreview type.
*/
async function buildTransferorPreview(groupId: number, ticketNumber: string) {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT gm.group_member_id, gm.ticket_number, gm.enrollment_date, gm.member_id,
            ${memberNameExpr('m')} AS transferor_name, g.branch_id,
            (
              SELECT CONCAT_WS(', ',
                NULLIF(TRIM(ma.address_line1), ''),
                NULLIF(TRIM(ma.address_line2), ''),
                NULLIF(TRIM(ma.city), ''),
                NULLIF(TRIM(ma.district), ''),
                NULLIF(TRIM(ma.state), ''),
                NULLIF(TRIM(ma.pincode), '')
              )
              FROM tblMemberAddress ma WHERE ma.member_id = m.member_id
              ORDER BY CASE
                WHEN LOWER(ma.address_type) = 'current' THEN 1
                WHEN LOWER(ma.address_type) = 'residential' THEN 2
                ELSE 3
              END, ma.address_id ASC LIMIT 1
            ) AS transferor_address
     FROM tblChitGroupMember gm
     INNER JOIN tblMember m ON m.member_id = gm.member_id
     INNER JOIN tblChitGroup g ON g.group_id = gm.group_id
     WHERE gm.group_id = ? AND gm.ticket_number = ?
     LIMIT 1`,
    [groupId, ticketNumber]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    branchId: Number(row.branch_id),
    groupMemberId: Number(row.group_member_id),
    memberId: Number(row.member_id),
    ticketNumber: row.ticket_number ?? ticketNumber,
    transferorName: row.transferor_name ?? '',
    enrollmentDate: row.enrollment_date ? String(row.enrollment_date).slice(0, 10) : null,
    transferorAddress: row.transferor_address ?? null,
  };
}

/*
 * This function is used to define the resolveTransferee type.
*/
async function resolveTransferee(name: string | null) {
  if (!name) return { memberId: null as number | null, address: null as string | null };
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT m.member_id,
            (
              SELECT CONCAT_WS(', ',
                NULLIF(TRIM(ma.address_line1), ''),
                NULLIF(TRIM(ma.address_line2), ''),
                NULLIF(TRIM(ma.city), ''),
                NULLIF(TRIM(ma.district), ''),
                NULLIF(TRIM(ma.state), ''),
                NULLIF(TRIM(ma.pincode), '')
              )
              FROM tblMemberAddress ma WHERE ma.member_id = m.member_id
              ORDER BY ma.address_id ASC LIMIT 1
            ) AS address
     FROM tblMember m
     WHERE LOWER(TRIM(m.member_name)) = LOWER(?)
     LIMIT 1`,
    [name]
  );
  if (!rows[0]) return { memberId: null, address: null };
  return {
    memberId: Number(rows[0].member_id),
    address: rows[0].address ?? null,
  };
}

router.use(requireAuthentication);

router.get(
  '/preview',
  asyncHandler(async (request, response) => {
    const groupId = intOrNull(request.query.groupId);
    const ticketNumber = emptyToNull(request.query.ticketNumber);
    if (!groupId || !ticketNumber) throw AppError.validation('groupId and ticketNumber are required.');
    const preview = await buildTransferorPreview(groupId, ticketNumber);
    if (!preview) throw AppError.notFound('Transferor not found for group/ticket.');
    sendSuccess(response, preview);
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const page = Math.max(1, Number(request.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize) || 25));
    const offset = (page - 1) * pageSize;
    const branchId = intOrNull(request.query.branchId);
    const groupId = intOrNull(request.query.groupId);
    const dateFrom = emptyToNull(request.query.dateFrom);
    const dateTo = emptyToNull(request.query.dateTo);
    const filters: string[] = [`t.status = 'Active'`];
    const params: Array<string | number> = [];
    if (branchId) {
      filters.push('t.branch_id = ?');
      params.push(branchId);
    }
    if (groupId) {
      filters.push('t.group_id = ?');
      params.push(groupId);
    }
    if (dateFrom) {
      filters.push('t.transfer_date >= ?');
      params.push(dateFrom);
    }
    if (dateTo) {
      filters.push('t.transfer_date <= ?');
      params.push(dateTo);
    }
    const where = `WHERE ${filters.join(' AND ')}`;
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblMemberTransfer t ${where}`,
      params
    );
    const total = Number(countRows[0]?.total ?? 0);
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} ${where}
       ORDER BY t.transfer_date DESC, t.transfer_id DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );
    const data = rows.map(mapRow);
    if (!data.length) {
      sendNoData(response, { data, page, pageSize, total }, 'No member transfers found');
      return;
    }
    sendSuccess(response, { data, page, pageSize, total });
  })
);

router.get(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid transfer id.');
    const [rows] = await pool.query<RowDataPacket[]>(
      `${SELECT_SQL} WHERE t.transfer_id = ? LIMIT 1`,
      [id]
    );
    if (!rows[0]) throw AppError.notFound('Member transfer not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const branchId = intOrNull(body.branchId);
    const groupId = intOrNull(body.groupId);
    const ticketNumber = emptyToNull(body.ticketNumber);
    const transferDate = emptyToNull(body.transferDate);
    const transfereeName = emptyToNull(body.transfereeName);
    if (!branchId) throw AppError.validation('Branch is required.');
    if (!groupId) throw AppError.validation('Group is required.');
    if (!ticketNumber) throw AppError.validation('Ticket is required.');
    if (!transferDate) throw AppError.validation('Transfer date is required.');
    if (!transfereeName) throw AppError.validation('Transfer To is required.');

    const preview = await buildTransferorPreview(groupId, ticketNumber);
    if (!preview) throw AppError.validation('Transferor not found for group/ticket.');
    const transferee = await resolveTransferee(transfereeName);

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblMemberTransfer (
         branch_id, group_id, group_member_id, ticket_number, transfer_date,
         transferor_name, transferee_name, transferee_member_id, business_agent,
         collection_agent, authorized_by, reasons, address_corr, enrollment_date,
         transferor_address, transferee_address, nominee_name, nominee_relation,
         nominee_age, fill_subscriber_address, nominee_door_no, nominee_street,
         nominee_address, nominee_phone, nominee_city, nominee_district,
         nominee_state, nominee_country, nominee_pincode, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`,
      [
        branchId,
        groupId,
        preview.groupMemberId,
        ticketNumber,
        transferDate,
        emptyToNull(body.transferorName) || preview.transferorName,
        transfereeName,
        transferee.memberId,
        emptyToNull(body.businessAgent),
        emptyToNull(body.collectionAgent),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.reasons),
        emptyToNull(body.addressCorr) === 'Office' ? 'Office' : 'Home',
        emptyToNull(body.enrollmentDate) || preview.enrollmentDate,
        emptyToNull(body.transferorAddress) || preview.transferorAddress,
        emptyToNull(body.transfereeAddress) || transferee.address,
        emptyToNull(body.nomineeName),
        emptyToNull(body.nomineeRelation),
        intOrNull(body.nomineeAge),
        bool01(body.fillSubscriberAddress),
        emptyToNull(body.nomineeDoorNo),
        emptyToNull(body.nomineeStreet),
        emptyToNull(body.nomineeAddress),
        emptyToNull(body.nomineePhone),
        emptyToNull(body.nomineeCity),
        emptyToNull(body.nomineeDistrict),
        emptyToNull(body.nomineeState),
        emptyToNull(body.nomineeCountry),
        emptyToNull(body.nomineePincode),
        intOrNull(body.createdBy),
      ]
    );

    if (transferee.memberId) {
      await pool.query(
        `UPDATE tblChitGroupMember SET member_id = ? WHERE group_member_id = ?`,
        [transferee.memberId, preview.groupMemberId]
      );
    }

    await stampUniqueCode('memberTransfer', Number(result.insertId));
    sendSuccess(response, { transferId: result.insertId }, 'Member Transferred successfully');
  })
);

router.put(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid transfer id.');
    const [existingRows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblMemberTransfer WHERE transfer_id = ? LIMIT 1`,
      [id]
    );
    const existing = existingRows[0];
    if (!existing) throw AppError.notFound('Member transfer not found.');
    if (existing.status === 'Cancelled') {
      throw AppError.validation('Cancelled transfer cannot be edited.');
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const transfereeName =
      body.transfereeName !== undefined
        ? emptyToNull(body.transfereeName)
        : existing.transferee_name;
    const transferee = await resolveTransferee(transfereeName);

    await pool.query(
      `UPDATE tblMemberTransfer SET
         transfer_date = ?, transferee_name = ?, transferee_member_id = ?,
         business_agent = ?, collection_agent = ?, authorized_by = ?, reasons = ?,
         address_corr = ?, transferor_address = ?, transferee_address = ?,
         nominee_name = ?, nominee_relation = ?, nominee_age = ?,
         fill_subscriber_address = ?, nominee_door_no = ?, nominee_street = ?,
         nominee_address = ?, nominee_phone = ?, nominee_city = ?,
         nominee_district = ?, nominee_state = ?, nominee_country = ?, nominee_pincode = ?
       WHERE transfer_id = ?`,
      [
        emptyToNull(body.transferDate) || String(existing.transfer_date).slice(0, 10),
        transfereeName,
        transferee.memberId ?? existing.transferee_member_id,
        emptyToNull(body.businessAgent),
        emptyToNull(body.collectionAgent),
        emptyToNull(body.authorizedBy),
        emptyToNull(body.reasons),
        emptyToNull(body.addressCorr) === 'Office' ? 'Office' : 'Home',
        emptyToNull(body.transferorAddress) ?? existing.transferor_address,
        emptyToNull(body.transfereeAddress) || transferee.address || existing.transferee_address,
        emptyToNull(body.nomineeName),
        emptyToNull(body.nomineeRelation),
        intOrNull(body.nomineeAge),
        body.fillSubscriberAddress !== undefined
          ? bool01(body.fillSubscriberAddress)
          : existing.fill_subscriber_address,
        emptyToNull(body.nomineeDoorNo),
        emptyToNull(body.nomineeStreet),
        emptyToNull(body.nomineeAddress),
        emptyToNull(body.nomineePhone),
        emptyToNull(body.nomineeCity),
        emptyToNull(body.nomineeDistrict),
        emptyToNull(body.nomineeState),
        emptyToNull(body.nomineeCountry),
        emptyToNull(body.nomineePincode),
        id,
      ]
    );
    sendSuccess(response, { transferId: id }, 'Member transfer updated successfully');
  })
);

router.delete(
  '/:id',
  asyncHandler(async (request, response) => {
    const id = Number(request.params.id);
    if (!Number.isInteger(id) || id < 1) throw AppError.invalid('Invalid transfer id.');
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblMemberTransfer SET status = 'Cancelled' WHERE transfer_id = ? AND status = 'Active'`,
      [id]
    );
    if (!result.affectedRows) throw AppError.notFound('Member transfer not found.');
    sendSuccess(response, { transferId: id, status: 'Cancelled' });
  })
);

export default router;
