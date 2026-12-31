-- FC 147 F0 · Verification counters of migration 044 (product types and the role of each property).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 044 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 044: the two tables (type_tables 2), the five columns added to four tables that
-- existed (type_columns 5), the three references (type_foreign_keys 3), the seven checks
-- (type_checks 7), and nothing seeded nor changed: no type (product_types 0), no product with one
-- (typed_products 0), no variant axis (variant_axes 0) and no retired value (retired_values 0).
SELECT
  (SELECT COUNT(*) FROM information_schema.TABLES
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME IN ('product_types', 'product_type_facet_groups')) AS type_tables,
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND ((TABLE_NAME = 'product_facet_groups' AND COLUMN_NAME IN ('role', 'requires_document'))
        OR (TABLE_NAME = 'product_facet_values' AND COLUMN_NAME = 'is_active')
        OR (TABLE_NAME = 'product_facet_links' AND COLUMN_NAME = 'evidence_url')
        OR (TABLE_NAME = 'products' AND COLUMN_NAME = 'product_type_id'))) AS type_columns,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME IN ('fk_ptfg_type', 'fk_ptfg_group',
      'fk_products_product_type')) AS type_foreign_keys,
  (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'CHECK'
      AND CONSTRAINT_NAME IN ('ck_product_types_active', 'ck_ptfg_required',
        'ck_product_facet_groups_role', 'ck_product_facet_groups_document',
        'ck_product_facet_groups_document_role', 'ck_product_facet_values_active',
        'ck_product_facet_links_evidence')) AS type_checks,
  (SELECT COUNT(*) FROM product_types) AS product_types,
  (SELECT COUNT(*) FROM products WHERE product_type_id IS NOT NULL) AS typed_products,
  (SELECT COUNT(*) FROM product_facet_groups WHERE role = 'variant_axis') AS variant_axes,
  (SELECT COUNT(*) FROM product_facet_values WHERE is_active = 0) AS retired_values;
