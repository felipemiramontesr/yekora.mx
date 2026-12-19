-- FC 114 F0 · Verification counters of migration 036 (the disciplines of a product).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 036 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 036: the table (tables 1) with its 4 columns (columns_total 4), two foreign
-- keys that refuse a deletion (restrict_keys 2), the index of the filter over its two columns
-- (filter_index_columns 2), every product linked to its main discipline (products_without_main 0)
-- and no other link yet (extra_links 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories'
      AND DELETE_RULE = 'RESTRICT') AS restrict_keys,
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_categories'
      AND INDEX_NAME = 'ix_product_categories_category') AS filter_index_columns,
  (SELECT COUNT(*) FROM products p
    LEFT JOIN product_categories pc
      ON pc.product_id = p.id AND pc.category_id = p.category_id
    WHERE pc.product_id IS NULL) AS products_without_main,
  (SELECT COUNT(*) FROM product_categories pc
    JOIN products p ON p.id = pc.product_id
    WHERE pc.category_id <> p.category_id) AS extra_links;
