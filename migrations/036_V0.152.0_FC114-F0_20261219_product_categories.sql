-- 036 · V0.152.0 · FC 114 F0 · 2026-12-19 · A product may belong to several disciplines (K-117).
--
-- Creates product_categories, the link between a product and each of its disciplines:
--   sort_order   0 for the main discipline, the same one products.category_id names.
--
-- products.category_id stays, NOT NULL, as the main discipline (T0.1): whatever reads it today, the
-- canonical address included, keeps working before and after FC 114 F1. Every product that exists
-- when this runs gets its row from it. Until F1 nothing writes here: a product created or moved to
-- another discipline in between has no up-to-date row, and F1 must not take its absence as «none».
-- The key (product_id, category_id) makes a repeated discipline impossible (T2.1), and
-- ix_product_categories_category serves the filter of the catalog by discipline (T2.2). Neither a
-- product nor a discipline in use can be deleted (ON DELETE RESTRICT): the store retires them.
-- No ENUM nor SET (ADR 0003, ADR 0007).
-- The API reads the table from FC 114 F1 on: apply this in production before deploying it.
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS and INSERT IGNORE, so a second run changes nothing.

CREATE TABLE IF NOT EXISTS product_categories (
  product_id INT UNSIGNED NOT NULL,
  category_id SMALLINT UNSIGNED NOT NULL,
  sort_order SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (product_id, category_id),
  KEY ix_product_categories_category (category_id, product_id),
  CONSTRAINT fk_product_categories_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_categories_category FOREIGN KEY (category_id)
    REFERENCES categories (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO product_categories (product_id, category_id, sort_order)
SELECT id, category_id, 0 FROM products;
