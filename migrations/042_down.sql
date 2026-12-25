-- Rollback of 042 (FC 131 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.
--
-- A guard runs before anything changes: the ledger cannot name a transfer without these tables, so
-- with any transfer, or any movement of one, the rollback stops with SQLSTATE 45000.

BEGIN NOT ATOMIC
  IF EXISTS (SELECT 1 FROM stock_transfers)
    OR EXISTS (SELECT 1 FROM inventory_movements
      WHERE movement_type IN ('TRANSFER_OUT', 'TRANSFER_IN')) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = '042_down: there are transfers between stores';
  END IF;
END;

ALTER TABLE inventory_movements
  DROP CONSTRAINT IF EXISTS ck_inventory_movements_type,
  DROP CONSTRAINT IF EXISTS ck_inventory_movements_delta_sign,
  ADD CONSTRAINT ck_inventory_movements_type CHECK (movement_type IN (
    'INITIAL_STOCK', 'STOCK_IN', 'SHRINKAGE', 'MANUAL_ADJUSTMENT',
    'ONLINE_SALE', 'POS_SALE', 'ORDER_REFUND_RESTOCK', 'RETURN_RESTOCK')),
  ADD CONSTRAINT ck_inventory_movements_delta_sign CHECK (
    (movement_type IN ('INITIAL_STOCK', 'STOCK_IN', 'ORDER_REFUND_RESTOCK', 'RETURN_RESTOCK')
      AND quantity_delta > 0)
    OR (movement_type IN ('SHRINKAGE', 'ONLINE_SALE', 'POS_SALE') AND quantity_delta < 0)
    OR (movement_type = 'MANUAL_ADJUSTMENT' AND quantity_delta <> 0));
ALTER TABLE inventory_movements
  DROP FOREIGN KEY IF EXISTS fk_inventory_movements_transfer,
  DROP KEY IF EXISTS ix_inventory_movements_transfer,
  DROP COLUMN IF EXISTS reference_transfer_id;

DROP TABLE IF EXISTS stock_transfer_items;
DROP TABLE IF EXISTS stock_transfers;
