CREATE TABLE IF NOT EXISTS tblAccountVoucherLine (
  line_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  voucher_id BIGINT NOT NULL,
  account_id BIGINT NULL,
  account_name VARCHAR(180) NOT NULL DEFAULT '',
  narration TEXT NULL,
  amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  cheque_number VARCHAR(60) NULL,
  cheque_date DATE NULL,
  cheque_bank VARCHAR(120) NULL,
  cheque_place VARCHAR(120) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  INDEX idx_acct_voucher_line_voucher (voucher_id),
  CONSTRAINT fk_acct_voucher_line_header
    FOREIGN KEY (voucher_id) REFERENCES tblAccountVoucher(voucher_id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;