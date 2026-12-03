-- FC 087 F0 · Verification counters of migration 027 (CRM tags and notes).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 027 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 027: the three tables (tables 3) with their 17 columns (columns_total 17),
-- six foreign keys (foreign_keys 6), two checks (checks 2), the eight named keys and indexes
-- counting the one of users (indexes_total 8), the two permissions with their seven grants, and
-- no tag, link or note yet.
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('crm_tags', 'customer_tag_links', 'customer_notes')) AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('crm_tags', 'customer_tag_links', 'customer_notes')) AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('crm_tags', 'customer_tag_links', 'customer_notes')) AS foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('crm_tags', 'customer_tag_links', 'customer_notes')
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN (
      'uq_crm_tags_slug', 'ix_crm_tags_active_name', 'ix_crm_tags_creator',
      'ix_customer_tag_links_tag_user', 'ix_customer_tag_links_assigner',
      'ix_customer_notes_user_created_id', 'ix_customer_notes_author',
      'ix_users_created_id')) AS indexes_total,
  (SELECT COUNT(*) FROM permissions WHERE module = 'crm') AS permissions,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id IN ('crm:read', 'crm:write')) AS grants,
  (SELECT COUNT(*) FROM crm_tags) AS tags,
  (SELECT COUNT(*) FROM customer_tag_links) AS links,
  (SELECT COUNT(*) FROM customer_notes) AS notes;
