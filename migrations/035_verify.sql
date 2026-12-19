-- FC 113 F0b · Verification counters of migration 035 (the discount each line sold took).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 035 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 035: the nullable column without a default (columns_added 1), of the same
-- type as the discount of the order it splits (type_matches_order 1), and no line with a copy yet
-- (lines_with_copy 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'order_items'
      AND COLUMN_NAME = 'discount_mxn_cents' AND IS_NULLABLE = 'YES'
      AND (COLUMN_DEFAULT IS NULL OR COLUMN_DEFAULT = 'NULL')) AS columns_added,
  (SELECT COUNT(*) FROM information_schema.COLUMNS i
    JOIN information_schema.COLUMNS o
      ON o.TABLE_SCHEMA = i.TABLE_SCHEMA AND o.TABLE_NAME = 'orders'
     AND o.COLUMN_NAME = i.COLUMN_NAME AND o.COLUMN_TYPE = i.COLUMN_TYPE
    WHERE i.TABLE_SCHEMA = DATABASE() AND i.TABLE_NAME = 'order_items'
      AND i.COLUMN_NAME = 'discount_mxn_cents') AS type_matches_order,
  (SELECT COUNT(*) FROM order_items
    WHERE discount_mxn_cents IS NOT NULL) AS lines_with_copy;
