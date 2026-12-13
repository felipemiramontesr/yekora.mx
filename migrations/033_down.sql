-- Rollback of 033 (FC 102 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DROP TABLE IF EXISTS mail_templates;
DELETE FROM role_permissions WHERE permission_id = 'mail:templates';
DELETE FROM permissions WHERE id = 'mail:templates';
