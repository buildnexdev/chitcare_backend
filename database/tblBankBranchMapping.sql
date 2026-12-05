CREATE TABLE IF NOT EXISTS tblBankBranchMapping (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  bank_id BIGINT NOT NULL,
  branch_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_bank_branch (bank_id, branch_id),
  INDEX idx_bbm_bank (bank_id),
  INDEX idx_bbm_branch (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
