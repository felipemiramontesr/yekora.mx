-- FC 085 F0 · Verification counters of migration 025 (scheduled offers and coupons).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 025 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 025: the three tables (tables 3) with their 32 columns (columns_total 32),
-- the three new columns of orders (order_columns 3), six foreign keys counting the one of
-- orders (foreign_keys 6), thirteen checks (checks 13), the ten named keys and indexes
-- (indexes_total 10), the two permissions with their seven grants, and no offer, coupon or use
-- yet.
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('product_promotions', 'coupons', 'coupon_redemptions')) AS tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('product_promotions', 'coupons', 'coupon_redemptions')) AS columns_total,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'orders'
      AND COLUMN_NAME IN ('coupon_id', 'coupon_code', 'discount_mxn_cents')) AS order_columns,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND (
      TABLE_NAME IN ('product_promotions', 'coupons', 'coupon_redemptions')
      OR CONSTRAINT_NAME = 'fk_orders_coupon')) AS foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('product_promotions', 'coupons', 'coupon_redemptions')
      AND CONSTRAINT_TYPE = 'CHECK') AS checks,
  (SELECT COUNT(DISTINCT TABLE_NAME, INDEX_NAME) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME IN (
      'ix_product_promotions_product_active_window', 'ix_product_promotions_created_id',
      'ix_product_promotions_creator', 'uq_coupons_code', 'ix_coupons_created_id',
      'ix_coupons_active_window', 'ix_coupons_creator', 'uq_coupon_redemptions_order',
      'ix_coupon_redemptions_coupon_customer', 'ix_orders_coupon')) AS indexes_total,
  (SELECT COUNT(*) FROM permissions WHERE module = 'pricing') AS permissions,
  (SELECT COUNT(*) FROM role_permissions
    WHERE permission_id IN ('pricing:read', 'pricing:write')) AS grants,
  (SELECT COUNT(*) FROM product_promotions) AS promotions,
  (SELECT COUNT(*) FROM coupons) AS coupons,
  (SELECT COUNT(*) FROM coupon_redemptions) AS redemptions;
