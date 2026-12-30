-- 043 · V0.188.0 · FC 144 F0 · 2026-12-30 · A product may be featured by hand in one discipline (K-149).
--
-- Adds to product_categories, the pair of a product and each of its disciplines:
--   is_featured       1 when the store chose to feature the product in that discipline («Destacar
--                     aquí»); 0 for every pair that exists when this runs.
--   featured_until    the last day it stays featured, included, in Mexico City; NULL for no end.
--                     Only a featured pair has one.
--   featured_marker   1 when featured, NULL otherwise, computed by the engine: under a unique key
--                     with the product it refuses a second featured discipline, as 020, 021 and 039 do.
--
-- ix_product_categories_featured serves the reading of the featured pairs. No ENUM nor SET (ADR 0003,
-- ADR 0007). The running API lists its columns when it writes, so it keeps working before FC 144 F1:
-- no maintenance window. F1 reads these columns: apply this in production before deploying it.
-- Idempotent (DB_LAW): ADD … IF NOT EXISTS in one atomic ALTER, so a second run changes nothing.

ALTER TABLE product_categories
  ADD COLUMN IF NOT EXISTS is_featured TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS featured_until DATE NULL,
  ADD COLUMN IF NOT EXISTS featured_marker TINYINT
    GENERATED ALWAYS AS (IF(is_featured = 1, 1, NULL)) VIRTUAL,
  ADD UNIQUE KEY IF NOT EXISTS uq_product_categories_one_featured (product_id, featured_marker),
  ADD KEY IF NOT EXISTS ix_product_categories_featured (is_featured, category_id, product_id),
  ADD CONSTRAINT IF NOT EXISTS ck_product_categories_featured CHECK (is_featured IN (0, 1)),
  ADD CONSTRAINT IF NOT EXISTS ck_product_categories_featured_until CHECK (
    is_featured = 1 OR featured_until IS NULL);
