CREATE TABLE IF NOT EXISTS tblTRBookAllowedRole (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tr_book_id BIGINT NOT NULL,
  role_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tr_book_role (tr_book_id, role_id),
  INDEX idx_trbar_book (tr_book_id),
  INDEX idx_trbar_role (role_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
