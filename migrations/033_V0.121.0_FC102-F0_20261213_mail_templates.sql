-- 033 · V0.121.0 · FC 102 F0 · 2026-12-13 · The mail panel: the store's own words for its mail (K-103).
--
-- Adds:
--   mail_templates   one row per kind of mail and language whose words the store rewrote: the
--                    subject, the heading and the paragraphs (a JSON array), with a version that
--                    grows on every save, who saved it and when. No row means the words of the code,
--                    so an empty table sends every mail exactly as before.
--   the permission mail:templates, granted to owner and admin.
--
-- The kind is free ASCII text checked by the API against its closed catalog, never an ENUM (ADR
-- 0007). The language is one of the two the mail is written in (CHECK), and the paragraphs are
-- valid JSON (CHECK). updated_by lets go of the account when it is deleted (ON DELETE SET NULL).
-- Links, buttons, the order summary and the footer are never stored: they stay in mailRender.ts.
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS and INSERT IGNORE.

CREATE TABLE IF NOT EXISTS mail_templates (
  event_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  locale VARCHAR(8) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  subject VARCHAR(160) NOT NULL,
  heading VARCHAR(160) NOT NULL,
  paragraphs_json LONGTEXT NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_by CHAR(36) NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (event_type, locale),
  KEY ix_mail_templates_updated_by (updated_by),
  CONSTRAINT fk_mail_templates_user FOREIGN KEY (updated_by)
    REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT ck_mail_templates_locale CHECK (locale IN ('es-MX', 'en')),
  CONSTRAINT ck_mail_templates_json CHECK (JSON_VALID(paragraphs_json))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('mail:templates', 'mail', 'Ver y editar las palabras de los correos de la tienda, sin enlaces ni datos fijos.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'mail:templates' FROM roles r WHERE r.id IN ('owner', 'admin');
