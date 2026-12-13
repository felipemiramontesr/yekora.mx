-- FC 102 F0 · Verification counters of migration 033 (the mail panel).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 033 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 033: the table (tables 1) with its 8 columns (columns_total 8), one foreign
-- key that lets go of the account (set_null_keys 1), the language and JSON checks (checks 2),
-- updated_by of the same type as users.id (key_types_match 1), the permission with its two
-- grants (permissions 1, grants 2) and no rewritten mail yet (rows_total 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'mail_templates') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'mail_templates') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'mail_templates'
      AND DELETE_RULE = 'SET NULL') AS set_null_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'mail_templates'
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(*) FROM information_schema.COLUMNS c
    JOIN information_schema.COLUMNS u
      ON u.TABLE_SCHEMA = c.TABLE_SCHEMA AND u.TABLE_NAME = 'users'
     AND u.COLUMN_NAME = 'id' AND u.COLUMN_TYPE = c.COLUMN_TYPE
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'mail_templates'
      AND c.COLUMN_NAME = 'updated_by') AS key_types_match,
  (SELECT COUNT(*) FROM permissions WHERE id = 'mail:templates') AS permissions,
  (SELECT COUNT(*) FROM role_permissions WHERE permission_id = 'mail:templates') AS grants,
  (SELECT COUNT(*) FROM mail_templates) AS rows_total;
