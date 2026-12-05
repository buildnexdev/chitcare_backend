CREATE TABLE IF NOT EXISTS tblSuitCause (
  suit_cause_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  suit_cause_code VARCHAR(30) NOT NULL,
  suit_cause_name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Active',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  UNIQUE KEY uq_suit_cause_code (suit_cause_code),
  UNIQUE KEY uq_suit_cause_name (suit_cause_name),
  INDEX idx_suit_cause_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;