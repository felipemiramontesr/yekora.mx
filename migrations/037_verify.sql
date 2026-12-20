-- FC 117 F0 · Verification counters of migration 037 (three versions of each product photo).
-- Aggregates only, never data rows; read-only. Run by scripts/migrateDb.ts after 037 is applied
-- or found registered. Not a migration (does not match MIGRATION_NAME).
-- Expected right after 037: the two columns, nullable (variant_columns 2), their two foreign keys
-- that refuse a deletion (restrict_keys 2), one index over each (variant_index_columns 2), and no
-- photo with a version yet (photos_with_versions 0): every existing photo keeps media_sha256 only.
SELECT
  (SELECT COUNT(*) FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_media'
      AND COLUMN_NAME IN ('thumb_sha256', 'zoom_sha256') AND IS_NULLABLE = 'YES') AS variant_columns,
  (SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS
    WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'product_media'
      AND CONSTRAINT_NAME IN ('fk_media_thumb', 'fk_media_zoom')
      AND DELETE_RULE = 'RESTRICT') AS restrict_keys,
  (SELECT COUNT(*) FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'product_media'
      AND INDEX_NAME IN ('ix_product_media_thumb', 'ix_product_media_zoom')) AS variant_index_columns,
  (SELECT COUNT(*) FROM product_media
    WHERE thumb_sha256 IS NOT NULL OR zoom_sha256 IS NOT NULL) AS photos_with_versions;
