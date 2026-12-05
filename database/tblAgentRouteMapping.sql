CREATE TABLE IF NOT EXISTS tblAgentRouteMapping (
  mapping_id BIGINT AUTO_INCREMENT PRIMARY KEY,
  agent_id BIGINT NOT NULL,
  route_id BIGINT NOT NULL,
  assignment_id BIGINT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_agent_route (agent_id, route_id),
  INDEX idx_agent_route_agent (agent_id),
  INDEX idx_agent_route_route (route_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
