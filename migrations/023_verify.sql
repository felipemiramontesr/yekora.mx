-- FC 084 F0 · Verification counters of migration 023 (inventory ledger and keyset indexes).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 023 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 023: the ledger (tables 1) with its eleven columns (columns_total 11),
-- four foreign keys, three checks, the fourteen composite and reference indexes
-- (indexes_total 14), the two permissions with their seven grants and no product whose stock
-- differs from the sum of its movements (mismatched_products 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements') AS foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements'
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN (
      'ix_inventory_movements_created_id', 'ix_inventory_movements_product_created_id',
      'ix_inventory_movements_type_created_id', 'ix_inventory_movements_order',
      'ix_inventory_movements_return', 'ix_inventory_movements_actor',
      'ix_products_name_es_id', 'ix_orders_created_id', 'ix_orders_status_created_id',
      'ix_orders_user_created_id', 'ix_order_returns_created_id',
      'ix_order_returns_status_created_id', 'ix_invoice_requests_requested_id',
      'ix_invoice_requests_status_requested_id')) AS indexes_total,
  (SELECT COUNT(*) FROM permissions WHERE module = 'inventory') AS permissions,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id IN ('inventory:read', 'inventory:write')) AS grants,
  (SELECT COUNT(*) FROM inventory_movements) AS movements,
  (SELECT COUNT(*) FROM products p
    WHERE p.stock <> (SELECT IFNULL(SUM(m.quantity_delta), 0)
      FROM inventory_movements m WHERE m.product_id = p.id)) AS mismatched_products;
