CREATE TABLE IF NOT EXISTS tblStandardNarrationStatusHistory (
  history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  narration_id BIGINT NOT NULL,
  from_status VARCHAR(30) NULL,
  to_status VARCHAR(30) NOT NULL,
  remarks TEXT NULL,
  changed_by BIGINT NULL,
  changed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_standard_narration_status_history (narration_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
