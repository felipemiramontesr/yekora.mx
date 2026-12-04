-- FC 088 F0 · Verification counters of migration 028 (email campaigns).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 028 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 028: the two tables (tables 2) with their 29 columns (columns_total 29),
-- six foreign keys (foreign_keys 6), five checks (checks 5), the nine named keys and indexes
-- (indexes_total 9), the two permissions with their six grants, and no campaign or delivery yet.
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('email_campaigns', 'email_campaign_deliveries')) AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('email_campaigns', 'email_campaign_deliveries')) AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('email_campaigns', 'email_campaign_deliveries')) AS foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('email_campaigns', 'email_campaign_deliveries')
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN (
      'ix_email_campaigns_created_id', 'ix_email_campaigns_status', 'ix_email_campaigns_creator',
      'ix_email_campaigns_launcher', 'ix_email_campaigns_tag',
      'uq_campaign_delivery_user', 'ix_campaign_deliveries_campaign_status',
      'ix_campaign_deliveries_user', 'ix_campaign_deliveries_outbox')) AS indexes_total,
  (SELECT COUNT(*) FROM permissions WHERE module = 'campaigns') AS permissions,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id IN ('campaigns:read', 'campaigns:write')) AS grants,
  (SELECT COUNT(*) FROM email_campaigns) AS campaigns,
  (SELECT COUNT(*) FROM email_campaign_deliveries) AS deliveries;
