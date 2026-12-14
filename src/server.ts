/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the server.
 */
import 'dotenv/config';
import app from './app';
import { dbInitPromise } from './database/db';
import { exportApiRegistry } from './shared/apiSecurity/exportRegistry';

const port = Number(process.env.PORT ?? 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

dbInitPromise
  .then(() => {
    if (process.env.NODE_ENV !== 'production') {
      try {
        const result = exportApiRegistry(app);
        console.log(`[api-security] ${result.count} APIs registered${result.changed ? ' (web registry + CSV updated)' : ''}`);
      } catch (error) {
        console.error('[api-security] Could not export the API registry:', error);
      }
    }
    app.listen(port, () => {
      console.log(
        `[server] Chit API running on http://localhost:${port} (MySQL: ${process.env.DB_NAME ?? 'chitcare_db'})`
      );
    });
  })
  .catch((error) => {
    console.error('[server] Failed to initialize database on startup:', error);
    process.exit(1);
  });
