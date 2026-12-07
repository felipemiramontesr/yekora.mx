-- Rollback of 030 (FC 094 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DROP TABLE IF EXISTS product_reviews;
DELETE FROM role_permissions WHERE permission_id = 'reviews:moderate';
DELETE FROM permissions WHERE id = 'reviews:moderate';
