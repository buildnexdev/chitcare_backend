CREATE TABLE IF NOT EXISTS tblTransactionTypeUser (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  transaction_type_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tt_user (transaction_type_id, user_id),
  INDEX idx_ttu_type (transaction_type_id),
  INDEX idx_ttu_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
