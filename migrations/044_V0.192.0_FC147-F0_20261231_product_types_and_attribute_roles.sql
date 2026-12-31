-- 044 · V0.192.0 · FC 147 F0 · 2026-12-31 · Product types and the role of each property (K-150).
--
-- Adds:
--   product_types              the kinds of product the store sells, as editable rows
--   product_type_facet_groups  which properties each type asks for, and which of them it requires
--   product_facet_groups       role: 'variant_axis' (size, color, length: one active value per product)
--                              or 'descriptive'; requires_document: its values need a supporting
--                              document, so such a property is always descriptive
--   product_facet_values       is_active: a value is retired, never erased
--   product_facet_links        evidence_url: the https document behind a value of one product. Internal:
--                              never shown to a buyer, never fetched by the server
--   products                   product_type_id: NULL for every product that exists when this runs
--
-- product_facet_groups.is_required (006) stays and has no effect: only the type requires a property.
-- The price stays in each product. Types, sizes and colors are data, so adding one needs no migration:
-- no row is seeded, no ENUM nor SET (ADR 0003, ADR 0007).
-- The running API lists its columns when it writes, so it keeps working before FC 147 F1: no
-- maintenance window. F1 reads these columns: apply this in production before deploying it.
-- Idempotent (DB_LAW): IF NOT EXISTS everywhere, so a second run changes nothing.

CREATE TABLE IF NOT EXISTS product_types (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(60) NOT NULL,
  name_es VARCHAR(100) NOT NULL,
  name_en VARCHAR(100) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_product_types_slug (slug),
  CONSTRAINT ck_product_types_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_type_facet_groups (
  product_type_id INT UNSIGNED NOT NULL,
  group_id INT UNSIGNED NOT NULL,
  is_required TINYINT(1) NOT NULL DEFAULT 0,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (product_type_id, group_id),
  KEY ix_ptfg_group (group_id),
  CONSTRAINT fk_ptfg_type FOREIGN KEY (product_type_id)
    REFERENCES product_types (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_ptfg_group FOREIGN KEY (group_id)
    REFERENCES product_facet_groups (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_ptfg_required CHECK (is_required IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE product_facet_groups
  ADD COLUMN IF NOT EXISTS role VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin
    NOT NULL DEFAULT 'descriptive',
  ADD COLUMN IF NOT EXISTS requires_document TINYINT(1) NOT NULL DEFAULT 0,
  ADD CONSTRAINT IF NOT EXISTS ck_product_facet_groups_role CHECK (
    role IN ('variant_axis', 'descriptive')),
  ADD CONSTRAINT IF NOT EXISTS ck_product_facet_groups_document CHECK (requires_document IN (0, 1)),
  ADD CONSTRAINT IF NOT EXISTS ck_product_facet_groups_document_role CHECK (
    requires_document = 0 OR role = 'descriptive');

ALTER TABLE product_facet_values
  ADD COLUMN IF NOT EXISTS is_active TINYINT(1) NOT NULL DEFAULT 1,
  ADD CONSTRAINT IF NOT EXISTS ck_product_facet_values_active CHECK (is_active IN (0, 1));

ALTER TABLE product_facet_links
  ADD COLUMN IF NOT EXISTS evidence_url VARCHAR(500) NULL,
  ADD CONSTRAINT IF NOT EXISTS ck_product_facet_links_evidence CHECK (
    evidence_url IS NULL OR evidence_url LIKE 'https://%');

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS product_type_id INT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS ix_products_product_type (product_type_id),
  ADD CONSTRAINT fk_products_product_type FOREIGN KEY IF NOT EXISTS (product_type_id)
    REFERENCES product_types (id) ON DELETE RESTRICT ON UPDATE RESTRICT;
