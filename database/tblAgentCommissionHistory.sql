CREATE TABLE IF NOT EXISTS tblAgentCommissionHistory (
  history_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  agent_id BIGINT NOT NULL,
  period_from DATE NULL,
  period_to DATE NULL,
  collection_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  commission_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  commission_type VARCHAR(20) NULL,
  remarks TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_agent_comm_hist_agent (agent_id),
  INDEX idx_agent_comm_hist_period (period_from, period_to)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
