CREATE TABLE IF NOT EXISTS tblCourt (
  court_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  court_code VARCHAR(30) NOT NULL,
  court_name VARCHAR(150) NOT NULL,
  court_short VARCHAR(50) NOT NULL,
  branch_id BIGINT NOT NULL,
  city_id BIGINT NULL,
  city_name VARCHAR(100) NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_court_code (court_code),
  UNIQUE KEY uq_court_branch_short (branch_id, court_short),
  INDEX idx_court_branch (branch_id),
  INDEX idx_court_status (status),
  INDEX idx_court_city (city_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;