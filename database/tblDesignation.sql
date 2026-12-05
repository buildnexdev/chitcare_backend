CREATE TABLE IF NOT EXISTS tblDesignation (
  designation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  designation_code VARCHAR(30) NOT NULL,
  designation_name VARCHAR(100) NOT NULL,
  short_name VARCHAR(30) NULL,
  department_id BIGINT NOT NULL,
  reporting_designation_id BIGINT NULL,
  job_level VARCHAR(30) NULL,
  description TEXT NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_designation_code (designation_code),
  INDEX idx_designation_name (designation_name),
  INDEX idx_designation_department (department_id),
  INDEX idx_designation_reporting (reporting_designation_id),
  INDEX idx_designation_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
