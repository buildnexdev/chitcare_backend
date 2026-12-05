CREATE TABLE IF NOT EXISTS tblAccountBalanceSummary (
  summary_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT NOT NULL,
  current_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
  balance_type VARCHAR(10) NOT NULL DEFAULT 'Debit',
  as_of_date DATE NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_account_balance_summary (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
