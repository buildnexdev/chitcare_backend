/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the suit file preview helper for the suite file.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';

/*
 * This function is used to define the memberAddressSubquery type.
*/
export const memberAddressSubquery = (sfAlias = 'sf') => `
  (
    SELECT CONCAT_WS(', ',
      NULLIF(TRIM(ma.address_line1), ''),
      NULLIF(TRIM(ma.address_line2), ''),
      NULLIF(TRIM(ma.city), ''),
      NULLIF(TRIM(ma.district), ''),
      NULLIF(TRIM(ma.state), ''),
      NULLIF(TRIM(ma.pincode), '')
    )
    FROM tblMemberAddress ma
    WHERE ma.member_id = ${sfAlias}.member_id
    ORDER BY CASE
      WHEN LOWER(ma.address_type) = 'current' THEN 1
      WHEN LOWER(ma.address_type) = 'residential' THEN 2
      ELSE 3
    END, ma.address_id ASC
    LIMIT 1
  )
`;

/*
 * This function is used to define the ResolvedSuitFile type.
*/
export type ResolvedSuitFile = {
  suitFileId: number;
  suitFileNo: string;
  subscriberName: string | null;
  chitReference: string | null;
  memberAddress: string | null;
  sfDate: string | null;
  sfAmount: number;
  memberId: number | null;
  chitGroupId: number | null;
};

/*
 * This function is used to define the buildChitReference type.
*/
export const buildChitReference = (groupCode: unknown, chitNumber: unknown) => {
  const group = groupCode ? String(groupCode) : '';
  const chit = chitNumber ? String(chitNumber) : '';
  return group && chit ? `${group} - ${chit}` : group || chit || null;
};

/*
 * This function is used to define the resolveSuitFileByBranchAndNo type.
*/
export async function resolveSuitFileByBranchAndNo(
  branchId: number,
  suitFileNo: string
): Promise<ResolvedSuitFile | null> {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT sf.suit_file_id, sf.suit_file_code, sf.suit_number, sf.subscriber_name, sf.suit_file_date,
            sf.claim_amount, sf.member_id, sf.chit_number, sf.chit_group_id,
            g.group_code,
            ${memberAddressSubquery('sf')} AS member_address
     FROM tblSuitFile sf
     LEFT JOIN tblChitGroup g ON g.group_id = sf.chit_group_id
     WHERE sf.branch_id = ? AND sf.status = 'Active'
       AND (sf.suit_file_code = ? OR sf.suit_number = ?)
     LIMIT 1`,
    [branchId, suitFileNo, suitFileNo]
  );
  const row = rows[0];
  if (!row) return null;

  return {
    suitFileId: Number(row.suit_file_id),
    suitFileNo: row.suit_file_code ? String(row.suit_file_code) : suitFileNo,
    subscriberName: row.subscriber_name ? String(row.subscriber_name) : null,
    chitReference: buildChitReference(row.group_code, row.chit_number),
    memberAddress: row.member_address ? String(row.member_address) : null,
    sfDate: row.suit_file_date ? String(row.suit_file_date).slice(0, 10) : null,
    sfAmount: Number(row.claim_amount ?? 0),
    memberId: row.member_id != null ? Number(row.member_id) : null,
    chitGroupId: row.chit_group_id != null ? Number(row.chit_group_id) : null,
  };
}

/*
 * This function is used to define the LatestDecreeSnapshot type.
*/
export type LatestDecreeSnapshot = {
  decreeDate: string | null;
  decreeAmt: number;
  decreeCost: number;
  interestAmt: number;
  decreeAmountInfo: string | null;
  totalInterest: number;
  noOfDays: number;
  intAsOnDecree: number;
};

/*
 * This function is used to define the fetchLatestActiveDecree type.
*/
export async function fetchLatestActiveDecree(
  suitFileId: number
): Promise<LatestDecreeSnapshot | null> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT decree_date, decree_amount, decree_cost, interest_amount,
              interest_before, interest_after, no_of_days
       FROM tblSuitFileDecree
       WHERE suit_file_id = ? AND status = 'Active'
       ORDER BY decree_id DESC
       LIMIT 1`,
      [suitFileId]
    );
    const row = rows[0];
    if (!row) return null;
    const interestAmt = Number(row.interest_amount ?? 0);
    return {
      decreeDate: row.decree_date ? String(row.decree_date).slice(0, 10) : null,
      decreeAmt: Number(row.decree_amount ?? 0),
      decreeCost: Number(row.decree_cost ?? 0),
      interestAmt,
      decreeAmountInfo: null,
      totalInterest:
        Math.round((Number(row.interest_before ?? 0) + Number(row.interest_after ?? 0)) * 100) / 100 ||
        interestAmt,
      noOfDays: Number(row.no_of_days ?? 0),
      intAsOnDecree: Number(row.interest_before ?? 0) || interestAmt,
    };
  } catch {
    return null;
  }
}

/*
 * This function is used to define the fetchLatestActiveEpDeclaration type.
*/
export async function fetchLatestActiveEpDeclaration(
  branchId: number,
  suitFileId: number
): Promise<RowDataPacket | null> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT ep_no, ep_date, total_ep_claim, total_amt, balance, interest_amt, total_interest
       FROM tblSuitFileEpDeclaration
       WHERE branch_id = ? AND suit_file_id = ? AND status = 'Active'
       ORDER BY ep_id DESC
       LIMIT 1`,
      [branchId, suitFileId]
    );
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

/*
 * This function is used to define the countActiveEpFilings type.
*/
export async function countActiveEpFilings(suitFileId: number): Promise<number> {
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblSuitFileEpDeclaration
       WHERE suit_file_id = ? AND status = 'Active'`,
      [suitFileId]
    );
    return Number(rows[0]?.total ?? 0);
  } catch {
    return 0;
  }
}

/*
 * This function is used to define the JdrChecklistItem type.
*/
export type JdrChecklistItem = { id: number; name: string; selected: boolean };

/*
 * This function is used to define the fetchGuarantorJdrs type.
*/
export async function fetchGuarantorJdrs(
  memberId: number | null,
  chitGroupId: number | null
): Promise<JdrChecklistItem[]> {
  if (!memberId || !chitGroupId) return [];
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT g.guarantor_id, g.guarantor_name
       FROM tblGuarantorMemberMapping m
       INNER JOIN tblGuarantor g ON g.guarantor_id = m.guarantor_id
       WHERE m.member_id = ? AND m.chit_group_id = ?
         AND g.guarantor_status = 'Active'
       ORDER BY g.guarantor_name ASC`,
      [memberId, chitGroupId]
    );
    return rows.map((row) => ({
      id: Number(row.guarantor_id),
      name: String(row.guarantor_name ?? ''),
      selected: false,
    }));
  } catch {
    return [];
  }
}