-- 032 · V0.111.0 · FC 099 F1 · 2026-12-10 · The maintenance mode of the store (K-100).
--
-- Adds:
--   store_maintenance   one row (id = 1, CHECK) with the window of maintenance: whether it is on,
--                       why (internal), the public message in Spanish and English, when it started,
--                       when it ends by itself, who changed it and whether the panel or a deploy did.
--                       The API reads it as active only while active = 1 and ends_at is still ahead
--                       (FC 099 T0.2), so a forgotten window closes itself and never stays stuck.
--
-- A window that is on always has its start and its end, with the end after the start (CHECK).
-- updated_by is NULL for a deploy and once the account is gone (ON DELETE SET NULL).
-- The row is seeded off, so the store behaves the same until someone turns it on.
-- No permission is added: the panel uses users:manage, which the owner and the administrators hold.
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS and INSERT IGNORE.

CREATE TABLE IF NOT EXISTS store_maintenance (
  id TINYINT UNSIGNED NOT NULL,
  active TINYINT(1) NOT NULL DEFAULT 0,
  reason VARCHAR(300) NOT NULL DEFAULT '',
  public_message_es VARCHAR(300) NOT NULL DEFAULT '',
  public_message_en VARCHAR(300) NOT NULL DEFAULT '',
  started_at DATETIME NULL,
  ends_at DATETIME NULL,
  updated_by CHAR(36) NULL,
  source VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'panel',
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_store_maintenance_updated_by (updated_by),
  CONSTRAINT fk_store_maintenance_updated_by FOREIGN KEY (updated_by)
    REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT ck_store_maintenance_single CHECK (id = 1),
  CONSTRAINT ck_store_maintenance_source CHECK (source IN ('panel', 'deploy')),
  CONSTRAINT ck_store_maintenance_window CHECK (
    active = 0
    OR (started_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at > started_at))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO store_maintenance (id, active, reason, public_message_es, public_message_en)
  VALUES (1, 0, '', '', '');
