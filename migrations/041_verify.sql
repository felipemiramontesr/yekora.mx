-- FC 130 F0 · Verification counters of migration 041 (the state of the automatic publication).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 041 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 041: the table (tables 1) with its 10 columns (columns_total 10), five checks
-- (checks 5), the single row (rows_total 1) and no failure counted (failure_rows 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'catalog_auto_publish_state') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'catalog_auto_publish_state') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'catalog_auto_publish_state'
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(*) FROM catalog_auto_publish_state) AS rows_total,
  (SELECT COUNT(*) FROM catalog_auto_publish_state WHERE failure_count > 0) AS failure_rows;
