/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the general settings routes.
 */
import { Router } from 'express';
import type { RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { sendSuccess } from '../../shared/apiResponse';

const router = Router();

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
 * This function is used to define the boolToTiny type.
*/
const boolToTiny = (value: unknown, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback ? 1 : 0;
  if (value === false || value === 0 || value === '0' || value === 'false') return 0;
  return 1;
};

/*
 * This function is used to define the valueAsString type.
*/
const valueAsString = (value: unknown) => {
  if (value === undefined || value === null) return null;
  if (typeof value === 'boolean') return value ? '1' : '0';
  return String(value);
};

/*
 * This function is used to define the mapCompany type.
*/
const mapCompany = (row: RowDataPacket | undefined) => ({
  companySettingId: row?.company_setting_id ? Number(row.company_setting_id) : null,
  companyName: row?.company_name ?? '',
  companyShortName: row?.company_short_name ?? '',
  companyCode: row?.company_code ?? '',
  companyLogo: row?.company_logo ?? '',
  companyAddress: row?.company_address ?? '',
  countryId: row?.country_id ? Number(row.country_id) : null,
  stateId: row?.state_id ? Number(row.state_id) : null,
  districtId: row?.district_id ? Number(row.district_id) : null,
  cityId: row?.city_id ? Number(row.city_id) : null,
  pincode: row?.pincode ?? '',
  phoneNumber: row?.phone_number ?? '',
  emailAddress: row?.email_address ?? '',
  website: row?.website ?? '',
  gstNumber: row?.gst_number ?? '',
  panNumber: row?.pan_number ?? '',
  cinNumber: row?.cin_number ?? '',
});

/*
 * This function is used to define the mapGeneral type.
*/
const mapGeneral = (row: RowDataPacket | undefined) => ({
  generalPreferenceId: row?.general_preference_id ? Number(row.general_preference_id) : null,
  country: row?.country ?? '',
  defaultLanguage: row?.default_language ?? 'English',
  timeZone: row?.time_zone ?? 'Asia/Kolkata',
  dateFormat: row?.date_format ?? 'DD-MM-YYYY',
  timeFormat: row?.time_format ?? '12 Hours',
  currency: row?.currency ?? 'INR',
  currencySymbol: row?.currency_symbol ?? '₹',
  decimalPlaces:
    row?.decimal_places === null || row?.decimal_places === undefined
      ? 2
      : Number(row.decimal_places),
  numberFormat: row?.number_format ?? 'Indian (1,00,000)',
});

/*
 * This function is used to define the mapApplication type.
*/
const mapApplication = (row: RowDataPacket | undefined) => ({
  applicationPreferenceId: row?.application_preference_id
    ? Number(row.application_preference_id)
    : null,
  defaultDashboard: row?.default_dashboard ?? 'Overview',
  defaultLandingPage: row?.default_landing_page ?? '/dashboard/overview',
  defaultPageSize: row?.default_page_size ? Number(row.default_page_size) : 25,
  enableDarkMode: Boolean(row?.enable_dark_mode),
  defaultTheme: row?.default_theme ?? 'Default',
  firstDayOfWeek: row?.first_day_of_week ?? 'Monday',
  enableConfirmBeforeDelete:
    row?.enable_confirm_before_delete === undefined || row?.enable_confirm_before_delete === null
      ? true
      : Boolean(row.enable_confirm_before_delete),
  enableConfirmBeforeLogout:
    row?.enable_confirm_before_logout === undefined || row?.enable_confirm_before_logout === null
      ? true
      : Boolean(row.enable_confirm_before_logout),
});

/*
 * This function is used to define the mapDefaults type.
*/
const mapDefaults = (row: RowDataPacket | undefined) => ({
  defaultSettingId: row?.default_setting_id ? Number(row.default_setting_id) : null,
  defaultBranchId: row?.default_branch_id ? Number(row.default_branch_id) : null,
  defaultFinancialYearId: row?.default_financial_year_id
    ? Number(row.default_financial_year_id)
    : null,
  defaultReceiptDate: row?.default_receipt_date ?? 'Today',
  defaultVoucherDate: row?.default_voucher_date ?? 'Today',
  defaultTransactionMode: row?.default_transaction_mode ?? 'Cash',
  defaultPrintFormat: row?.default_print_format ?? 'PDF',
});

/*
 * This function is used to define the loadSettings type.
*/
const loadSettings = async () => {
  const [[companyRows], [generalRows], [applicationRows], [defaultRows]] = await Promise.all([
    pool.query<RowDataPacket[]>(
      `SELECT * FROM tblCompanySettings ORDER BY company_setting_id ASC LIMIT 1`
    ),
    pool.query<RowDataPacket[]>(
      `SELECT * FROM tblGeneralPreferences ORDER BY general_preference_id ASC LIMIT 1`
    ),
    pool.query<RowDataPacket[]>(
      `SELECT * FROM tblApplicationPreferences ORDER BY application_preference_id ASC LIMIT 1`
    ),
    pool.query<RowDataPacket[]>(
      `SELECT * FROM tblDefaultSettings ORDER BY default_setting_id ASC LIMIT 1`
    ),
  ]);

  return {
    company: mapCompany(companyRows[0]),
    regional: mapGeneral(generalRows[0]),
    application: mapApplication(applicationRows[0]),
    defaults: mapDefaults(defaultRows[0]),
  };
};

/*
 * This function is used to define the recordHistory type.
*/
const recordHistory = async (
  connection: Awaited<ReturnType<typeof pool.getConnection>>,
  section: string,
  fieldKey: string,
  oldValue: unknown,
  newValue: unknown,
  userId: number | null
) => {
  const oldText = valueAsString(oldValue);
  const newText = valueAsString(newValue);
  if (oldText === newText) return;
  await connection.query(
    `INSERT INTO tblSettingsHistory (section, field_key, old_value, new_value, changed_by)
     VALUES (?, ?, ?, ?, ?)`,
    [section, fieldKey, oldText, newText, userId]
  );
};

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    const [branches] = await pool.query<RowDataPacket[]>(
      `SELECT branchID, branchCode, branchName, isActive
       FROM tblBranch
       WHERE isActive = 1
       ORDER BY branchName ASC`
    );
    const [years] = await pool.query<RowDataPacket[]>(
      `SELECT financial_year_id, year_code, year_name, status
       FROM tblFinancialYear
       WHERE status = 'Active'
       ORDER BY year_name DESC`
    );
    const [countries] = await pool.query<RowDataPacket[]>(
      `SELECT country_id, country_name, status
       FROM tblPlaceCountry
       WHERE status = 'Active'
       ORDER BY country_name ASC`
    );

    sendSuccess(response, {
      branches: branches.map((row) => ({
        branchId: Number(row.branchID),
        branchCode: row.branchCode,
        branchName: row.branchName,
      })),
      financialYears: years.map((row) => ({
        financialYearId: Number(row.financial_year_id),
        yearCode: row.year_code,
        yearName: row.year_name,
      })),
      countries: countries.map((row) => ({
        countryId: Number(row.country_id),
        countryName: row.country_name,
      })),
    });
  })
);

