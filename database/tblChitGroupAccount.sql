CREATE TABLE IF NOT EXISTS tblChitGroupAccount (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  group_id BIGINT NOT NULL,
  collection_account_id BIGINT NOT NULL,
  liability_account_id BIGINT NOT NULL,
  commission_income_account_id BIGINT NOT NULL,
  penalty_income_account_id BIGINT NULL,
  dividend_payable_account_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_chit_group_account (group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
