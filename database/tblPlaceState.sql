CREATE TABLE IF NOT EXISTS tblPlaceState (
  state_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  state_code VARCHAR(30) NOT NULL,
  state_name VARCHAR(150) NOT NULL,
  country_id BIGINT NOT NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_place_state_code (state_code),
  INDEX idx_place_state_country (country_id),
  INDEX idx_place_state_name (state_name),
  INDEX idx_place_state_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;