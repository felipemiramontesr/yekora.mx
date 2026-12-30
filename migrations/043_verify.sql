-- FC 144 F0 · Verification counters of migration 043 (the featured discipline of a product).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 043 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 043: the three columns (featured_columns 3), the two columns of the unique key
-- that allows one featured discipline per product (one_featured_key 2), the three of the index
-- (featured_index_columns 3), the two checks (featured_checks 2) and nothing featured yet
-- (featured_pairs 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories'
      AND COLUMN_NAME IN ('is_featured', 'featured_until', 'featured_marker')) AS featured_columns,
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories'
      AND INDEX_NAME = 'uq_product_categories_one_featured' AND NON_UNIQUE = 0) AS one_featured_key,
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories'
      AND INDEX_NAME = 'ix_product_categories_featured') AS featured_index_columns,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories'
      AND CONSTRAINT_TYPE = 'CHECK' AND CONSTRAINT_NAME IN ('ck_product_categories_featured',
        'ck_product_categories_featured_until')) AS featured_checks,
  (SELECT COUNT(*) FROM product_categories WHERE is_featured = 1) AS featured_pairs;
