-- Rollback of 027 (FC 087 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DELETE FROM role_permissions WHERE permission_id IN ('crm:read', 'crm:write');
DELETE FROM permissions WHERE id IN ('crm:read', 'crm:write');

-- The links point at the tags: they go first.
DROP TABLE IF EXISTS customer_tag_links;
DROP TABLE IF EXISTS customer_notes;
DROP TABLE IF EXISTS crm_tags;

ALTER TABLE users DROP INDEX IF EXISTS ix_users_created_id;
