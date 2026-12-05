CREATE TABLE IF NOT EXISTS tblGuarantorEmployment (
  employment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  guarantor_id BIGINT NOT NULL,
  employment_type VARCHAR(50) NULL,
  company_name VARCHAR(150) NULL,
  designation VARCHAR(100) NULL,
  monthly_income DECIMAL(14,2) NULL,
  annual_income DECIMAL(14,2) NULL,
  income_proof_type VARCHAR(50) NULL,
  income_proof_file_name VARCHAR(255) NULL,
  existing_loan_details TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_guarantor_employment (guarantor_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
