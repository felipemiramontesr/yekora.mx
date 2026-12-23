-- FC 127 F0 · Verification counters of migration 039 (foundations for any number of stores).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 039 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 039: the three tables (tables 3), location_id in four tables with its
-- foreign keys (location_columns 4, location_keys 4), one web warehouse (web_stores 1), the
-- permission with its two grants (permissions 1, grants 2), every person of the staff in a store
-- (staff_without_store 0), products and the web warehouse with the same numbers (stock_differences
-- 0) and no earlier row without its store (rows_without_store 0).
-- Until F1 is live the API keeps writing products and rows without a store, so the last three
-- counters may grow: they are what is squared before 040.
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('store_locations', 'location_stock', 'user_locations')) AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'location_id'
      AND TABLE_NAME IN ('pos_shifts', 'orders', 'order_returns',
        'inventory_movements')) AS location_columns,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = 'store_locations'
      AND TABLE_NAME IN ('pos_shifts', 'orders', 'order_returns',
        'inventory_movements')) AS location_keys,
  (SELECT COUNT(*) FROM store_locations
    WHERE is_web_fulfillment = 1 AND is_active = 1) AS web_stores,
  (SELECT COUNT(*) FROM permissions WHERE id = 'locations:manage') AS permissions,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id = 'locations:manage') AS grants,
  (SELECT COUNT(DISTINCT ur.user_id) FROM user_roles ur
    LEFT JOIN user_locations ul ON ul.user_id = ur.user_id
    WHERE ur.role_id <> 'customer' AND ul.user_id IS NULL) AS staff_without_store,
  (SELECT COUNT(*) FROM products p
    JOIN store_locations l ON l.is_web_fulfillment = 1
    LEFT JOIN location_stock ls ON ls.location_id = l.id AND ls.product_id = p.id
    WHERE p.stock <> IFNULL(ls.stock, 0)
      OR p.reserved_stock <> IFNULL(ls.reserved_stock, 0)) AS stock_differences,
  (SELECT COUNT(*) FROM orders WHERE location_id IS NULL)
    + (SELECT COUNT(*) FROM pos_shifts WHERE location_id IS NULL)
    + (SELECT COUNT(*) FROM order_returns WHERE location_id IS NULL)
    + (SELECT COUNT(*) FROM inventory_movements WHERE location_id IS NULL) AS rows_without_store;
