CREATE TABLE IF NOT EXISTS tblDepartment (
  department_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  department_code VARCHAR(30) NOT NULL,
  department_name VARCHAR(100) NOT NULL,
  short_name VARCHAR(30) NULL,
  branch_id BIGINT NOT NULL,
  department_head_id BIGINT NULL,
  description TEXT NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_department_code (department_code),
  INDEX idx_department_name (department_name),
  INDEX idx_department_branch (branch_id),
  INDEX idx_department_head (department_head_id),
  INDEX idx_department_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
