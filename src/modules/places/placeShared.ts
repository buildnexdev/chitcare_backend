/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the place shared for the places.
 */
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { allocateUniqueCode } from '../../shared/uniqueCode';

/*
 * This function is used to define the PlaceStatus type.
*/
export type PlaceStatus = 'Active' | 'Inactive';

/*
 * This function is used to define the emptyToNull type.
*/
export const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the intOrNull type.
*/
export const intOrNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/*
 * This function is used to define the parseStatus type.
*/
export const parseStatus = (value: unknown, fallback: PlaceStatus = 'Active'): PlaceStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive' || normalized === '0' || normalized === 'false') return 'Inactive';
  if (normalized === 'active' || normalized === '1' || normalized === 'true') return 'Active';
  return fallback;
};

/*
 * This function is used to define the generateSequentialCode type.
*/
export const generateSequentialCode = async (
  connection: PoolConnection,
  table: string,
  prefix: string,
  digits = 3
) => {
  const entityByTable: Record<string, string> = {
    tblPlaceCountry: 'country',
    tblPlaceState: 'state',
    tblPlaceDistrict: 'district',
    tblPlaceCity: 'city',
    tblPlaceRoute: 'placeRoute',
    tblPlaceArea: 'placeArea',
  };
  const entity = entityByTable[table];
  if (entity) return allocateUniqueCode(entity, connection);

  const [rows] = await connection.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM ${table}`
  );
  const next = Number(rows[0]?.total ?? 0) + 1;
  return `${prefix}-${String(next).padStart(digits, '0')}`;
};

/*
 * This function is used to define the assertUniqueNameInScope type.
*/
export const assertUniqueNameInScope = async (
  table: string,
  nameColumn: string,
  name: string,
  scope: Array<{ column: string; value: number }>,
  excludeId?: { column: string; value: number }
) => {
  const filters: string[] = ['isPublish = 1'];
  const params: Array<string | number> = [];

  for (const item of scope) {
    filters.push(`${item.column} = ?`);
    params.push(item.value);
  }
  filters.push(`${nameColumn} = ?`);
  params.push(name);

  if (excludeId) {
    filters.push(`${excludeId.column} <> ?`);
    params.push(excludeId.value);
  }

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT 1 AS found FROM ${table} WHERE ${filters.join(' AND ')} LIMIT 1`,
    params
  );

  if (rows[0]) {
    throw AppError.exists(`A record with this name already exists in the selected scope.`);
  }
};

/*
 * This function is used to define the ensureCountry type.
*/
export const ensureCountry = async (countryId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT country_id, country_name FROM tblPlaceCountry WHERE country_id = ? LIMIT 1`,
    [countryId]
  );
  if (!rows[0]) {
    throw AppError.validation('Country not found.');
  }
  return rows[0];
};

/*
 * This function is used to define the ensureState type.
*/
export const ensureState = async (stateId: number, countryId?: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT state_id, state_name, country_id FROM tblPlaceState WHERE state_id = ? LIMIT 1`,
    [stateId]
  );
  if (!rows[0]) {
    throw AppError.validation('State not found.');
  }
  if (countryId && Number(rows[0].country_id) !== countryId) {
    throw AppError.validation('State does not belong to the selected country.');
  }
  return rows[0];
};

/*
 * This function is used to define the ensureDistrict type.
*/
export const ensureDistrict = async (districtId: number, stateId?: number, countryId?: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT district_id, district_name, state_id, country_id
     FROM tblPlaceDistrict WHERE district_id = ? LIMIT 1`,
    [districtId]
  );
  if (!rows[0]) {
    throw AppError.validation('District not found.');
  }
  if (stateId && Number(rows[0].state_id) !== stateId) {
    throw AppError.validation('District does not belong to the selected state.');
  }
  if (countryId && Number(rows[0].country_id) !== countryId) {
    throw AppError.validation('District does not belong to the selected country.');
  }
  return rows[0];
};

/*
 * This function is used to define the ensureCity type.
*/
export const ensureCity = async (
  cityId: number,
  districtId?: number,
  stateId?: number,
  countryId?: number
) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT city_id, city_name, district_id, state_id, country_id
     FROM tblPlaceCity WHERE city_id = ? LIMIT 1`,
    [cityId]
  );
  if (!rows[0]) {
    throw AppError.validation('City not found.');
  }
  if (districtId && Number(rows[0].district_id) !== districtId) {
    throw AppError.validation('City does not belong to the selected district.');
  }
  if (stateId && Number(rows[0].state_id) !== stateId) {
    throw AppError.validation('City does not belong to the selected state.');
  }
  if (countryId && Number(rows[0].country_id) !== countryId) {
    throw AppError.validation('City does not belong to the selected country.');
  }
  return rows[0];
};

/*
 * This function is used to define the ensurePlaceRoute type.
*/
export const ensurePlaceRoute = async (routeId: number, cityId?: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT route_id, route_name, city_id, district_id, state_id, country_id, branch_id
     FROM tblPlaceRoute WHERE route_id = ? LIMIT 1`,
    [routeId]
  );
  if (!rows[0]) {
    throw AppError.validation('Place route not found.');
  }
  if (cityId && Number(rows[0].city_id) !== cityId) {
    throw AppError.validation('Route does not belong to the selected city.');
  }
  return rows[0];
};

/** First Active country → state → district → city chain for NOT NULL geo columns. */
export const resolveDefaultGeoChain = async () => {
  const [cityRows] = await pool.query<RowDataPacket[]>(
    `SELECT ci.city_id, ci.district_id, ci.state_id, ci.country_id
     FROM tblPlaceCity ci
     INNER JOIN tblPlaceDistrict d ON d.district_id = ci.district_id AND d.status = 'Active'
     INNER JOIN tblPlaceState s ON s.state_id = ci.state_id AND s.status = 'Active'
     INNER JOIN tblPlaceCountry c ON c.country_id = ci.country_id AND c.status = 'Active'
     WHERE ci.status = 'Active'
     ORDER BY c.country_id ASC, s.state_id ASC, d.district_id ASC, ci.city_id ASC
     LIMIT 1`
  );
  if (!cityRows[0]) {
    throw AppError.validation(
      'No active country/state/district/city hierarchy found. Create place masters first.'
    );
  }
  return {
    countryId: Number(cityRows[0].country_id),
    stateId: Number(cityRows[0].state_id),
    districtId: Number(cityRows[0].district_id),
    cityId: Number(cityRows[0].city_id),
  };
};

/*
 * This function is used to define the ensureBranchExists type.
*/
export const ensureBranchExists = async (branchId: number) => {
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT branchID FROM tblBranch WHERE branchID = ? LIMIT 1`,
    [branchId]
  );
  if (!rows[0]) {
    throw AppError.validation('Branch not found.');
  }
  return rows[0];
};