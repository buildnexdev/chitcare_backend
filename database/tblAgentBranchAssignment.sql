CREATE TABLE IF NOT EXISTS tblAgentBranchAssignment (
  assignment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  agent_id BIGINT NOT NULL,
  branch_id BIGINT NOT NULL,
  department_id BIGINT NULL,
  reporting_manager_id BIGINT NULL,
  reporting_manager_type VARCHAR(20) NULL,
  assignment_start_date DATE NOT NULL,
  assignment_end_date DATE NULL,
  collection_responsibility TINYINT(1) NOT NULL DEFAULT 1,
  is_current TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_agent_branch_agent (agent_id),
  INDEX idx_agent_branch_branch (branch_id),
  INDEX idx_agent_branch_current (is_current)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
