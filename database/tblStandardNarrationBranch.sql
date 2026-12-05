CREATE TABLE IF NOT EXISTS tblStandardNarrationBranch (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  narration_id BIGINT NOT NULL,
  branch_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_narration_branch (narration_id, branch_id),
  INDEX idx_snb_narration (narration_id),
  INDEX idx_snb_branch (branch_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
