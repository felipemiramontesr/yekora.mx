-- 041 · V0.174.0 · FC 130 F0 · 2026-12-24 · The state of the automatic publication (K-135).
--
-- Adds:
--   catalog_auto_publish_state   one row (id = 1, CHECK) shared by every process of the API: the
--                       first and the last edit of the catalog still to publish, the catalog last
--                       sent and when, the lease of the process that is publishing, and the
--                       failures in a row of one catalog with the moment it may be tried again.
--
-- Every moment is in UTC to the millisecond and set by the API, so an edit saved while the catalog
-- was being read is told apart from one saved before (FC 130 T2.5). A count of failures always
-- names its catalog, and a wait without a catalog keeps the count at zero (O3).
-- Additive: no other table changes, and the store behaves the same until the API uses the row.

CREATE TABLE IF NOT EXISTS catalog_auto_publish_state (
  id TINYINT UNSIGNED NOT NULL DEFAULT 1,
  pending_since DATETIME(3) NULL,
  last_edit_at DATETIME(3) NULL,
  last_dispatched_hash CHAR(64) NULL,
  last_dispatched_at DATETIME(3) NULL,
  in_flight_until DATETIME(3) NULL,
  failed_hash CHAR(64) NULL,
  failure_count TINYINT UNSIGNED NOT NULL DEFAULT 0,
  next_retry_at DATETIME(3) NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT ck_auto_publish_single_row CHECK (id = 1),
  CONSTRAINT ck_auto_publish_failure_cap CHECK (failure_count <= 3),
  CONSTRAINT ck_auto_publish_dispatched_hash CHECK (
    last_dispatched_hash IS NULL OR last_dispatched_hash REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT ck_auto_publish_failed_hash CHECK (
    failed_hash IS NULL OR failed_hash REGEXP '^[0-9a-f]{64}$'),
  CONSTRAINT ck_auto_publish_failure_pair CHECK (
    (failure_count = 0 AND failed_hash IS NULL)
    OR (failure_count > 0 AND failed_hash IS NOT NULL))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO catalog_auto_publish_state (id) VALUES (1);
