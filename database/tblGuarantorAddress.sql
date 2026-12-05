CREATE TABLE IF NOT EXISTS tblGuarantorAddress (
  address_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  guarantor_id BIGINT NOT NULL,
  address_line1 VARCHAR(255) NOT NULL,
  address_line2 VARCHAR(255) NULL,
  state VARCHAR(100) NOT NULL,
  district VARCHAR(100) NOT NULL,
  taluk VARCHAR(100) NULL,
  city VARCHAR(100) NOT NULL,
  pincode VARCHAR(10) NOT NULL,
  address_proof_type VARCHAR(50) NULL,
  address_proof_file_name VARCHAR(255) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_guarantor_address (guarantor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
