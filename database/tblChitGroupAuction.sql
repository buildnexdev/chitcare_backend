CREATE TABLE IF NOT EXISTS tblChitGroupAuction (
  auction_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  group_id BIGINT NOT NULL,
  auction_type VARCHAR(50) NOT NULL,
  auction_frequency VARCHAR(50) NOT NULL,
  auction_day VARCHAR(30) NOT NULL,
  auction_time TIME NULL,
  auction_location VARCHAR(255) NULL,
  minimum_bid DECIMAL(14,2) NULL,
  maximum_bid DECIMAL(14,2) NULL,
  bid_increment_amount DECIMAL(14,2) NULL,
  dividend_distribution VARCHAR(50) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_chit_group_auction (group_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
