CREATE TABLE IF NOT EXISTS tblAccountOpeningBalance (
  opening_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT NOT NULL,
  opening_balance DECIMAL(14,2) NOT NULL DEFAULT 0,
  opening_balance_type VARCHAR(10) NOT NULL DEFAULT 'Debit',
  opening_balance_date DATE NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_account_opening (account_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
