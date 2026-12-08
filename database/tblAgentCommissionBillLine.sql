CREATE TABLE IF NOT EXISTS tblAgentCommissionBillLine (
  line_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  bill_id BIGINT NOT NULL,
  selected TINYINT(1) NOT NULL DEFAULT 1,
  group_id BIGINT NULL,
  group_code VARCHAR(80) NULL,
  ticket_number VARCHAR(40) NULL,
  member_name VARCHAR(180) NULL,
  receipt_date DATE NULL,
  receipt_series VARCHAR(40) NULL,
  receipt_no VARCHAR(40) NULL,
  mode VARCHAR(40) NULL,
  chit_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  part_no VARCHAR(40) NULL,
  amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  tds_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  INDEX idx_agcom_bill_line_bill (bill_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;