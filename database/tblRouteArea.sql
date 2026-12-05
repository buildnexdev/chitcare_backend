CREATE TABLE IF NOT EXISTS tblRouteArea (
  route_area_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  route_id BIGINT NOT NULL,
  area_id BIGINT NOT NULL,
  sequence_order INT NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_route_area (route_id, area_id),
  INDEX idx_route_area_route (route_id),
  INDEX idx_route_area_area (area_id),
  INDEX idx_route_area_sequence (route_id, sequence_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
