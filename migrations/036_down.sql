-- Rollback of 036 (FC 114 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration. The main discipline of each product stays in products.category_id.

DROP TABLE IF EXISTS product_categories;
