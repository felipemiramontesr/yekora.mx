-- FC 084 F1 · Verification counters of migration 024 (reconciliation of the inventory ledger).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 024 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected: no product whose stock differs from the sum of its movements
-- (mismatched_products 0). adjustments counts the rows 024 wrote.
SELECT
  (SELECT COUNT(*) FROM inventory_movements
    WHERE reason = 'Cuadre de transicion tras despliegue FC 084') AS adjustments,
  (SELECT COUNT(*) FROM inventory_movements) AS movements,
  (SELECT COUNT(*) FROM products p
    WHERE p.stock <> (SELECT IFNULL(SUM(m.quantity_delta), 0)
      FROM inventory_movements m WHERE m.product_id = p.id)) AS mismatched_products;
