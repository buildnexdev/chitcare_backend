CREATE TABLE IF NOT EXISTS tblTransactionTypeBranch (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  transaction_type_id BIGINT NOT NULL,
  branch_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tt_branch (transaction_type_id, branch_id),
  INDEX idx_ttb_type (transaction_type_id),
  INDEX idx_ttb_branch (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
