CREATE TABLE IF NOT EXISTS tblPlaceCountry (
  country_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  country_code VARCHAR(30) NOT NULL,
  country_name VARCHAR(150) NOT NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_place_country_code (country_code),
  INDEX idx_place_country_name (country_name),
  INDEX idx_place_country_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;