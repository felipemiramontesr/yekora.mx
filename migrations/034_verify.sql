-- FC 113 F0 · Verification counters of migration 034 (the scope of a coupon).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 034 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 034: the two nullable columns (columns_added 2), of the same type as the
-- ids they point to (key_types_match 2), their two keys (keys_added 2), two foreign keys that
-- refuse a deletion (restrict_keys 2), the exclusivity check (checks 1) and no coupon with a
-- scope yet (scoped_coupons 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons'
      AND COLUMN_NAME IN ('scope_product_id', 'scope_category_id')
      AND IS_NULLABLE = 'YES') AS columns_added,
  (SELECT COUNT(*) FROM information_schema.COLUMNS c
    JOIN information_schema.COLUMNS t
      ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.COLUMN_NAME = 'id'
     AND t.COLUMN_TYPE = c.COLUMN_TYPE
     AND ((c.COLUMN_NAME = 'scope_product_id' AND t.TABLE_NAME = 'products')
       OR (c.COLUMN_NAME = 'scope_category_id' AND t.TABLE_NAME = 'categories'))
    WHERE c.TABLE_SCHEMA = DATABASE() AND c.TABLE_NAME = 'coupons') AS key_types_match,
  (SELECT COUNT(DISTINCT INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons'
      AND INDEX_NAME IN ('ix_coupons_scope_product', 'ix_coupons_scope_category')) AS keys_added,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons'
      AND CONSTRAINT_NAME IN ('fk_coupons_scope_product', 'fk_coupons_scope_category')
      AND DELETE_RULE = 'RESTRICT') AS restrict_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'coupons'
      AND CONSTRAINT_NAME = 'ck_coupons_scope_exclusive') AS checks,
  (SELECT COUNT(*) FROM coupons
    WHERE scope_product_id IS NOT NULL OR scope_category_id IS NOT NULL) AS scoped_coupons;
