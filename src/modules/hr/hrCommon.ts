/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file is used to create the common functions for the HR modules.
 */
import { AppError } from '../../shared/AppError';

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/*
 * This function is used to define the str type.
*/
export const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/* Convert the value to an integer or null */
export const intOrNull = (value: unknown) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/* Convert the value to a money value */
export const money = (value: unknown, label: string, { required = false } = {}) => {
  if (value === '' || value === null || value === undefined) {
    if (required) throw AppError.validation(`${label} is required.`);
    return 0;
  }
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw AppError.validation(`${label} must be zero or a positive number.`);
  return Math.round(n * 100) / 100;
};

/* Round the value to 1 decimal place */
export const round1 = (value: number) => Math.round(value * 10) / 10;

/* Round the value to 2 decimal places */
export const round2 = (value: number) => Math.round(value * 100) / 100;

/* Get the local today's date */
export const localToday = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/* Check if the value is a valid ISO date */
export const isIsoDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00`).getTime());

/* Require the value to be a valid date */
export const requireDate = (value: unknown, label = 'Date') => {
  const text = str(value);
  if (!isIsoDate(text)) throw AppError.validation(`${label} must be a valid date.`);
  return text;
};

/* Optional date */
export const optionalDate = (value: unknown, label: string) => {
  const text = str(value);
  if (!text) return null;
  if (!isIsoDate(text)) throw AppError.validation(`${label} must be a valid date.`);
  return text;
};

/* Month or current */
export const monthOrCurrent = (value: unknown) => {
  const text = str(value);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : localToday().slice(0, 7);
};

/* Month bounds */
export const monthBounds = (month: string) => {
  const [year, index] = month.split('-').map(Number);
  const daysInMonth = new Date(year, index, 0).getDate();
  return {
    daysInMonth,
    start: `${month}-01`,
    end: `${month}-${String(daysInMonth).padStart(2, '0')}`,
  };
};

/* Add days to the ISO date */
export const addDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00`);
  date.setDate(date.getDate() + days);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

/** Inclusive number of calendar days between two ISO dates. */
export const daysBetween = (from: string, to: string) =>
  Math.round((new Date(`${to}T00:00:00`).getTime() - new Date(`${from}T00:00:00`).getTime()) / 86400000) + 1;

/* Page parameters */
export const pageParams = (query: Record<string, unknown>, defaultSize = 20) => {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const pageSize = Math.min(200, Math.max(1, Number(query.pageSize ?? defaultSize) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize };
};

/**
 * Employee filter shared by the HR modules: people on the rolls (employee role or a
 * HR official record), optionally limited by branch, department or a free-text search.
 * Expects the query to alias tblUser as `u` and tblUserOfficialDetails as `o`.
 */
/* Employee filters */
export const employeeFilters = (
  query: Record<string, unknown>,
  params: Array<string | number>,
  options: { activeOnly?: boolean } = {}
) => {
  const filters = [`(u.Role = 'Employee' OR o.userOfficialDetailsID IS NOT NULL)`, 'u.isPublish = 1'];
  const branchId = intOrNull(query.branchId);
  const department = str(query.department);
  const search = str(query.search);
  if (options.activeOnly) {
    filters.push(
      `COALESCE(o.employeeStatus, IF(u.IsActive = 1, 'Active', 'Inactive')) IN ('Active', 'On Notice')`
    );
  }
  if (branchId) {
    filters.push('u.branchID = ?');
    params.push(branchId);
  }
  if (department) {
    filters.push('o.department = ?');
    params.push(department);
  }
  if (search) {
    filters.push('(u.FullName LIKE ? OR u.employeeCode LIKE ? OR o.designation LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  return filters;
};

/* Employee from */
export const EMPLOYEE_FROM = `FROM tblUser u
     LEFT JOIN tblUserOfficialDetails o ON o.userID = u.UserId
     LEFT JOIN tblBranch b ON b.branchID = u.branchID`;
