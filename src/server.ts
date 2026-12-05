import 'dotenv/config';
import app from './app';
import { dbInitPromise } from './database/db';

const port = Number(process.env.PORT ?? 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

dbInitPromise
  .then(() => {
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
