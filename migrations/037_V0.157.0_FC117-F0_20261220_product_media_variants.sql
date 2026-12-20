-- 037 · V0.157.0 · FC 117 F0 · 2026-12-20 · Three versions of each product photo (K-121, option B1).
--
-- Adds to product_media the two other versions the browser cuts from the same crop:
--   thumb_sha256   the 300 px thumbnail of cards, thumbs.json and the strip of the gallery;
--   zoom_sha256    the version of up to 2000 px, downloaded only when the viewer opens.
-- media_sha256 stays the photo of the product page (up to 800 px for a photo saved from FC 117 F1).
--
-- Both are NULL for every photo that exists when this runs: those keep being served from
-- media_sha256 exactly as today, and FC 117 F1 accepts them unchanged when the gallery is reordered
-- (T1.4). Each version is a blob of media_blobs, never deleted while in use (ON DELETE RESTRICT),
-- and has its own index so that check is cheap. No ENUM nor SET (ADR 0003, ADR 0007).
-- The API reads the columns from FC 117 F1 on: apply this in production before deploying it.
-- Idempotent (DB_LAW): ADD COLUMN / KEY / FOREIGN KEY IF NOT EXISTS in one atomic ALTER, so a
-- second run changes nothing.

ALTER TABLE product_media
  ADD COLUMN IF NOT EXISTS thumb_sha256 CHAR(64) NULL,
  ADD COLUMN IF NOT EXISTS zoom_sha256 CHAR(64) NULL,
  ADD KEY IF NOT EXISTS ix_product_media_thumb (thumb_sha256),
  ADD KEY IF NOT EXISTS ix_product_media_zoom (zoom_sha256),
  ADD CONSTRAINT fk_media_thumb FOREIGN KEY IF NOT EXISTS (thumb_sha256)
    REFERENCES media_blobs (sha256) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT fk_media_zoom FOREIGN KEY IF NOT EXISTS (zoom_sha256)
    REFERENCES media_blobs (sha256) ON DELETE RESTRICT ON UPDATE RESTRICT;
