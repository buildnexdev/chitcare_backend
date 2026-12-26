/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file is used to create the app for the HR modules.
 */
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
import {
  staffTrBookEntryRoutes,
  staffTrBookIssueRoutes,
} from './modules/staff-tr-books';
import placesRoutes from './modules/places';
import suiteFileRoutes from './modules/suite-file';
import areaRoutes from './modules/areas/area.routes';
import authRoutes from './modules/auth/auth.routes';
import branchSettingsRoutes from './modules/branch-settings/branchSettings.routes';
import generalSettingsRoutes from './modules/general-settings/generalSettings.routes';
import accountsPostingRoutes from './modules/accounts-posting/accountsPosting.routes';
import footerConfigurationRoutes from './modules/footer-configuration/footerConfiguration.routes';
import reportFooterRoutes from './modules/report-footers/reportFooter.routes';
import screenFooterRoutes from './modules/screen-footers/screenFooter.routes';
import wrongPostingRoutes from './modules/wrong-postings/wrongPosting.routes';
import databaseBackupRoutes from './modules/database-backups/databaseBackup.routes';
import receiptCancellationRoutes from './modules/receipt-cancellation/receiptCancellation.routes';
import enrollmentReportRoutes from './modules/enrollment-reports/enrollmentReport.routes';
import collectionReportRoutes from './modules/collection-reports/collectionReport.routes';
import auctionReportRoutes from './modules/auction-reports/auctionReport.routes';
import outstandingReportRoutes from './modules/outstanding-reports/outstandingReport.routes';
import chequeReportRoutes from './modules/cheque-reports/chequeReport.routes';
import adjustmentReportRoutes from './modules/adjustment-reports/adjustmentReport.routes';
import removalReportRoutes from './modules/removal-reports/removalReport.routes';
import paymentReportRoutes from './modules/payment-reports/paymentReport.routes';
import agentReportRoutes from './modules/agent-reports/agentReport.routes';
import noticeReportRoutes from './modules/notice-reports/noticeReport.routes';
import accountReportRoutes from './modules/account-reports/accountReport.routes';
import newReportRoutes from './modules/new-reports/newReport.routes';
import consolidationReportRoutes from './modules/consolidation-reports/consolidationReport.routes';
import memberReceiptRoutes from './modules/member-receipts';
import subscriptionRefundRoutes from './modules/subscription-refunds';
import subRefPaymentRoutes from './modules/sub-ref-payments';
import receivedChequeRoutes from './modules/received-cheques';
import bidOfferLetterRoutes from './modules/bid-offer-letters';
import auctionEntryRoutes from './modules/auction-entries';
import issuedChequeRoutes from './modules/issued-cheques';
import bidPaymentRoutes from './modules/bid-payments';
import memberRemovalRoutes from './modules/member-removals';
import memberTransferRoutes from './modules/member-transfers';
import removalPaymentRoutes from './modules/removal-payments';
import badDebitDeclarationRoutes from './modules/bad-debit-declarations';
import bidAdvanceRoutes from './modules/bid-advances';
import creditBalanceReturnRoutes from './modules/credit-balance-returns';
import reallotmentRoutes from './modules/reallotments';
import penaltyRoutes from './modules/penalties';
import suretyFormIssueRoutes from './modules/surety-form-issues';
import suretyFormSubmissionRoutes from './modules/surety-form-submissions';
import suretyFormApprovalRoutes from './modules/surety-form-approvals';
import chitPledgeRoutes from './modules/chit-pledges';
import agentCommissionBillRoutes from './modules/agent-commission-bills';
import agentCommissionPaymentRoutes from './modules/agent-commission-payments';
import agentAdvancePaymentRoutes from './modules/agent-advance-payments';
import accountVoucherRoutes from './modules/account-vouchers';
import suitFileExpenseRoutes from './modules/suit-file-expenses';
import courtDairyRoutes from './modules/court-dairy';
import suitFileDecreeRoutes from './modules/suit-file-decrees';
import suitFileEpDeclarationRoutes from './modules/suit-file-ep-declarations';
import suitFileEpAttachmentRoutes from './modules/suit-file-ep-attachments';
import suitFileSettlementRoutes from './modules/suit-file-settlements';
import suitFileEpClosingRoutes from './modules/suit-file-ep-closings';
import suitFileReceiptRoutes from './modules/suit-file-receipts';
import posRoutes from './modules/pos';
import accessUsersRoutes from './modules/access-users/accessUsers.routes';
import accessControlRoutes from './modules/access-control/accessControl.routes';
import loginHistoryRoutes from './modules/login-history/loginHistory.routes';
import auditLogsRoutes from './modules/audit-logs/auditLogs.routes';
import branchRoutes from './modules/branches/branch.routes';
import chitGroupRoutes from './modules/chit-groups/chitGroup.routes';
import psoRoutes from './modules/pso/pso.routes';
import uniqueCodeRoutes from './modules/unique-codes/uniqueCode.routes';
import fdrRoutes from './modules/fdr/fdr.routes';
import groupCommencementRoutes from './modules/group-commencement/groupCommencement.routes';
import groupSubscriberRoutes from './modules/group-subscribers/groupSubscriber.routes';
import selfChitRoutes from './modules/self-chits/selfChit.routes';
import departmentRoutes from './modules/departments/department.routes';
import designationRoutes from './modules/designations/designation.routes';
import employeeRoutes from './modules/hr/employee.routes';
import staffRoutes from './modules/staff/staff.routes';
import hrRoutes from './modules/hr/hr.routes';
import attendanceRoutes from './modules/hr/attendance.routes';
import leaveRoutes from './modules/hr/leave.routes';
import payrollRoutes from './modules/hr/payroll.routes';
import supportRoutes from './modules/support/support.routes';
import hrReportRoutes from './modules/hr/hrReports.routes';
import guarantorRoutes from './modules/guarantors/guarantor.routes';
import memberRoutes from './modules/members/member.routes';
import memberAppRoutes from './modules/member-app/memberApp.routes';
import publicWebsiteRoutes from './modules/public-website/publicWebsite.routes';
import websiteEnquiryRoutes from './modules/website-enquiries/websiteEnquiry.routes';
import dashboardRoutes from './modules/dashboard/dashboard.routes';
import dashboardOverviewRoutes from './modules/dashboard/dashboardOverview.routes';
import roleRoutes from './modules/roles/role.routes';
import routeRoutes from './modules/routes/route.routes';
import { corsMiddleware } from './shared/cors';
import { createApiSecurity } from './shared/apiSecurity/middleware';
import { ApiStatus } from './shared/apiStatus';
import { sendSuccess } from './shared/apiResponse';

