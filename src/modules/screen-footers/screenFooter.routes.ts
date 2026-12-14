/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the screen footer routes for the screen footers.
 */
import { Router } from 'express';
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { requireAuthentication } from '../../middlewares/auth';
import { asyncHandler } from '../../middlewares/errorHandler';
import { pool } from '../../database/db';
import { AppError } from '../../shared/AppError';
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
 * This function is used to define the titleCase type.
*/
const titleCase = (value: string) =>
  value
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (char) => char.toUpperCase());

router.use(requireAuthentication);

router.get(
  '/catalog',
  asyncHandler(async (_request, response) => {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT module_key, module_name, sub_module_key, sub_module_name, page_key, page_name
       FROM tblPermission
       WHERE status = 'Active'
       ORDER BY sort_order ASC, permission_id ASC`
    );

    const modules = new Map<
      string,
      {
        moduleKey: string;
        moduleName: string;
        subModules: Map<string, { subModule: string; screens: Array<{ screenKey: string; screenName: string }> }>;
      }
    >();

    for (const row of rows) {
      const moduleKey = String(row.module_key);
      const moduleName = String(row.module_name || moduleKey);
      const pageKey = String(row.page_key || '');
      const pageName = String(row.page_name || pageKey);
      if (!pageKey) continue;

      if (!modules.has(moduleKey)) {
        modules.set(moduleKey, {
          moduleKey,
          moduleName,
          subModules: new Map(),
        });
      }
      const module = modules.get(moduleKey)!;
      const subModule = String(row.sub_module_name || titleCase(pageKey.split('-')[0] || moduleName));
      if (!module.subModules.has(subModule)) {
        module.subModules.set(subModule, { subModule, screens: [] });
      }
      const bucket = module.subModules.get(subModule)!;
      if (!bucket.screens.some((screen) => screen.screenKey === pageKey)) {
        bucket.screens.push({ screenKey: pageKey, screenName: pageName });
      }
    }

    const data = Array.from(modules.values()).map((module) => ({
      moduleKey: module.moduleKey,
      moduleName: module.moduleName,
      subModules: Array.from(module.subModules.values()),
    }));

    sendSuccess(response, data);
  })
);

router.get(
  '/',
  asyncHandler(async (request, response) => {
    const moduleKey = emptyToNull(request.query.moduleKey);
    const subModule = emptyToNull(request.query.subModule);
    if (!moduleKey || !subModule) {
      throw AppError.validation('moduleKey and subModule are required.');
    }

    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM tblScreenFooterConfig
       WHERE module_key = ? AND sub_module = ? AND status = 'Active'`,
      [moduleKey, subModule]
    );

    sendSuccess(
      response,
      rows.map((row) => ({
        screenFooterId: Number(row.screen_footer_id),
        moduleKey: row.module_key,
        moduleName: row.module_name,
        subModule: row.sub_module,
        screenKey: row.screen_key,
        screenName: row.screen_name,
        footerText: row.footer_text ?? '',
        selected: Boolean(row.selected),
      }))
    );
  })
);

router.put(
  '/bulk',
  asyncHandler(async (request, response) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const moduleKey = emptyToNull(body.moduleKey);
    const moduleName = emptyToNull(body.moduleName) || moduleKey;
    const subModule = emptyToNull(body.subModule);
    const items = Array.isArray(body.items) ? body.items : [];

    if (!moduleKey || !subModule) {
      throw AppError.validation('moduleKey and subModule are required.');
    }

    for (const raw of items) {
      const item = (raw ?? {}) as Record<string, unknown>;
      const screenKey = emptyToNull(item.screenKey);
      const screenName = emptyToNull(item.screenName) || screenKey;
      const footerText = emptyToNull(item.footerText) || '';
      const selected = item.selected === false || item.selected === 0 ? 0 : 1;
      if (!screenKey) continue;

      await pool.query<ResultSetHeader>(
        `INSERT INTO tblScreenFooterConfig (
           module_key, module_name, sub_module, screen_key, screen_name, footer_text, selected, status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Active')
         ON DUPLICATE KEY UPDATE
           module_name = VALUES(module_name),
           screen_name = VALUES(screen_name),
           footer_text = VALUES(footer_text),
           selected = VALUES(selected),
           status = 'Active'`,
        [moduleKey, moduleName, subModule, screenKey, screenName, footerText, selected]
      );
    }

    sendSuccess(response, { saved: items.length }, 'Footer configuration saved successfully.');
  })
);

export default router;
