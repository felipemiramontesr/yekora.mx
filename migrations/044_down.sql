-- Rollback of 044 (FC 147 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by dropping: it restores the encrypted backup taken
-- before the migration. The products, their properties and their values stay as they are.

ALTER TABLE products
  DROP FOREIGN KEY IF EXISTS fk_products_product_type,
  DROP KEY IF EXISTS ix_products_product_type,
  DROP COLUMN IF EXISTS product_type_id;

DROP TABLE IF EXISTS product_type_facet_groups;

DROP TABLE IF EXISTS product_types;

ALTER TABLE product_facet_links
  DROP CONSTRAINT IF EXISTS ck_product_facet_links_evidence,
  DROP COLUMN IF EXISTS evidence_url;

ALTER TABLE product_facet_values
  DROP CONSTRAINT IF EXISTS ck_product_facet_values_active,
  DROP COLUMN IF EXISTS is_active;

ALTER TABLE product_facet_groups
  DROP CONSTRAINT IF EXISTS ck_product_facet_groups_document_role,
  DROP CONSTRAINT IF EXISTS ck_product_facet_groups_document,
  DROP CONSTRAINT IF EXISTS ck_product_facet_groups_role,
  DROP COLUMN IF EXISTS requires_document,
  DROP COLUMN IF EXISTS role;
