CREATE TABLE IF NOT EXISTS tblChitGroupMember (
  group_member_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  group_id BIGINT NOT NULL,
  member_id BIGINT NOT NULL,
  ticket_number VARCHAR(30) NULL,
  enrollment_date DATE NULL,
  subscription_amount DECIMAL(14,2) NULL,
  member_status VARCHAR(30) NOT NULL DEFAULT 'Active',
  guarantor_id BIGINT NULL,
  approved_by BIGINT NULL,
  approved_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_chit_group_member (group_id, member_id),
  INDEX idx_chit_group_member_group (group_id),
  INDEX idx_chit_group_member_member (member_id),
  INDEX idx_chit_group_member_status (member_status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
