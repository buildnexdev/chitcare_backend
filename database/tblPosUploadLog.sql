CREATE TABLE IF NOT EXISTS tblPosUploadLog (
  upload_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  branch_id BIGINT NULL,
  agent_id BIGINT NULL,
  file_name VARCHAR(255) NOT NULL,
  file_path VARCHAR(500) NULL,
  status VARCHAR(40) NOT NULL DEFAULT 'Uploaded',
  message TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_by BIGINT NULL,
  INDEX idx_pos_branch (branch_id),
  INDEX idx_pos_agent (agent_id),
  INDEX idx_pos_created (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;