-- FC 093 F0 · Verification counters of migration 029 (wishlist and back-in-stock alerts).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 029 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 029: the two tables (tables 2) with their 7 columns (columns_total 7), four
-- foreign keys (foreign_keys 4), the product_id of both as INT UNSIGNED like products.id
-- (product_id_matches 2), the two named indexes (indexes_total 2) and no row yet.
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('wishlist_items', 'stock_alerts')) AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('wishlist_items', 'stock_alerts')) AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('wishlist_items', 'stock_alerts')) AS foreign_keys,
  (SELECT COUNT(*) FROM information_schema.COLUMNS c
    JOIN information_schema.COLUMNS p
      ON p.TABLE_SCHEMA = c.TABLE_SCHEMA AND p.TABLE_NAME = 'products'
     AND p.COLUMN_NAME = 'id' AND p.COLUMN_TYPE = c.COLUMN_TYPE
    WHERE c.TABLE_SCHEMA = DATABASE()
      AND c.TABLE_NAME IN ('wishlist_items', 'stock_alerts')
      AND c.COLUMN_NAME = 'product_id') AS product_id_matches,
  (SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN (
      'ix_wishlist_items_product', 'idx_stock_alerts_pending')) AS indexes_total,
  (SELECT COUNT(*) FROM wishlist_items) AS wishlist_rows,
  (SELECT COUNT(*) FROM stock_alerts) AS alert_rows;
