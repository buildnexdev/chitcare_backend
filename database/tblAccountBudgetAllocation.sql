CREATE TABLE IF NOT EXISTS tblAccountBudgetAllocation (
  allocation_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  budget_id BIGINT NOT NULL,
  period_key VARCHAR(40) NOT NULL,
  period_label VARCHAR(60) NOT NULL,
  period_order INT NOT NULL DEFAULT 0,
  allocation_percentage DECIMAL(8,2) NULL,
  budget_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  actual_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_budget_period (budget_id, period_key),
  INDEX idx_aba_budget (budget_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
