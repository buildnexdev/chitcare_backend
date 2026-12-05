CREATE TABLE IF NOT EXISTS tblStandardNarrationVoucherType (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  narration_id BIGINT NOT NULL,
  voucher_type VARCHAR(40) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_narration_voucher (narration_id, voucher_type),
  INDEX idx_snvt_narration (narration_id),
  INDEX idx_snvt_voucher (voucher_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
