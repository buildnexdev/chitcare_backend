CREATE TABLE IF NOT EXISTS tblChitGroupFinancial (
  financial_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  group_id BIGINT NOT NULL,
  total_chit_value DECIMAL(14,2) NOT NULL,
  monthly_subscription_amount DECIMAL(14,2) NOT NULL,
  chit_duration_months INT NOT NULL,
  commission_percentage DECIMAL(8,2) NOT NULL,
  foreman_commission DECIMAL(14,2) NULL,
  gst_percentage DECIMAL(8,2) NULL,
  late_payment_penalty DECIMAL(14,2) NULL,
  late_payment_penalty_type VARCHAR(20) NULL,
  minimum_bid_percentage DECIMAL(8,2) NULL,
  maximum_bid_percentage DECIMAL(8,2) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_chit_group_financial (group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
