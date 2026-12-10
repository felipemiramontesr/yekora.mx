-- FC 099 F1 · Verification counters of migration 032 (the maintenance mode of the store).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 032 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 032: the table (tables 1) with its 10 columns (columns_total 10), one foreign
-- key that lets go of the account (set_null_keys 1), three checks (checks 3), updated_by of the same
-- type as users.id (key_types_match 1), the single row (rows_total 1) and the store not in
-- maintenance (active_rows 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store_maintenance') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'store_maintenance') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'store_maintenance'
      AND DELETE_RULE = 'SET NULL') AS set_null_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'store_maintenance'
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(*) FROM information_schema.COLUMNS c
    JOIN information_schema.COLUMNS u
      ON u.TABLE_SCHEMA = c.TABLE_SCHEMA AND u.TABLE_NAME = 'users'
     AND u.COLUMN_NAME = 'id' AND u.COLUMN_TYPE = c.COLUMN_TYPE
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'store_maintenance'
      AND c.COLUMN_NAME = 'updated_by') AS key_types_match,
  (SELECT COUNT(*) FROM store_maintenance) AS rows_total,
  (SELECT COUNT(*) FROM store_maintenance WHERE active = 1) AS active_rows;
