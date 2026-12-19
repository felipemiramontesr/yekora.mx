-- Rollback of 035 (FC 113 F0b). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

ALTER TABLE order_items
  DROP COLUMN IF EXISTS discount_mxn_cents;