router.get(
  '/history',
  asyncHandler(async (request, response) => {
    const limit = Math.min(100, Math.max(1, Number(request.query.limit ?? 50) || 50));
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT history_id, section, field_key, old_value, new_value, changed_by, changed_at
       FROM tblSettingsHistory
       ORDER BY changed_at DESC, history_id DESC
       LIMIT ?`,
      [limit]
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        historyId: Number(row.history_id),
        section: row.section,
        fieldKey: row.field_key,
        oldValue: row.old_value,
        newValue: row.new_value,
        changedBy: row.changed_by ? Number(row.changed_by) : null,
        changedAt: row.changed_at,
      }))
    );
  })
);

router.get(
  '/',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, await loadSettings());
  })
);

router.put(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const userId = request.user?.userId ?? null;
    const current = await loadSettings();

    const company = body.company ?? {};
    const regional = body.regional ?? {};
    const application = body.application ?? {};
    const defaults = body.defaults ?? {};

    const nextCompany = {
      companyName: emptyToNull(company.companyName) ?? 'My Company',
      companyShortName: emptyToNull(company.companyShortName),
      companyCode: emptyToNull(company.companyCode),
      companyLogo: emptyToNull(company.companyLogo),
      companyAddress: emptyToNull(company.companyAddress),
      countryId: intOrNull(company.countryId),
      stateId: intOrNull(company.stateId),
      districtId: intOrNull(company.districtId),
      cityId: intOrNull(company.cityId),
      pincode: emptyToNull(company.pincode),
      phoneNumber: emptyToNull(company.phoneNumber),
      emailAddress: emptyToNull(company.emailAddress),
      website: emptyToNull(company.website),
      gstNumber: emptyToNull(company.gstNumber),
      panNumber: emptyToNull(company.panNumber),
      cinNumber: emptyToNull(company.cinNumber),
    };

    const nextRegional = {
      country: emptyToNull(regional.country),
      defaultLanguage: emptyToNull(regional.defaultLanguage) ?? 'English',
      timeZone: emptyToNull(regional.timeZone) ?? 'Asia/Kolkata',
      dateFormat: emptyToNull(regional.dateFormat) ?? 'DD-MM-YYYY',
      timeFormat: emptyToNull(regional.timeFormat) ?? '12 Hours',
      currency: emptyToNull(regional.currency) ?? 'INR',
      currencySymbol: emptyToNull(regional.currencySymbol) ?? '₹',
      decimalPlaces: intOrNull(regional.decimalPlaces) ?? 2,
      numberFormat: emptyToNull(regional.numberFormat) ?? 'Indian (1,00,000)',
    };

    const nextApplication = {
      defaultDashboard: emptyToNull(application.defaultDashboard) ?? 'Overview',
      defaultLandingPage: emptyToNull(application.defaultLandingPage) ?? '/dashboard/overview',
      defaultPageSize: intOrNull(application.defaultPageSize) ?? 25,
      enableDarkMode: boolToTiny(application.enableDarkMode, false),
      defaultTheme: emptyToNull(application.defaultTheme) ?? 'Default',
      firstDayOfWeek: emptyToNull(application.firstDayOfWeek) ?? 'Monday',
      enableConfirmBeforeDelete: boolToTiny(application.enableConfirmBeforeDelete, true),
      enableConfirmBeforeLogout: boolToTiny(application.enableConfirmBeforeLogout, true),
    };

    const nextDefaults = {
      defaultBranchId: intOrNull(defaults.defaultBranchId),
      defaultFinancialYearId: intOrNull(defaults.defaultFinancialYearId),
      defaultReceiptDate: emptyToNull(defaults.defaultReceiptDate) ?? 'Today',
      defaultVoucherDate: emptyToNull(defaults.defaultVoucherDate) ?? 'Today',
      defaultTransactionMode: emptyToNull(defaults.defaultTransactionMode) ?? 'Cash',
      defaultPrintFormat: emptyToNull(defaults.defaultPrintFormat) ?? 'PDF',
    };

    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();

      const companyFields: Array<[string, unknown, unknown]> = [
        ['companyName', current.company.companyName, nextCompany.companyName],
        ['companyShortName', current.company.companyShortName, nextCompany.companyShortName],
        ['companyCode', current.company.companyCode, nextCompany.companyCode],
        ['companyLogo', current.company.companyLogo, nextCompany.companyLogo],
        ['companyAddress', current.company.companyAddress, nextCompany.companyAddress],
        ['countryId', current.company.countryId, nextCompany.countryId],
        ['stateId', current.company.stateId, nextCompany.stateId],
        ['districtId', current.company.districtId, nextCompany.districtId],
        ['cityId', current.company.cityId, nextCompany.cityId],
        ['pincode', current.company.pincode, nextCompany.pincode],
        ['phoneNumber', current.company.phoneNumber, nextCompany.phoneNumber],
        ['emailAddress', current.company.emailAddress, nextCompany.emailAddress],
        ['website', current.company.website, nextCompany.website],
        ['gstNumber', current.company.gstNumber, nextCompany.gstNumber],
        ['panNumber', current.company.panNumber, nextCompany.panNumber],
        ['cinNumber', current.company.cinNumber, nextCompany.cinNumber],
      ];
      for (const [key, oldValue, newValue] of companyFields) {
        await recordHistory(connection, 'company', key, oldValue, newValue, userId);
      }

      if (current.company.companySettingId) {
        await connection.query(
          `UPDATE tblCompanySettings
           SET company_name = ?, company_short_name = ?, company_code = ?, company_logo = ?,
               company_address = ?, country_id = ?, state_id = ?, district_id = ?, city_id = ?,
               pincode = ?, phone_number = ?, email_address = ?, website = ?,
               gst_number = ?, pan_number = ?, cin_number = ?, updated_by = ?
           WHERE company_setting_id = ?`,
          [
            nextCompany.companyName,
            nextCompany.companyShortName,
            nextCompany.companyCode,
            nextCompany.companyLogo,
            nextCompany.companyAddress,
            nextCompany.countryId,
            nextCompany.stateId,
            nextCompany.districtId,
            nextCompany.cityId,
            nextCompany.pincode,
            nextCompany.phoneNumber,
            nextCompany.emailAddress,
            nextCompany.website,
            nextCompany.gstNumber,
            nextCompany.panNumber,
            nextCompany.cinNumber,
            userId,
            current.company.companySettingId,
          ]
        );
      } else {
        await connection.query(
          `INSERT INTO tblCompanySettings (
             company_setting_id, company_name, company_short_name, company_code, company_logo, company_address,
             country_id, state_id, district_id, city_id, pincode, phone_number, email_address,
             website, gst_number, pan_number, cin_number, created_by, updated_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            request.user?.companyId,
            nextCompany.companyName,
            nextCompany.companyShortName,
            nextCompany.companyCode,
            nextCompany.companyLogo,
            nextCompany.companyAddress,
            nextCompany.countryId,
            nextCompany.stateId,
            nextCompany.districtId,
            nextCompany.cityId,
            nextCompany.pincode,
            nextCompany.phoneNumber,
            nextCompany.emailAddress,
            nextCompany.website,
            nextCompany.gstNumber,
            nextCompany.panNumber,
            nextCompany.cinNumber,
            userId,
            userId,
          ]
        );
      }

      const regionalFields: Array<[string, unknown, unknown]> = [
        ['country', current.regional.country, nextRegional.country],
        ['defaultLanguage', current.regional.defaultLanguage, nextRegional.defaultLanguage],
        ['timeZone', current.regional.timeZone, nextRegional.timeZone],
        ['dateFormat', current.regional.dateFormat, nextRegional.dateFormat],
        ['timeFormat', current.regional.timeFormat, nextRegional.timeFormat],
        ['currency', current.regional.currency, nextRegional.currency],
        ['currencySymbol', current.regional.currencySymbol, nextRegional.currencySymbol],
        ['decimalPlaces', current.regional.decimalPlaces, nextRegional.decimalPlaces],
        ['numberFormat', current.regional.numberFormat, nextRegional.numberFormat],
      ];
      for (const [key, oldValue, newValue] of regionalFields) {
        await recordHistory(connection, 'regional', key, oldValue, newValue, userId);
      }

      if (current.regional.generalPreferenceId) {
        await connection.query(
          `UPDATE tblGeneralPreferences
           SET country = ?, default_language = ?, time_zone = ?, date_format = ?, time_format = ?,
               currency = ?, currency_symbol = ?, decimal_places = ?, number_format = ?, updated_by = ?
           WHERE general_preference_id = ?`,
          [
            nextRegional.country,
            nextRegional.defaultLanguage,
            nextRegional.timeZone,
            nextRegional.dateFormat,
            nextRegional.timeFormat,
            nextRegional.currency,
            nextRegional.currencySymbol,
            nextRegional.decimalPlaces,
            nextRegional.numberFormat,
            userId,
            current.regional.generalPreferenceId,
          ]
        );
      } else {
        await connection.query(
          `INSERT INTO tblGeneralPreferences (
             country, default_language, time_zone, date_format, time_format,
             currency, currency_symbol, decimal_places, number_format, created_by, updated_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            nextRegional.country,
            nextRegional.defaultLanguage,
            nextRegional.timeZone,
            nextRegional.dateFormat,
            nextRegional.timeFormat,
            nextRegional.currency,
            nextRegional.currencySymbol,
            nextRegional.decimalPlaces,
            nextRegional.numberFormat,
            userId,
            userId,
          ]
        );
      }

      const applicationFields: Array<[string, unknown, unknown]> = [
        ['defaultDashboard', current.application.defaultDashboard, nextApplication.defaultDashboard],
        [
          'defaultLandingPage',
          current.application.defaultLandingPage,
          nextApplication.defaultLandingPage,
        ],
        ['defaultPageSize', current.application.defaultPageSize, nextApplication.defaultPageSize],
        ['enableDarkMode', current.application.enableDarkMode ? 1 : 0, nextApplication.enableDarkMode],
        ['defaultTheme', current.application.defaultTheme, nextApplication.defaultTheme],
        ['firstDayOfWeek', current.application.firstDayOfWeek, nextApplication.firstDayOfWeek],
        [
          'enableConfirmBeforeDelete',
          current.application.enableConfirmBeforeDelete ? 1 : 0,
          nextApplication.enableConfirmBeforeDelete,
        ],
        [
          'enableConfirmBeforeLogout',
          current.application.enableConfirmBeforeLogout ? 1 : 0,
          nextApplication.enableConfirmBeforeLogout,
        ],
      ];
      for (const [key, oldValue, newValue] of applicationFields) {
        await recordHistory(connection, 'application', key, oldValue, newValue, userId);
      }

      if (current.application.applicationPreferenceId) {
        await connection.query(
          `UPDATE tblApplicationPreferences
           SET default_dashboard = ?, default_landing_page = ?, default_page_size = ?,
               enable_dark_mode = ?, default_theme = ?, first_day_of_week = ?,
               enable_confirm_before_delete = ?, enable_confirm_before_logout = ?, updated_by = ?
           WHERE application_preference_id = ?`,
          [
            nextApplication.defaultDashboard,
            nextApplication.defaultLandingPage,
            nextApplication.defaultPageSize,
            nextApplication.enableDarkMode,
            nextApplication.defaultTheme,
            nextApplication.firstDayOfWeek,
            nextApplication.enableConfirmBeforeDelete,
            nextApplication.enableConfirmBeforeLogout,
            userId,
            current.application.applicationPreferenceId,
          ]
        );
      } else {
        await connection.query(
          `INSERT INTO tblApplicationPreferences (
             default_dashboard, default_landing_page, default_page_size, enable_dark_mode,
             default_theme, first_day_of_week, enable_confirm_before_delete,
             enable_confirm_before_logout, created_by, updated_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            nextApplication.defaultDashboard,
            nextApplication.defaultLandingPage,
            nextApplication.defaultPageSize,
            nextApplication.enableDarkMode,
            nextApplication.defaultTheme,
            nextApplication.firstDayOfWeek,
            nextApplication.enableConfirmBeforeDelete,
            nextApplication.enableConfirmBeforeLogout,
            userId,
            userId,
          ]
        );
      }

      const defaultFields: Array<[string, unknown, unknown]> = [
        ['defaultBranchId', current.defaults.defaultBranchId, nextDefaults.defaultBranchId],
        [
          'defaultFinancialYearId',
          current.defaults.defaultFinancialYearId,
          nextDefaults.defaultFinancialYearId,
        ],
        ['defaultReceiptDate', current.defaults.defaultReceiptDate, nextDefaults.defaultReceiptDate],
        ['defaultVoucherDate', current.defaults.defaultVoucherDate, nextDefaults.defaultVoucherDate],
        [
          'defaultTransactionMode',
          current.defaults.defaultTransactionMode,
          nextDefaults.defaultTransactionMode,
        ],
        ['defaultPrintFormat', current.defaults.defaultPrintFormat, nextDefaults.defaultPrintFormat],
      ];
      for (const [key, oldValue, newValue] of defaultFields) {
        await recordHistory(connection, 'defaults', key, oldValue, newValue, userId);
      }

      if (current.defaults.defaultSettingId) {
        await connection.query(
          `UPDATE tblDefaultSettings
           SET default_branch_id = ?, default_financial_year_id = ?, default_receipt_date = ?,
               default_voucher_date = ?, default_transaction_mode = ?, default_print_format = ?,
               updated_by = ?
           WHERE default_setting_id = ?`,
          [
            nextDefaults.defaultBranchId,
            nextDefaults.defaultFinancialYearId,
            nextDefaults.defaultReceiptDate,
            nextDefaults.defaultVoucherDate,
            nextDefaults.defaultTransactionMode,
            nextDefaults.defaultPrintFormat,
            userId,
            current.defaults.defaultSettingId,
          ]
        );
      } else {
        await connection.query(
          `INSERT INTO tblDefaultSettings (
             default_branch_id, default_financial_year_id, default_receipt_date,
             default_voucher_date, default_transaction_mode, default_print_format,
             created_by, updated_by
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            nextDefaults.defaultBranchId,
            nextDefaults.defaultFinancialYearId,
            nextDefaults.defaultReceiptDate,
            nextDefaults.defaultVoucherDate,
            nextDefaults.defaultTransactionMode,
            nextDefaults.defaultPrintFormat,
            userId,
            userId,
          ]
        );
      }

      await connection.commit();
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }

    sendSuccess(response, await loadSettings());
  })
);

export default router;
