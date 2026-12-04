-- Rollback of 028 (FC 088 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DELETE FROM role_permissions WHERE permission_id IN ('campaigns:read', 'campaigns:write');
DELETE FROM permissions WHERE id IN ('campaigns:read', 'campaigns:write');

-- The deliveries point at the campaigns: they go first.
DROP TABLE IF EXISTS email_campaign_deliveries;
DROP TABLE IF EXISTS email_campaigns;
