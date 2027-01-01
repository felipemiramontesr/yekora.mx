-- 045 · V0.194.0 · FC 148 F0 · 2026-12-31 · Product families: sizes and colors of one product (K-151).
--
-- Every size and color stays a product with its own SKU, price and stock: the tables that point to
-- products(id) do not change. A family only joins them in one page. Adds:
--   product_families           what the variants share; its slug is the address of that page
--   product_family_axes        the one or two properties that tell the variants apart. visual_marker
--                              lets one of them at most, such as the color, decide the photos
--   product_family_categories  its disciplines, and the one that features it, as 036 and 043 do
--   product_family_media       its photos: of one value of the visual axis, or of the whole family
--                              when axis_value_id is NULL. The bytes stay in media_blobs
--   catalog_slug_redirects     the address of every SKU of a family, which leads to the page of the
--                              family. The build writes them in the web server, so an address holds
--                              nothing but lower case letters, digits and hyphens
--   products                   family_id and variant_key, both or none: the key names the value of each
--                              axis, and two variants of a family never share it. barcode: optional,
--                              unique. min_stock: reserved for K-152, which will be its first reader
--
-- shipping_class_id and category_id are SMALLINT, as the keys they point to (002, 001).
-- Types, sizes, colors and families are data: no row is seeded, no ENUM nor SET (ADR 0003, ADR 0007).
-- The running API lists its columns when it writes, so it keeps working before FC 148 F1: no
-- maintenance window. F1 reads these tables: apply this in production before deploying it.
-- Idempotent (DB_LAW): IF NOT EXISTS everywhere, so a second run changes nothing.

CREATE TABLE IF NOT EXISTS product_families (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug VARCHAR(160) NOT NULL,
  product_type_id INT UNSIGNED NOT NULL,
  brand_id INT UNSIGNED NULL,
  shipping_class_id SMALLINT UNSIGNED NOT NULL,
  name_es VARCHAR(200) NOT NULL,
  name_en VARCHAR(200) NOT NULL,
  description_es TEXT NOT NULL,
  description_en TEXT NOT NULL,
  allows_return TINYINT(1) NOT NULL DEFAULT 1,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_product_families_slug (slug),
  KEY ix_product_families_type (product_type_id),
  KEY ix_product_families_brand (brand_id),
  KEY ix_product_families_shipping_class (shipping_class_id),
  CONSTRAINT fk_product_families_type FOREIGN KEY (product_type_id)
    REFERENCES product_types (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_families_brand FOREIGN KEY (brand_id)
    REFERENCES brands (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_families_shipping_class FOREIGN KEY (shipping_class_id)
    REFERENCES shipping_classes (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_product_families_slug CHECK (slug <> 'live'),
  CONSTRAINT ck_product_families_flags CHECK (allows_return IN (0, 1) AND is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_family_axes (
  family_id INT UNSIGNED NOT NULL,
  group_id INT UNSIGNED NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_visual_axis TINYINT(1) NOT NULL DEFAULT 0,
  visual_marker TINYINT GENERATED ALWAYS AS (IF(is_visual_axis = 1, 1, NULL)) VIRTUAL,
  PRIMARY KEY (family_id, group_id),
  UNIQUE KEY uq_family_one_visual_axis (family_id, visual_marker),
  KEY ix_product_family_axes_group (group_id),
  CONSTRAINT fk_product_family_axes_family FOREIGN KEY (family_id)
    REFERENCES product_families (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_product_family_axes_group FOREIGN KEY (group_id)
    REFERENCES product_facet_groups (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_product_family_axes_visual CHECK (is_visual_axis IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_family_categories (
  family_id INT UNSIGNED NOT NULL,
  category_id SMALLINT UNSIGNED NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  is_featured TINYINT(1) NOT NULL DEFAULT 0,
  featured_until DATE NULL,
  featured_marker TINYINT GENERATED ALWAYS AS (IF(is_featured = 1, 1, NULL)) VIRTUAL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (family_id, category_id),
  UNIQUE KEY uq_family_one_featured (family_id, featured_marker),
  KEY ix_product_family_categories_category (category_id, family_id),
  CONSTRAINT fk_product_family_categories_family FOREIGN KEY (family_id)
    REFERENCES product_families (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_family_categories_category FOREIGN KEY (category_id)
    REFERENCES categories (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_product_family_categories_featured CHECK (is_featured IN (0, 1)),
  CONSTRAINT ck_product_family_categories_until CHECK (is_featured = 1 OR featured_until IS NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_family_media (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  family_id INT UNSIGNED NOT NULL,
  axis_value_id INT UNSIGNED NULL,
  media_sha256 CHAR(64) NOT NULL,
  thumb_sha256 CHAR(64) NULL,
  zoom_sha256 CHAR(64) NULL,
  alt_text_es VARCHAR(255) NULL,
  alt_text_en VARCHAR(255) NULL,
  sort_order INT NOT NULL DEFAULT 0,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_product_family_media_gallery (family_id, axis_value_id, sort_order),
  KEY ix_product_family_media_value (axis_value_id),
  KEY ix_product_family_media_blob (media_sha256),
  KEY ix_product_family_media_thumb (thumb_sha256),
  KEY ix_product_family_media_zoom (zoom_sha256),
  CONSTRAINT fk_product_family_media_family FOREIGN KEY (family_id)
    REFERENCES product_families (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_product_family_media_value FOREIGN KEY (axis_value_id)
    REFERENCES product_facet_values (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_family_media_blob FOREIGN KEY (media_sha256)
    REFERENCES media_blobs (sha256) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_family_media_thumb FOREIGN KEY (thumb_sha256)
    REFERENCES media_blobs (sha256) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_family_media_zoom FOREIGN KEY (zoom_sha256)
    REFERENCES media_blobs (sha256) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_product_family_media_flags CHECK (is_primary IN (0, 1) AND is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS catalog_slug_redirects (
  old_slug VARCHAR(160) NOT NULL,
  target_family_id INT UNSIGNED NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (old_slug),
  KEY ix_catalog_slug_redirects_family (target_family_id),
  CONSTRAINT fk_catalog_slug_redirects_family FOREIGN KEY (target_family_id)
    REFERENCES product_families (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_catalog_slug_redirects_slug CHECK (
    old_slug <> '' AND old_slug <> 'live' AND BINARY old_slug NOT REGEXP '[^a-z0-9-]')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE products
  ADD COLUMN IF NOT EXISTS family_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS variant_key VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN IF NOT EXISTS barcode VARCHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS min_stock INT UNSIGNED NOT NULL DEFAULT 5,
  ADD KEY IF NOT EXISTS ix_products_family (family_id),
  ADD UNIQUE KEY IF NOT EXISTS uq_products_family_variant (family_id, variant_key),
  ADD UNIQUE KEY IF NOT EXISTS uq_products_barcode (barcode),
  ADD CONSTRAINT fk_products_family FOREIGN KEY IF NOT EXISTS (family_id)
    REFERENCES product_families (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT IF NOT EXISTS ck_products_family_variant CHECK (
    (family_id IS NULL AND variant_key IS NULL)
    OR (family_id IS NOT NULL AND variant_key IS NOT NULL));
