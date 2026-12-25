/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 23/12/2026
 * @description Shared unique entry-code generator.
 */
import type { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { pool } from '../database/db';
import { AppError } from './AppError';

type Queryable = Pool | PoolConnection;

type UniqueCodeSpec = {
  table: string;
  column: string;
  idColumn: string;
  prefix: string;
  hyphen: boolean;
  label: string;
};

export const UNIQUE_CODE_CATALOG: Record<string, UniqueCodeSpec> = {
  member: { table: 'tblMember', column: 'member_code', idColumn: 'member_id', prefix: 'MEM', hyphen: false, label: 'Member Code' },
  pso: { table: 'tblPso', column: 'pso_number', idColumn: 'pso_id', prefix: 'PSO', hyphen: true, label: 'PSO Code' },
  chitGroup: { table: 'tblChitGroup', column: 'group_code', idColumn: 'group_id', prefix: 'CG', hyphen: true, label: 'Group Code' },
  selfChit: { table: 'tblSelfChit', column: 'self_chit_code', idColumn: 'self_chit_id', prefix: 'SCH', hyphen: true, label: 'Self Chit Code' },
  enrollment: { table: 'tblChitGroupMember', column: 'enrollment_code', idColumn: 'group_member_id', prefix: 'ENR', hyphen: true, label: 'Enrollment Code' },
  agent: { table: 'tblAgent', column: 'agent_code', idColumn: 'agent_id', prefix: 'AG', hyphen: true, label: 'Agent Code' },
  guarantor: { table: 'tblGuarantor', column: 'guarantor_code', idColumn: 'guarantor_id', prefix: 'GR', hyphen: true, label: 'Guarantor Code' },
  staff: { table: 'tblUser', column: 'employeeCode', idColumn: 'UserId', prefix: 'STF', hyphen: true, label: 'Staff Code' },
  staffDetails: { table: 'tblStaffDetails', column: 'staff_code', idColumn: 'staff_id', prefix: 'STF', hyphen: true, label: 'Staff Code' },
  fdr: { table: 'tblFdr', column: 'fdr_code', idColumn: 'fdr_id', prefix: 'FDR', hyphen: true, label: 'FDR Code' },
  commencement: { table: 'tblGroupCommencement', column: 'commencement_code', idColumn: 'commencement_id', prefix: 'CGM', hyphen: true, label: 'Commencement Code' },
  branch: { table: 'tblBranch', column: 'branchCode', idColumn: 'branchID', prefix: 'BR', hyphen: true, label: 'Branch Code' },
  bank: { table: 'tblBank', column: 'bank_code', idColumn: 'bank_id', prefix: 'BNK', hyphen: true, label: 'Bank Code' },
  account: { table: 'tblAccount', column: 'account_code', idColumn: 'account_id', prefix: 'ACC', hyphen: true, label: 'Account Code' },
  accountGroup: { table: 'tblAccountGroup', column: 'group_code', idColumn: 'group_id', prefix: 'AGR', hyphen: true, label: 'Account Group Code' },
  costCenter: { table: 'tblCostCenter', column: 'cost_center_code', idColumn: 'cost_center_id', prefix: 'CC', hyphen: true, label: 'Cost Center Code' },
  costCategory: { table: 'tblCostCategory', column: 'category_code', idColumn: 'category_id', prefix: 'CCAT', hyphen: true, label: 'Category Code' },
  narration: { table: 'tblStandardNarration', column: 'narration_code', idColumn: 'narration_id', prefix: 'NAR', hyphen: true, label: 'Narration Code' },
  transactionType: { table: 'tblTransactionType', column: 'transaction_type_code', idColumn: 'transaction_type_id', prefix: 'TT', hyphen: true, label: 'Transaction Code' },
  budget: { table: 'tblAccountBudget', column: 'budget_code', idColumn: 'budget_id', prefix: 'AB', hyphen: true, label: 'Budget Code' },
  trBook: { table: 'tblTRBook', column: 'tr_book_code', idColumn: 'tr_book_id', prefix: 'TRB', hyphen: true, label: 'TR Book Code' },
  court: { table: 'tblCourt', column: 'court_code', idColumn: 'court_id', prefix: 'CRT', hyphen: true, label: 'Court Code' },
  advocate: { table: 'tblAdvocate', column: 'advocate_code', idColumn: 'advocate_id', prefix: 'ADV', hyphen: true, label: 'Advocate Code' },
  suitCause: { table: 'tblSuitCause', column: 'suit_cause_code', idColumn: 'suit_cause_id', prefix: 'SC', hyphen: true, label: 'Suit Cause Code' },
  suitFile: { table: 'tblSuitFile', column: 'suit_file_code', idColumn: 'suit_file_id', prefix: 'SF', hyphen: true, label: 'Suit File Code' },
  legalHandover: { table: 'tblLegalHandover', column: 'handover_reference', idColumn: 'handover_id', prefix: 'LH', hyphen: true, label: 'Handover Code' },
  country: { table: 'tblPlaceCountry', column: 'country_code', idColumn: 'country_id', prefix: 'CTRY', hyphen: true, label: 'Country Code' },
  state: { table: 'tblPlaceState', column: 'state_code', idColumn: 'state_id', prefix: 'ST', hyphen: true, label: 'State Code' },
  district: { table: 'tblPlaceDistrict', column: 'district_code', idColumn: 'district_id', prefix: 'DIST', hyphen: true, label: 'District Code' },
  city: { table: 'tblPlaceCity', column: 'city_code', idColumn: 'city_id', prefix: 'CITY', hyphen: true, label: 'City Code' },
  placeRoute: { table: 'tblPlaceRoute', column: 'route_code', idColumn: 'route_id', prefix: 'PRT', hyphen: true, label: 'Route Code' },
  placeArea: { table: 'tblPlaceArea', column: 'area_code', idColumn: 'area_id', prefix: 'PAR', hyphen: true, label: 'Area Code' },
  orgArea: { table: 'tblArea', column: 'area_code', idColumn: 'area_id', prefix: 'ARA', hyphen: true, label: 'Area Code' },
  orgRoute: { table: 'tblRoute', column: 'route_code', idColumn: 'route_id', prefix: 'RTE', hyphen: true, label: 'Route Code' },
  placeBank: { table: 'tblPlaceBank', column: 'bank_code', idColumn: 'bank_id', prefix: 'PBK', hyphen: true, label: 'Place Bank Code' },
  department: { table: 'tblDepartment', column: 'department_code', idColumn: 'department_id', prefix: 'DEP', hyphen: true, label: 'Department Code' },
  designation: { table: 'tblDesignation', column: 'designation_code', idColumn: 'designation_id', prefix: 'DSG', hyphen: true, label: 'Designation Code' },
  role: { table: 'tblRole', column: 'roleCode', idColumn: 'roleID', prefix: 'ROL', hyphen: true, label: 'Role Code' },
  leaveType: { table: 'tblLeaveType', column: 'leaveCode', idColumn: 'leaveTypeID', prefix: 'LVT', hyphen: true, label: 'Leave Code' },
  leaveApplication: { table: 'tblLeaveApplication', column: 'entry_code', idColumn: 'leaveApplicationID', prefix: 'LVA', hyphen: true, label: 'Application Code' },
  memberReceipt: { table: 'tblReceipt', column: 'entry_code', idColumn: 'receipt_id', prefix: 'MRC', hyphen: true, label: 'Receipt Code' },
  receiptCancellation: { table: 'tblReceiptCancellation', column: 'entry_code', idColumn: 'cancellation_id', prefix: 'RCC', hyphen: true, label: 'Cancellation Code' },
  subscriptionRefund: { table: 'tblSubscriptionRefund', column: 'entry_code', idColumn: 'refund_id', prefix: 'SRF', hyphen: true, label: 'Refund Code' },
  subRefPayment: { table: 'tblSubRefPayment', column: 'entry_code', idColumn: 'payment_id', prefix: 'SRP', hyphen: true, label: 'Payment Code' },
  bidOffer: { table: 'tblBidOfferLetter', column: 'entry_code', idColumn: 'bid_offer_id', prefix: 'BOL', hyphen: true, label: 'Offer Code' },
  auctionEntry: { table: 'tblAuctionEntry', column: 'entry_code', idColumn: 'auction_entry_id', prefix: 'AUC', hyphen: true, label: 'Auction Code' },
  bidPayment: { table: 'tblBidPayment', column: 'entry_code', idColumn: 'payment_id', prefix: 'BPY', hyphen: true, label: 'Payment Code' },
  memberRemoval: { table: 'tblMemberRemoval', column: 'entry_code', idColumn: 'removal_id', prefix: 'RMV', hyphen: true, label: 'Removal Code' },
  memberTransfer: { table: 'tblMemberTransfer', column: 'entry_code', idColumn: 'transfer_id', prefix: 'TRF', hyphen: true, label: 'Transfer Code' },
  removalPayment: { table: 'tblRemovalPayment', column: 'entry_code', idColumn: 'payment_id', prefix: 'RMP', hyphen: true, label: 'Payment Code' },
  badDebit: { table: 'tblBadDebitDeclaration', column: 'entry_code', idColumn: 'declaration_id', prefix: 'BDD', hyphen: true, label: 'Declaration Code' },
  bidAdvance: { table: 'tblBidAdvance', column: 'entry_code', idColumn: 'advance_id', prefix: 'BAD', hyphen: true, label: 'Advance Code' },
  creditBalanceReturn: { table: 'tblCreditBalanceReturn', column: 'entry_code', idColumn: 'return_id', prefix: 'CBR', hyphen: true, label: 'Return Code' },
  reallotment: { table: 'tblReallotment', column: 'entry_code', idColumn: 'reallotment_id', prefix: 'RAL', hyphen: true, label: 'Reallotment Code' },
  penalty: { table: 'tblPenalty', column: 'entry_code', idColumn: 'penalty_id', prefix: 'PNL', hyphen: true, label: 'Penalty Code' },
  suretyIssue: { table: 'tblSuretyFormIssue', column: 'entry_code', idColumn: 'issue_id', prefix: 'SFI', hyphen: true, label: 'Surety Code' },
  suretySubmission: { table: 'tblSuretyFormSubmission', column: 'entry_code', idColumn: 'submission_id', prefix: 'SFS', hyphen: true, label: 'Surety Code' },
  suretyApproval: { table: 'tblSuretyFormApproval', column: 'entry_code', idColumn: 'approval_id', prefix: 'SFA', hyphen: true, label: 'Surety Code' },
  chitPledge: { table: 'tblChitPledge', column: 'entry_code', idColumn: 'pledge_id', prefix: 'PLG', hyphen: true, label: 'Pledge Code' },
  commissionBill: { table: 'tblAgentCommissionBill', column: 'entry_code', idColumn: 'bill_id', prefix: 'ACB', hyphen: true, label: 'Bill Code' },
  commissionPayment: { table: 'tblAgentCommissionPayment', column: 'entry_code', idColumn: 'payment_id', prefix: 'ACP', hyphen: true, label: 'Payment Code' },
  agentAdvance: { table: 'tblAgentAdvancePayment', column: 'entry_code', idColumn: 'payment_id', prefix: 'ACA', hyphen: true, label: 'Advance Code' },
  accountVoucher: { table: 'tblAccountVoucher', column: 'entry_code', idColumn: 'voucher_id', prefix: 'VCH', hyphen: true, label: 'Voucher Code' },
  suitExpense: { table: 'tblSuitFileExpense', column: 'entry_code', idColumn: 'expense_id', prefix: 'SFE', hyphen: true, label: 'Expense Code' },
  suitEpDeclaration: { table: 'tblSuitFileEpDeclaration', column: 'entry_code', idColumn: 'ep_id', prefix: 'EPD', hyphen: true, label: 'EP Code' },
  suitEpAttachment: { table: 'tblSuitFileEpAttachment', column: 'entry_code', idColumn: 'attachment_id', prefix: 'EPA', hyphen: true, label: 'EP Code' },
  suitSettlement: { table: 'tblSuitFileSettlement', column: 'entry_code', idColumn: 'settlement_id', prefix: 'SST', hyphen: true, label: 'Settlement Code' },
  suitEpClosing: { table: 'tblSuitFileEpClosing', column: 'entry_code', idColumn: 'closing_id', prefix: 'EPC', hyphen: true, label: 'EP Code' },
  suitReceipt: { table: 'tblSuitFileReceipt', column: 'entry_code', idColumn: 'receipt_id', prefix: 'SFR', hyphen: true, label: 'Receipt Code' },
  courtDiary: { table: 'tblCourtDairy', column: 'entry_code', idColumn: 'dairy_id', prefix: 'CDY', hyphen: true, label: 'Diary Code' },
  suitDecree: { table: 'tblSuitFileDecree', column: 'entry_code', idColumn: 'decree_id', prefix: 'SFD', hyphen: true, label: 'Decree Code' },
  issuedCheque: { table: 'tblIssuedCheque', column: 'entry_code', idColumn: 'issued_cheque_id', prefix: 'ICH', hyphen: true, label: 'Cheque Code' },
  staffTrBook: { table: 'tblStaffTRBookEntry', column: 'entry_code', idColumn: 'entry_id', prefix: 'TRE', hyphen: true, label: 'TR Book Code' },
  staffTrIssue: { table: 'tblStaffTRBookIssue', column: 'entry_code', idColumn: 'issue_id', prefix: 'TBI', hyphen: true, label: 'Issue Code' },
  footer: { table: 'tblReportFooter', column: 'entry_code', idColumn: 'footer_id', prefix: 'FTR', hyphen: true, label: 'Footer Code' },
};

const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/;

const specFor = (entity: string) => {
  const spec = UNIQUE_CODE_CATALOG[entity];
  if (!spec) throw AppError.invalid('Unknown unique code entity.');
  if (!IDENT.test(spec.table) || !IDENT.test(spec.column) || !IDENT.test(spec.idColumn)) {
    throw AppError.invalid('Invalid unique code source.');
  }
  return spec;
};

export const formatUniqueCode = (prefix: string, next: number, hyphen: boolean) => {
  const digits = String(Math.max(1, next)).padStart(3, '0');
  return hyphen ? `${prefix}-${digits}` : `${prefix}${digits}`;
};

const readSuffix = (code: string, prefix: string) => {
  const text = String(code ?? '').trim().toUpperCase();
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = text.match(new RegExp(`^${escaped}-?(\\d+)$`));
  if (!match) return 0;
  const value = Number(match[1]);
  return Number.isInteger(value) ? value : 0;
};

export const peekNextUniqueCode = async (entity: string, db: Queryable = pool) => {
  const spec = specFor(entity);

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT \`${spec.column}\` AS code FROM \`${spec.table}\``
  );
  const highest = rows.reduce((max, row) => Math.max(max, readSuffix(String(row.code ?? ''), spec.prefix)), 0);
  return {
    entity,
    label: spec.label,
    code: formatUniqueCode(spec.prefix, highest + 1, spec.hyphen),
  };
};

