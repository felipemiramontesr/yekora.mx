-- Rollback of 045 (FC 148 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by dropping: it restores the encrypted backup taken
-- before the migration. The products, their photos and their disciplines stay as they are.

ALTER TABLE products
  DROP CONSTRAINT IF EXISTS ck_products_family_variant,
  DROP FOREIGN KEY IF EXISTS fk_products_family,
  DROP KEY IF EXISTS uq_products_barcode,
  DROP KEY IF EXISTS uq_products_family_variant,
  DROP KEY IF EXISTS ix_products_family,
  DROP COLUMN IF EXISTS min_stock,
  DROP COLUMN IF EXISTS barcode,
  DROP COLUMN IF EXISTS variant_key,
  DROP COLUMN IF EXISTS family_id;

DROP TABLE IF EXISTS catalog_slug_redirects;

DROP TABLE IF EXISTS product_family_media;

DROP TABLE IF EXISTS product_family_categories;

DROP TABLE IF EXISTS product_family_axes;

DROP TABLE IF EXISTS product_families;
