-- Rollback of 041 (FC 130 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DROP TABLE IF EXISTS catalog_auto_publish_state;
