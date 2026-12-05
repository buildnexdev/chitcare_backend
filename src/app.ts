import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import path from 'node:path';
import { pool } from './database/db';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import accountGroupRoutes from './modules/account-groups/accountGroup.routes';
import accountRoutes from './modules/accounts/account.routes';
import agentRoutes from './modules/agents/agent.routes';
import costCategoryRoutes from './modules/cost-categories/costCategory.routes';
import costCenterRoutes from './modules/cost-centers/costCenter.routes';
import standardNarrationRoutes from './modules/standard-narrations/standardNarration.routes';
import transactionTypeRoutes from './modules/transaction-types/transactionType.routes';
import accountBudgetRoutes from './modules/account-budgets/accountBudget.routes';
import bankRoutes from './modules/banks/bank.routes';
import trBookRoutes from './modules/tr-books/trBook.routes';
import placesRoutes from './modules/places';
import suiteFileRoutes from './modules/suite-file';
import areaRoutes from './modules/areas/area.routes';
import authRoutes from './modules/auth/auth.routes';
import branchSettingsRoutes from './modules/branch-settings/branchSettings.routes';
import generalSettingsRoutes from './modules/general-settings/generalSettings.routes';
import accountsPostingRoutes from './modules/accounts-posting/accountsPosting.routes';
import footerConfigurationRoutes from './modules/footer-configuration/footerConfiguration.routes';
import receiptCancellationRoutes from './modules/receipt-cancellation/receiptCancellation.routes';
import accessUsersRoutes from './modules/access-users/accessUsers.routes';
import accessControlRoutes from './modules/access-control/accessControl.routes';
import loginHistoryRoutes from './modules/login-history/loginHistory.routes';
import auditLogsRoutes from './modules/audit-logs/auditLogs.routes';
import branchRoutes from './modules/branches/branch.routes';
import chitGroupRoutes from './modules/chit-groups/chitGroup.routes';
import psoRoutes from './modules/pso/pso.routes';
import fdrRoutes from './modules/fdr/fdr.routes';
import groupCommencementRoutes from './modules/group-commencement/groupCommencement.routes';
import groupSubscriberRoutes from './modules/group-subscribers/groupSubscriber.routes';
import departmentRoutes from './modules/departments/department.routes';
import designationRoutes from './modules/designations/designation.routes';
import employeeRoutes from './modules/hr/employee.routes';
import hrRoutes from './modules/hr/hr.routes';
import guarantorRoutes from './modules/guarantors/guarantor.routes';
import memberRoutes from './modules/members/member.routes';
import roleRoutes from './modules/roles/role.routes';
import routeRoutes from './modules/routes/route.routes';
import { ApiStatus } from './shared/apiStatus';
import { sendSuccess } from './shared/apiResponse';

const app = express();

const allowedOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: '8mb' }));
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

app.get('/', (_request, response) => {
  sendSuccess(response, {
    name: 'Chit API',
    database: process.env.DB_NAME ?? 'chitcare_db',
    auth: {
      algorithm: 'HS256',
      tokenType: 'Bearer',
    },
  });
});

app.get('/api/health', (_request, response) => {
  sendSuccess(response, { healthy: true });
});

app.get('/api/health/db', async (_request, response, next) => {
  try {
    await pool.query('SELECT 1 AS alive');
    sendSuccess(response, {
      database: 'connected',
      type: 'MySQL',
      server: `${process.env.DB_HOST ?? '127.0.0.1'}:${process.env.DB_PORT ?? '3306'}`,
      db: process.env.DB_NAME ?? 'chitcare_db',
    });
  } catch (error) {
    next(error);
  }
});

app.get('/api/meta/status-codes', (_request, response) => {
  sendSuccess(response, {
    codes: [
      { status: ApiStatus.NO_DATA, meaning: 'No data found', http: 200 },
      { status: ApiStatus.SUCCESS, meaning: 'Success', http: 200 },
      { status: ApiStatus.ALREADY_EXISTS, meaning: 'Already exists', http: 409 },
      { status: ApiStatus.VALIDATION_ERROR, meaning: 'Validation error', http: 422 },
      { status: ApiStatus.UNAUTHORIZED, meaning: 'Unauthorized', http: 401 },
      { status: ApiStatus.FORBIDDEN, meaning: 'Forbidden / No permission', http: 403 },
      { status: ApiStatus.INVALID_REQUEST, meaning: 'Invalid request', http: 400 },
      { status: ApiStatus.NOT_FOUND, meaning: 'Not found', http: 404 },
      { status: ApiStatus.SERVER_ERROR, meaning: 'Server / API error', http: 500 },
    ],
    envelope: { status: 'number', message: 'string', data: 'object|array|null' },
  });
});

app.use('/api/auth', authRoutes);
app.use('/api/hr', hrRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/branch-settings', branchSettingsRoutes);
app.use('/api/general-settings', generalSettingsRoutes);
app.use('/api/accounts-posting', accountsPostingRoutes);
app.use('/api/footer-configuration', footerConfigurationRoutes);
app.use('/api/receipt-cancellation', receiptCancellationRoutes);
app.use('/api/access-users', accessUsersRoutes);
app.use('/api/access-control', accessControlRoutes);
app.use('/api/login-history', loginHistoryRoutes);
app.use('/api/audit-logs', auditLogsRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/designations', designationRoutes);
app.use('/api/areas', areaRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/chit-groups', chitGroupRoutes);
app.use('/api/pso', psoRoutes);
app.use('/api/fdr', fdrRoutes);
app.use('/api/group-commencements', groupCommencementRoutes);
app.use('/api/group-subscribers', groupSubscriberRoutes);
app.use('/api/guarantors', guarantorRoutes);
app.use('/api/agents', agentRoutes);
app.use('/api/account-groups', accountGroupRoutes);
app.use('/api/accounts', accountRoutes);
app.use('/api/cost-categories', costCategoryRoutes);
app.use('/api/cost-centers', costCenterRoutes);
app.use('/api/standard-narrations', standardNarrationRoutes);
app.use('/api/transaction-types', transactionTypeRoutes);
app.use('/api/account-budgets', accountBudgetRoutes);
app.use('/api/banks', bankRoutes);
app.use('/api/tr-books', trBookRoutes);
app.use('/api/places', placesRoutes);
app.use('/api/suite-file', suiteFileRoutes);
app.use('/api/roles', roleRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
