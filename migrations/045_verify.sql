-- FC 148 F0 · Verification counters of migration 045 (product families and the new fields of a SKU).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 045 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 045: the five tables (family_tables 5), the four columns of products
-- (sku_columns 4), the fourteen references (family_foreign_keys 14), the eight checks
-- (family_checks 8), and nothing seeded nor changed: no family (product_families 0), no product in
-- one (family_products 0), no redirect (slug_redirects 0), no barcode (barcodes 0) and no product
-- with a minimum other than 5 (changed_minimums 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('product_families', 'product_family_axes', 'product_family_categories',
        'product_family_media', 'catalog_slug_redirects')) AS family_tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'products'
      AND COLUMN_NAME IN ('family_id', 'variant_key', 'barcode', 'min_stock')) AS sku_columns,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE()
      AND (CONSTRAINT_NAME = 'fk_products_family'
        OR TABLE_NAME IN ('product_families', 'product_family_axes', 'product_family_categories',
          'product_family_media', 'catalog_slug_redirects'))) AS family_foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'CHECK'
      AND CONSTRAINT_NAME IN ('ck_product_families_slug', 'ck_product_families_flags',
        'ck_product_family_axes_visual', 'ck_product_family_categories_featured',
        'ck_product_family_categories_until', 'ck_product_family_media_flags',
        'ck_catalog_slug_redirects_slug', 'ck_products_family_variant')) AS family_checks,
  (SELECT COUNT(*) FROM product_families) AS product_families,
  (SELECT COUNT(*) FROM products WHERE family_id IS NOT NULL) AS family_products,
  (SELECT COUNT(*) FROM catalog_slug_redirects) AS slug_redirects,
  (SELECT COUNT(*) FROM products WHERE barcode IS NOT NULL) AS barcodes,
  (SELECT COUNT(*) FROM products WHERE min_stock <> 5) AS changed_minimums;
