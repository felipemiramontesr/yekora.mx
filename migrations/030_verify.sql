-- FC 094 F0 · Verification counters of migration 030 (verified-purchase product reviews).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 030 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 030: the table (tables 1) with its 16 columns (columns_total 16), four
-- foreign keys (foreign_keys 4), five checks (checks 5), the product_id and order_item_id of the
-- same type as the tables they point to (key_types_match 2), the five named keys and indexes
-- (indexes_total 5), the permission with its two grants (permissions 1, grants 2) and no review yet.
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_reviews') AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_reviews') AS columns_total,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'product_reviews') AS foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'product_reviews'
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(*) FROM information_schema.COLUMNS c
    JOIN information_schema.COLUMNS p
      ON p.TABLE_SCHEMA = c.TABLE_SCHEMA
     AND ((c.COLUMN_NAME = 'product_id' AND p.TABLE_NAME = 'products')
       OR (c.COLUMN_NAME = 'order_item_id' AND p.TABLE_NAME = 'order_items'))
     AND p.COLUMN_NAME = 'id' AND p.COLUMN_TYPE = c.COLUMN_TYPE
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'product_reviews') AS key_types_match,
  (SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN (
      'uq_product_reviews_line', 'idx_reviews_product_status_rating',
      'idx_reviews_status_created', 'ix_product_reviews_user_product',
      'ix_product_reviews_moderator')) AS indexes_total,
  (SELECT COUNT(*) FROM permissions WHERE id = 'reviews:moderate') AS permissions,
  (SELECT COUNT(*) FROM role_permissions WHERE permission_id = 'reviews:moderate') AS grants,
  (SELECT COUNT(*) FROM product_reviews) AS review_rows;