export const allocateUniqueCode = async (entity: string, db: Queryable = pool) => {
  specFor(entity);

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const next = await peekNextUniqueCode(entity, db);
    const spec = UNIQUE_CODE_CATALOG[entity];
    const [existing] = await db.query<RowDataPacket[]>(
      `SELECT 1 AS ok FROM \`${spec.table}\` WHERE \`${spec.column}\` = ? LIMIT 1`,
      [next.code]
    );
    if (!existing[0]) return next.code;
  }

  throw AppError.exists('Unable to allocate a unique code.');
};

export const stampUniqueCode = async (entity: string, id: number, db: Queryable = pool) => {
  const spec = specFor(entity);
  const recordId = Number(id);
  if (!Number.isInteger(recordId) || recordId < 1) {
    throw AppError.invalid('Invalid unique code record.');
  }

  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT \`${spec.column}\` AS code FROM \`${spec.table}\` WHERE \`${spec.idColumn}\` = ? LIMIT 1`,
    [recordId]
  );
  if (!rows[0]) throw AppError.notFound('Unique code record not found.');
  const current = String(rows[0].code ?? '').trim();
  if (current) return current;

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = await allocateUniqueCode(entity, db);
    try {
      const [result] = await db.query<ResultSetHeader>(
        `UPDATE \`${spec.table}\`
         SET \`${spec.column}\` = ?
         WHERE \`${spec.idColumn}\` = ?
           AND (\`${spec.column}\` IS NULL OR \`${spec.column}\` = '')`,
        [code, recordId]
      );
      if (result.affectedRows > 0) return code;
      const [again] = await db.query<RowDataPacket[]>(
        `SELECT \`${spec.column}\` AS code FROM \`${spec.table}\` WHERE \`${spec.idColumn}\` = ? LIMIT 1`,
        [recordId]
      );
      const saved = String(again[0]?.code ?? '').trim();
      if (saved) return saved;
    } catch (error: unknown) {
      if ((error as { code?: string })?.code !== 'ER_DUP_ENTRY') throw error;
    }
  }

  throw AppError.exists('Unable to allocate a unique code.');
};

export const readStoredUniqueCode = async (entity: string, id: number, db: Queryable = pool) => {
  const spec = specFor(entity);
  const recordId = Number(id);
  if (!Number.isInteger(recordId) || recordId < 1) {
    throw AppError.invalid('Invalid unique code record.');
  }
  const code = await stampUniqueCode(entity, recordId, db);
  return { entity, label: spec.label, code };
};
