CREATE TABLE IF NOT EXISTS tblAgentBankAccount (
  bank_account_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  agent_id BIGINT NOT NULL,
  account_holder_name VARCHAR(150) NOT NULL,
  bank_name VARCHAR(150) NOT NULL,
  branch_name VARCHAR(150) NULL,
  account_number_encrypted TEXT NOT NULL,
  account_number_last4 VARCHAR(4) NULL,
  ifsc_code VARCHAR(20) NOT NULL,
  account_type VARCHAR(30) NOT NULL DEFAULT 'Savings',
  cancelled_cheque_file_name VARCHAR(255) NULL,
  bank_verification_status VARCHAR(20) NOT NULL DEFAULT 'Pending',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_agent_bank (agent_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
