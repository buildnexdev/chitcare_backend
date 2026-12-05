CREATE TABLE IF NOT EXISTS tblAccountBankDetail (
  bank_detail_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT NOT NULL,
  bank_name VARCHAR(150) NOT NULL,
  bank_branch VARCHAR(150) NULL,
  account_holder_name VARCHAR(150) NOT NULL,
  bank_account_number_encrypted TEXT NOT NULL,
  bank_account_number_last4 VARCHAR(4) NULL,
  ifsc_code VARCHAR(20) NOT NULL,
  bank_account_type VARCHAR(30) NOT NULL DEFAULT 'Savings',
  upi_id VARCHAR(100) NULL,
  opening_bank_balance DECIMAL(14,2) NULL,
  bank_reconciliation TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_account_bank (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
