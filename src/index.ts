/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the index.
 */
import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { dbInitPromise, pool } from './db';
import authRoutes from './routes/auth.routes';
import branchRoutes from './routes/branch.routes';
import employeeRoutes from './routes/employee.routes';
import hrRoutes from './routes/hr.routes';
import roleRoutes from './routes/role.routes';

const app = express();
const port = Number(process.env.PORT ?? 5000);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535.');
}

/*
 * This function is used to define the allowedOrigins type.
*/
const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://localhost:8081')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '8mb' }));
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

app.get('/', (_request, response) => {
  response.json({
    name: 'Chit API',
    database: process.env.DB_NAME ?? 'chitcare_db',
    status: 'running',
  });
});

app.get('/api/health', (_request, response) => {
  response.json({ status: 'ok' });
});

app.get('/api/health/db', async (_request, response) => {
  try {
    await pool.query('SELECT 1 AS alive');
    response.json({
      status: 'ok',
      database: 'connected',
      type: 'MySQL',
      server: `${process.env.DB_HOST ?? '127.0.0.1'}:${process.env.DB_PORT ?? '3306'}`,
      db: process.env.DB_NAME ?? 'chitcare_db',
    });
  } catch (error) {
    console.error('MySQL health check failed:', error);
    response.status(503).json({
      status: 'error',
      database: 'unavailable',
      error: String(error),
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/roles', roleRoutes);

app.use(
  (
    error: unknown,
    _request: express.Request,
    response: express.Response,
    next: express.NextFunction
  ) => {
    if (response.headersSent) {
      next(error);
      return;
    }
    console.error('Unhandled API error:', error);
    response.status(500).json({ error: 'The request could not be completed.' });
  }
);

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
