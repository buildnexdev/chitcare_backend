CREATE TABLE IF NOT EXISTS tblAccountBranchMapping (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  account_id BIGINT NOT NULL,
  branch_id BIGINT NOT NULL,
  branch_account_code VARCHAR(30) NULL,
  is_default TINYINT(1) NOT NULL DEFAULT 0,
  allow_branch_transactions TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_account_branch (account_id, branch_id),
  INDEX idx_account_branch_map_account (account_id),
  INDEX idx_account_branch_map_branch (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
