-- Rollback of 032 (FC 099 F1). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DROP TABLE IF EXISTS store_maintenance;
