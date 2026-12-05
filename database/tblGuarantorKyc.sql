CREATE TABLE IF NOT EXISTS tblGuarantorKyc (
  kyc_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  guarantor_id BIGINT NOT NULL,
  pan_encrypted TEXT NULL,
  pan_last4 VARCHAR(4) NULL,
  aadhaar_encrypted TEXT NULL,
  aadhaar_last4 VARCHAR(4) NULL,
  voter_id VARCHAR(50) NULL,
  driving_licence VARCHAR(50) NULL,
  passport_number VARCHAR(50) NULL,
  kyc_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
  verification_remarks TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_guarantor_kyc (guarantor_id),
  INDEX idx_guarantor_kyc_status (kyc_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
