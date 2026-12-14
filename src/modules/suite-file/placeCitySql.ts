/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the place city sql for the suite file.
 */
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';

let placeCityTableAvailable: boolean | null = null;

/*
 * This function is used to define the hasPlaceCityTable type.
*/
export const hasPlaceCityTable = async () => {
  if (placeCityTableAvailable !== null) return placeCityTableAvailable;
  try {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT 1 AS ok
       FROM information_schema.tables
       WHERE table_schema = DATABASE() AND table_name = 'tblPlaceCity'
       LIMIT 1`
    );
    placeCityTableAvailable = rows.length > 0;
  } catch {
    placeCityTableAvailable = false;
  }
  return placeCityTableAvailable;
};

/*
 * This function is used to define the cityNameSelect type.
*/
export const cityNameSelect = (alias: string) =>
  `COALESCE(pc.city_name, ${alias}.city_name) AS city_display_name`;

/*
 * This function is used to define the cityJoinClause type.
*/
export const cityJoinClause = (alias: string) =>
  `LEFT JOIN tblPlaceCity pc ON pc.city_id = ${alias}.city_id`;