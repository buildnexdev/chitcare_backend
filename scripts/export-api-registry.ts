/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the export api registry.
 */
import 'dotenv/config';
import app from '../src/app';
import { exportApiRegistry } from '../src/shared/apiSecurity/exportRegistry';

const result = exportApiRegistry(app);
console.log(`[api-security] ${result.count} APIs -> ${result.csvFile}`);
console.log(`[api-security] web registry -> ${result.frontendFile}${result.changed ? ' (updated)' : ' (unchanged)'}`);
process.exit(0);
