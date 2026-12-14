/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the footer configuration routes.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
import { sendNoData, sendSuccess } from '../../shared/apiResponse';

const router = Router();

const DOCUMENT_TYPES = [
  'Receipt',
  'Payment Voucher',
  'Collection Receipt',
  'Auction Receipt',
  'Reports',
] as const;

/*
 * This function is used to define the FooterStatus type.
*/
type FooterStatus = 'Active' | 'Inactive';

/*
 * This function is used to define the emptyToNull type.
*/
const emptyToNull = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  return String(value).trim();
};

/*
 * This function is used to define the parseStatus type.
*/
const parseStatus = (value: unknown, fallback: FooterStatus = 'Active'): FooterStatus => {
  const normalized = String(value ?? '')
    .trim()
    .toLowerCase();
  if (normalized === 'inactive') return 'Inactive';
  if (normalized === 'active') return 'Active';
  return fallback;
};

/*
 * This function is used to define the parseDocumentTypes type.
*/
const parseDocumentTypes = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((item) => String(item).trim())
      .filter((item) => DOCUMENT_TYPES.includes(item as (typeof DOCUMENT_TYPES)[number]));
  }
  if (typeof value === 'string' && value.trim()) {
    try {
      const parsed = JSON.parse(value) as unknown;
      return parseDocumentTypes(parsed);
    } catch {
      return value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => DOCUMENT_TYPES.includes(item as (typeof DOCUMENT_TYPES)[number]));
    }
  }
  return [];
};

/*
 * This function is used to define the mapRow type.
*/
const mapRow = (row: RowDataPacket) => {
  let documentTypes: string[] = [];
  try {
    documentTypes = parseDocumentTypes(
      typeof row.document_types === 'string' ? JSON.parse(row.document_types) : row.document_types
    );
  } catch {
    documentTypes = parseDocumentTypes(row.document_types);
  }

  return {
    footerConfigId: Number(row.footer_config_id),
    configurationName: row.configuration_name,
    documentTypes,
    companyName: row.company_name ?? '',
    companyAddress: row.company_address ?? '',
    phoneNumber: row.phone_number ?? '',
    emailAddress: row.email_address ?? '',
    website: row.website ?? '',
    footerText: row.footer_text ?? '',
    termsAndConditions: row.terms_and_conditions ?? '',
    authorizedPersonName: row.authorized_person_name ?? '',
    designation: row.designation ?? '',
    signatureImage: row.signature_image ?? '',
    status: row.status as FooterStatus,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
};

router.use(requireAuthentication);

router.get(
  '/lookups',
  asyncHandler(async (_request, response) => {
    sendSuccess(response, { documentTypes: DOCUMENT_TYPES });
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const search = typeof request.query.search === 'string' ? request.query.search.trim() : '';
    const page = Math.max(1, Number(request.query.page ?? 1) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(request.query.pageSize ?? 20) || 20));
    const offset = (page - 1) * pageSize;
    const filters = ['1=1'];
    const params: Array<string | number> = [];

    if (search) {
      filters.push(
        `(configuration_name LIKE ? OR company_name LIKE ? OR email_address LIKE ? OR phone_number LIKE ?)`
      );
      const like = `%${search}%`;
      params.push(like, like, like, like);
    }

    const where = filters.join(' AND ');
    const [countRows] = await pool.query<RowDataPacket[]>(
      `SELECT COUNT(*) AS total FROM tblFooterConfiguration WHERE ${where}`,
      params
    );
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblFooterConfiguration WHERE ${where}
       ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
      [...params, pageSize, offset]
    );

    const data = {
      data: rows.map(mapRow),
      page,
      pageSize,
      total: Number(countRows[0]?.total ?? 0),
    };
    if (data.total === 0) {
      sendNoData(response, data, 'No footer configurations found');
      return;
    }
    sendSuccess(response, data);
  })
);

