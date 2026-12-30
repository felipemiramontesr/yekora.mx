-- Rollback of 043 (FC 144 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by dropping: it restores the encrypted backup taken
-- before the migration. The disciplines of each product stay as they are.

ALTER TABLE product_categories
  DROP CONSTRAINT IF EXISTS ck_product_categories_featured_until,
  DROP CONSTRAINT IF EXISTS ck_product_categories_featured,
  DROP KEY IF EXISTS ix_product_categories_featured,
  DROP KEY IF EXISTS uq_product_categories_one_featured,
  DROP COLUMN IF EXISTS featured_marker,
  DROP COLUMN IF EXISTS featured_until,
  DROP COLUMN IF EXISTS is_featured;
