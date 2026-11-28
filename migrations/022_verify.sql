-- FC 080 F0 · Verification counters of migration 022 (privacy preferences).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 022 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 022: the table (tables 1) with its six columns (columns_total 6), the
-- cascade to the account (cascades 1), the check of the consent (checks 1) and no row yet
-- (preferences 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_privacy_preferences') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'user_privacy_preferences') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_user_privacy_user'
      AND DELETE_RULE = 'CASCADE') AS cascades,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'ck_user_privacy_opt_in') AS checks,
  (SELECT COUNT(*) FROM user_privacy_preferences) AS preferences;