router.get(
  '/:footerConfigId',
  asyncHandler(async (request, response) => {
    const footerConfigId = Number(request.params.footerConfigId);
    if (!Number.isInteger(footerConfigId) || footerConfigId < 1) {
      throw AppError.invalid('Invalid footerConfigId.');
    }
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblFooterConfiguration WHERE footer_config_id = ? LIMIT 1`,
      [footerConfigId]
    );
    if (!rows[0]) throw AppError.notFound('Footer configuration not found.');
    sendSuccess(response, mapRow(rows[0]));
  })
);

router.post(
  '/',
  asyncHandler(async (request, response) => {
    const body = request.body ?? {};
    const configurationName = emptyToNull(body.configurationName);
    const documentTypes = parseDocumentTypes(body.documentTypes);
    if (!configurationName) throw AppError.validation('Configuration name is required.');
    if (documentTypes.length === 0) {
      throw AppError.validation('Select at least one document type.');
    }

    const [result] = await pool.query<ResultSetHeader>(
      `INSERT INTO tblFooterConfiguration (
         configuration_name, document_types, company_name, company_address, phone_number,
         email_address, website, footer_text, terms_and_conditions, authorized_person_name,
         designation, signature_image, status, created_by
       ) VALUES (?, CAST(? AS JSON), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        configurationName,
        JSON.stringify(documentTypes),
        emptyToNull(body.companyName),
        emptyToNull(body.companyAddress),
        emptyToNull(body.phoneNumber),
        emptyToNull(body.emailAddress),
        emptyToNull(body.website),
        emptyToNull(body.footerText),
        emptyToNull(body.termsAndConditions),
        emptyToNull(body.authorizedPersonName),
        emptyToNull(body.designation),
        emptyToNull(body.signatureImage),
        parseStatus(body.status),
        request.user?.userId ?? null,
      ]
    );

    sendSuccess(
      response,
      { footerConfigId: Number(result.insertId) },
      'Footer configuration created.'
    );
  })
);

router.put(
  '/:footerConfigId',
  asyncHandler(async (request, response) => {
    const footerConfigId = Number(request.params.footerConfigId);
    if (!Number.isInteger(footerConfigId) || footerConfigId < 1) {
      throw AppError.invalid('Invalid footerConfigId.');
    }
    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT footer_config_id FROM tblFooterConfiguration WHERE footer_config_id = ? LIMIT 1`,
      [footerConfigId]
    );
    if (!existing[0]) throw AppError.notFound('Footer configuration not found.');

    const body = request.body ?? {};
    const configurationName = emptyToNull(body.configurationName);
    const documentTypes = parseDocumentTypes(body.documentTypes);
    if (!configurationName) throw AppError.validation('Configuration name is required.');
    if (documentTypes.length === 0) {
      throw AppError.validation('Select at least one document type.');
    }

    await pool.query(
      `UPDATE tblFooterConfiguration
       SET configuration_name = ?, document_types = CAST(? AS JSON), company_name = ?,
           company_address = ?, phone_number = ?, email_address = ?, website = ?,
           footer_text = ?, terms_and_conditions = ?, authorized_person_name = ?,
           designation = ?, signature_image = ?, status = ?
       WHERE footer_config_id = ?`,
      [
        configurationName,
        JSON.stringify(documentTypes),
        emptyToNull(body.companyName),
        emptyToNull(body.companyAddress),
        emptyToNull(body.phoneNumber),
        emptyToNull(body.emailAddress),
        emptyToNull(body.website),
        emptyToNull(body.footerText),
        emptyToNull(body.termsAndConditions),
        emptyToNull(body.authorizedPersonName),
        emptyToNull(body.designation),
        emptyToNull(body.signatureImage),
        parseStatus(body.status),
        footerConfigId,
      ]
    );

    sendSuccess(response, { footerConfigId }, 'Footer configuration updated.');
  })
);

router.patch(
  '/:footerConfigId/deactivate',
  asyncHandler(async (request, response) => {
    const footerConfigId = Number(request.params.footerConfigId);
    if (!Number.isInteger(footerConfigId) || footerConfigId < 1) {
      throw AppError.invalid('Invalid footerConfigId.');
    }
    const [result] = await pool.query<ResultSetHeader>(
      `UPDATE tblFooterConfiguration SET status = 'Inactive'
       WHERE footer_config_id = ? AND status = 'Active'`,
      [footerConfigId]
    );
    if (result.affectedRows === 0) {
      throw AppError.notFound('Active footer configuration not found.');
    }
    sendSuccess(
      response,
      { footerConfigId, status: 'Inactive' },
      'Footer configuration deactivated.'
    );
  })
);

export default router;