/* Create the app */
const app = express();

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(corsMiddleware);
app.use(express.json({ limit: '50mb' }));
app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));
/* Encrypted request payloads (<ApiName>Token) and signed responses (statusCode + JWT). */
app.use('/api', createApiSecurity(app));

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
  sendSuccess(response, { healthy: true, memberApp: true });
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
app.use('/api/attendance', attendanceRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/hr-reports', hrReportRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/staff', staffRoutes);
app.use('/api/branches', branchRoutes);
app.use('/api/branch-settings', branchSettingsRoutes);
app.use('/api/general-settings', generalSettingsRoutes);
app.use('/api/accounts-posting', accountsPostingRoutes);
app.use('/api/footer-configuration', footerConfigurationRoutes);
app.use('/api/report-footers', reportFooterRoutes);
app.use('/api/screen-footers', screenFooterRoutes);
app.use('/api/wrong-postings', wrongPostingRoutes);
app.use('/api/database-backups', databaseBackupRoutes);
app.use('/api/receipt-cancellation', receiptCancellationRoutes);
app.use('/api/enrollment-reports', enrollmentReportRoutes);
app.use('/api/collection-reports', collectionReportRoutes);
app.use('/api/auction-reports', auctionReportRoutes);
app.use('/api/outstanding-reports', outstandingReportRoutes);
app.use('/api/cheque-reports', chequeReportRoutes);
app.use('/api/adjustment-reports', adjustmentReportRoutes);
app.use('/api/removal-reports', removalReportRoutes);
app.use('/api/payment-reports', paymentReportRoutes);
app.use('/api/agent-reports', agentReportRoutes);
app.use('/api/notice-reports', noticeReportRoutes);
app.use('/api/account-reports', accountReportRoutes);
app.use('/api/new-reports', newReportRoutes);
app.use('/api/consolidation-reports', consolidationReportRoutes);
app.use('/api/member-receipts', memberReceiptRoutes);
app.use('/api/subscription-refunds', subscriptionRefundRoutes);
app.use('/api/sub-ref-payments', subRefPaymentRoutes);
app.use('/api/received-cheques', receivedChequeRoutes);
app.use('/api/bid-offer-letters', bidOfferLetterRoutes);
app.use('/api/auction-entries', auctionEntryRoutes);
app.use('/api/issued-cheques', issuedChequeRoutes);
app.use('/api/bid-payments', bidPaymentRoutes);
app.use('/api/member-removals', memberRemovalRoutes);
app.use('/api/member-transfers', memberTransferRoutes);
app.use('/api/removal-payments', removalPaymentRoutes);
app.use('/api/bad-debit-declarations', badDebitDeclarationRoutes);
app.use('/api/bid-advances', bidAdvanceRoutes);
app.use('/api/credit-balance-returns', creditBalanceReturnRoutes);
app.use('/api/reallotments', reallotmentRoutes);
app.use('/api/penalties', penaltyRoutes);
app.use('/api/surety-form-issues', suretyFormIssueRoutes);
app.use('/api/surety-form-submissions', suretyFormSubmissionRoutes);
app.use('/api/surety-form-approvals', suretyFormApprovalRoutes);
app.use('/api/chit-pledges', chitPledgeRoutes);
app.use('/api/agent-commission-bills', agentCommissionBillRoutes);
app.use('/api/agent-commission-payments', agentCommissionPaymentRoutes);
app.use('/api/agent-advance-payments', agentAdvancePaymentRoutes);
app.use('/api/account-vouchers', accountVoucherRoutes);
app.use('/api/suit-file-expenses', suitFileExpenseRoutes);
app.use('/api/court-dairy', courtDairyRoutes);
app.use('/api/suit-file-decrees', suitFileDecreeRoutes);
app.use('/api/suit-file-ep-declarations', suitFileEpDeclarationRoutes);
app.use('/api/suit-file-ep-attachments', suitFileEpAttachmentRoutes);
app.use('/api/suit-file-settlements', suitFileSettlementRoutes);
app.use('/api/suit-file-ep-closings', suitFileEpClosingRoutes);
app.use('/api/suit-file-receipts', suitFileReceiptRoutes);
app.use('/api/pos', posRoutes);
app.use('/api/access-users', accessUsersRoutes);
app.use('/api/access-control', accessControlRoutes);
app.use('/api/login-history', loginHistoryRoutes);
app.use('/api/audit-logs', auditLogsRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/designations', designationRoutes);
app.use('/api/areas', areaRoutes);
app.use('/api/routes', routeRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/member-app', memberAppRoutes);
app.use('/api/public', publicWebsiteRoutes);
app.use('/api/website-enquiries', websiteEnquiryRoutes);
app.use('/api/dashboard', dashboardOverviewRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/chit-groups', chitGroupRoutes);
app.use('/api/pso', psoRoutes);
app.use('/api/unique-codes', uniqueCodeRoutes);
app.use('/api/fdr', fdrRoutes);
app.use('/api/group-commencements', groupCommencementRoutes);
app.use('/api/group-subscribers', groupSubscriberRoutes);
app.use('/api/self-chits', selfChitRoutes);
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
app.use('/api/staff-tr-book-entries', staffTrBookEntryRoutes);
app.use('/api/staff-tr-book-issues', staffTrBookIssueRoutes);
app.use('/api/places', placesRoutes);
app.use('/api/suite-file', suiteFileRoutes);
app.use('/api/roles', roleRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
