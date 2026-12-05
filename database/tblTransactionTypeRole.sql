CREATE TABLE IF NOT EXISTS tblTransactionTypeRole (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  transaction_type_id BIGINT NOT NULL,
  role_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tt_role (transaction_type_id, role_id),
  INDEX idx_ttr_type (transaction_type_id),
  INDEX idx_ttr_role (role_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
