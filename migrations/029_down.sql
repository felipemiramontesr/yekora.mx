-- Rollback of 029 (FC 093 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DROP TABLE IF EXISTS stock_alerts;
DROP TABLE IF EXISTS wishlist_items;
