-- Rollback of 037 (FC 117 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by dropping: it restores the encrypted backup taken
-- before the migration. The photo of each product stays in product_media.media_sha256.

ALTER TABLE product_media
  DROP FOREIGN KEY IF EXISTS fk_media_zoom,
  DROP FOREIGN KEY IF EXISTS fk_media_thumb,
  DROP KEY IF EXISTS ix_product_media_zoom,
  DROP KEY IF EXISTS ix_product_media_thumb,
  DROP COLUMN IF EXISTS zoom_sha256,
  DROP COLUMN IF EXISTS thumb_sha256;
