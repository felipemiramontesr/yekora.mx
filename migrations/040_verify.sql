-- FC 127 F1 · Verification counters of migration 040 (one store per row, one till per store).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 040 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected: location_id NOT NULL in the four tables (closed_columns 4), the key of one open shift
-- per store (shift_keys 1) and not the old one (old_shift_keys 0), every reservation backed by a
-- pending order (reserved_differences 0), every product with a ledger closed at the stock of its
-- store (ledger_differences 0) and every person of the staff in a store (staff_without_store 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'location_id' AND IS_NULLABLE = 'NO'
      AND TABLE_NAME IN ('pos_shifts', 'orders', 'order_returns',
        'inventory_movements')) AS closed_columns,
  (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_shifts'
      AND INDEX_NAME = 'uq_pos_shifts_open_per_location') AS shift_keys,
  (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pos_shifts'
      AND INDEX_NAME = 'uq_pos_shifts_single_open') AS old_shift_keys,
  (SELECT COUNT(*) FROM location_stock ls LEFT JOIN (
      SELECT o.location_id, i.product_id, SUM(i.quantity) AS units
      FROM orders o JOIN order_items i ON i.order_id = o.id
      WHERE o.status_id = 1 GROUP BY o.location_id, i.product_id
    ) pending ON pending.location_id = ls.location_id AND pending.product_id = ls.product_id
    WHERE ls.reserved_stock <> IFNULL(pending.units, 0)) AS reserved_differences,
  (SELECT COUNT(*) FROM location_stock ls JOIN (
      SELECT m.location_id, m.product_id, SUM(m.quantity_delta) AS units
      FROM inventory_movements m GROUP BY m.location_id, m.product_id
    ) ledger ON ledger.location_id = ls.location_id AND ledger.product_id = ls.product_id
    WHERE CAST(ls.stock AS SIGNED) <> ledger.units) AS ledger_differences,
  (SELECT COUNT(DISTINCT ur.user_id) FROM user_roles ur
    LEFT JOIN user_locations ul ON ul.user_id = ur.user_id
    WHERE ur.role_id <> 'customer' AND ul.user_id IS NULL) AS staff_without_store;
