CREATE TABLE IF NOT EXISTS tblChitGroupEnrollment (
  enrollment_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  group_id BIGINT NOT NULL,
  enrollment_start_date DATE NOT NULL,
  enrollment_end_date DATE NOT NULL,
  maximum_members INT NOT NULL,
  allow_new_enrollment TINYINT(1) NOT NULL DEFAULT 1,
  require_guarantor TINYINT(1) NOT NULL DEFAULT 1,
  require_kyc TINYINT(1) NOT NULL DEFAULT 1,
  allow_member_transfer TINYINT(1) NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_chit_group_enrollment (group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
