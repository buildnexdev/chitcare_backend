CREATE TABLE IF NOT EXISTS tblAgentCommissionSetting (
  commission_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  agent_id BIGINT NOT NULL,
  commission_type VARCHAR(20) NOT NULL DEFAULT 'Percentage',
  collection_commission_percent DECIMAL(8,2) NOT NULL DEFAULT 0,
  enrollment_commission DECIMAL(14,2) NULL,
  auction_commission DECIMAL(14,2) NULL,
  commission_effective_date DATE NOT NULL,
  commission_calculation_basis VARCHAR(30) NOT NULL DEFAULT 'Collected Amount',
  minimum_commission DECIMAL(14,2) NULL,
  maximum_commission DECIMAL(14,2) NULL,
  is_current TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_agent_commission_agent (agent_id),
  INDEX idx_agent_commission_current (is_current)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
