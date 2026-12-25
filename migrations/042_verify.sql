-- FC 131 F0 · Verification counters of migration 042 (the transfers between stores).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 042 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 042: the two tables (tables 2), the 14 + 5 columns (columns_total 19), their
-- 8 + 2 checks (checks 10), the reference of the ledger with its key (ledger_reference 1,
-- ledger_foreign_key 1), its two checks still in place (ledger_checks 2) and no transfer yet
-- (transfers 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('stock_transfers', 'stock_transfer_items')) AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('stock_transfers', 'stock_transfer_items')) AS columns_total,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'CHECK'
      AND TABLE_NAME IN ('stock_transfers', 'stock_transfer_items')) AS checks,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements'
      AND COLUMN_NAME = 'reference_transfer_id') AS ledger_reference,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements'
      AND CONSTRAINT_NAME = 'fk_inventory_movements_transfer') AS ledger_foreign_key,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'inventory_movements'
      AND CONSTRAINT_NAME IN ('ck_inventory_movements_type',
        'ck_inventory_movements_delta_sign')) AS ledger_checks,
  (SELECT COUNT(*) FROM stock_transfers) AS transfers;
