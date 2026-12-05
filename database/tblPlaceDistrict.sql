CREATE TABLE IF NOT EXISTS tblPlaceDistrict (
  district_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  district_code VARCHAR(30) NOT NULL,
  district_name VARCHAR(150) NOT NULL,
  country_id BIGINT NOT NULL,
  state_id BIGINT NOT NULL,
  status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_place_district_code (district_code),
  INDEX idx_place_district_country (country_id),
  INDEX idx_place_district_state (state_id),
  INDEX idx_place_district_name (district_name),
  INDEX idx_place_district_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;