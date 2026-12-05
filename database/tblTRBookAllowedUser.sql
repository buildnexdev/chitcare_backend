CREATE TABLE IF NOT EXISTS tblTRBookAllowedUser (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  tr_book_id BIGINT NOT NULL,
  user_id BIGINT NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_tr_book_user (tr_book_id, user_id),
  INDEX idx_trbau_book (tr_book_id),
  INDEX idx_trbau_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
