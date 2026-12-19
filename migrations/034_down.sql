-- Rollback of 034 (FC 113 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

ALTER TABLE coupons
  DROP CONSTRAINT IF EXISTS ck_coupons_scope_exclusive,
  DROP FOREIGN KEY IF EXISTS fk_coupons_scope_product,
  DROP FOREIGN KEY IF EXISTS fk_coupons_scope_category;

ALTER TABLE coupons
  DROP KEY IF EXISTS ix_coupons_scope_product,
  DROP KEY IF EXISTS ix_coupons_scope_category,
  DROP COLUMN IF EXISTS scope_product_id,
  DROP COLUMN IF EXISTS scope_category_id;
