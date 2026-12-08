-- FC 095 F0 · Verification counters of migration 031 (order blocking and real erasure).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 031 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 031: the three columns of orders (order_columns 3), the retention index with
-- its three columns (retention_index_columns 3), the cash movement and review keys that now let go
-- (set_null_keys 2, from the two names), the review line nullable (review_line_nullable 1), the
-- permission with its single grant (permissions 1, grants 1) and nobody else holding it.
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
      AND COLUMN_NAME IN ('blocked_at', 'legal_hold', 'legal_hold_reason')) AS order_columns,
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
      AND INDEX_NAME = 'idx_orders_retention') AS retention_index_columns,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND DELETE_RULE = 'SET NULL'
      AND CONSTRAINT_NAME IN ('fk_pos_cash_movements_return', 'fk_product_reviews_line')) AS set_null_keys,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_reviews'
      AND COLUMN_NAME = 'order_item_id' AND IS_NULLABLE = 'YES') AS review_line_nullable,
  (SELECT COUNT(*) FROM permissions WHERE id = 'orders:retention') AS permissions,
  (SELECT COUNT(*) FROM role_permissions WHERE permission_id = 'orders:retention') AS grants,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id = 'orders:retention' AND role_id <> 'owner') AS other_holders;
