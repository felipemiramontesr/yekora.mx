-- 028 · V0.98.0 · FC 088 F0 · 2026-12-04 · Email campaigns: the campaigns and their deliveries.
--
-- Adds:
--   email_campaigns            a campaign in both languages (subject and body in each, an optional
--                              button to https://yekora.mx/…), its optional audience filters (a
--                              CRM tag, a segment of FC 087), its status (DRAFT, QUEUED, COMPLETED,
--                              CANCELLED; never deleted) and its counters;
--   email_campaign_deliveries  one row per recipient of a launched campaign (never the address in
--                              clear), with its outbox event and its status (QUEUED, SENT, FAILED,
--                              SKIPPED_OPT_OUT, CANCELLED); a recipient appears once per campaign;
--   the permissions campaigns:read and campaigns:write.
--
-- A cancelled account (ARCO, FC 080) leaves its deliveries without owner (user_id ON DELETE SET
-- NULL), so the counters of the campaign stay true. The staff columns (created_by, launched_by)
-- are ON DELETE RESTRICT: an account that created or launched a campaign keeps its trail, and the
-- API refuses to cancel it (hasStaffHistory, F1). outbox_event_id is BIGINT UNSIGNED, the type of
-- outbox_events.id (migration 004; 810_AN).
-- No route changes in this phase: the API starts reading these tables in F1, once GrayMan has
-- applied 028 in production (FC 088 gate between F0 and F1).
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS and INSERT IGNORE.

CREATE TABLE IF NOT EXISTS email_campaigns (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL,
  subject_es VARCHAR(140) NOT NULL,
  body_es TEXT NOT NULL,
  subject_en VARCHAR(140) NOT NULL,
  body_en TEXT NOT NULL,
  cta_label_es VARCHAR(60) NULL,
  cta_label_en VARCHAR(60) NULL,
  -- The API admits only https://yekora.mx/…; the column refuses at least anything but https.
  cta_url VARCHAR(512) NULL,
  target_tag_id INT UNSIGNED NULL,
  target_segment VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
  status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'DRAFT',
  recipient_count INT UNSIGNED NOT NULL DEFAULT 0,
  sent_count INT UNSIGNED NOT NULL DEFAULT 0,
  failed_count INT UNSIGNED NOT NULL DEFAULT 0,
  skipped_opt_out_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_by CHAR(36) NULL,
  launched_by CHAR(36) NULL,
  launched_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_email_campaigns_created_id (created_at, id),
  KEY ix_email_campaigns_status (status, created_at),
  KEY ix_email_campaigns_creator (created_by),
  KEY ix_email_campaigns_launcher (launched_by),
  KEY ix_email_campaigns_tag (target_tag_id),
  CONSTRAINT fk_email_campaigns_tag FOREIGN KEY (target_tag_id)
    REFERENCES crm_tags (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_email_campaigns_creator FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_email_campaigns_launcher FOREIGN KEY (launched_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_email_campaigns_name CHECK (CHAR_LENGTH(TRIM(name)) >= 3),
  CONSTRAINT ck_email_campaigns_cta_url CHECK (cta_url IS NULL OR cta_url LIKE 'https://%'),
  CONSTRAINT ck_email_campaigns_segment CHECK (
    target_segment IS NULL OR target_segment IN ('VIP', 'REPEAT', 'NEW', 'PROSPECT')
  ),
  CONSTRAINT ck_email_campaigns_status CHECK (
    status IN ('DRAFT', 'QUEUED', 'COMPLETED', 'CANCELLED')
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS email_campaign_deliveries (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  campaign_id INT UNSIGNED NOT NULL,
  user_id CHAR(36) NULL,
  status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'QUEUED',
  outbox_event_id BIGINT UNSIGNED NULL,
  sent_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_campaign_delivery_user (campaign_id, user_id),
  KEY ix_campaign_deliveries_campaign_status (campaign_id, status),
  KEY ix_campaign_deliveries_user (user_id),
  KEY ix_campaign_deliveries_outbox (outbox_event_id),
  CONSTRAINT fk_campaign_deliveries_campaign FOREIGN KEY (campaign_id)
    REFERENCES email_campaigns (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_campaign_deliveries_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_campaign_deliveries_outbox FOREIGN KEY (outbox_event_id)
    REFERENCES outbox_events (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT ck_campaign_deliveries_status CHECK (
    status IN ('QUEUED', 'SENT', 'FAILED', 'SKIPPED_OPT_OUT', 'CANCELLED')
  )
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('campaigns:read', 'campaigns', 'Consultar campañas de correo y estado SPF/DKIM/DMARC.'),
  ('campaigns:write', 'campaigns', 'Crear, lanzar y cancelar campañas de correo.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'campaigns:read' FROM roles r
  WHERE r.id IN ('owner', 'admin', 'staff_orders', 'staff_catalog');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'campaigns:write' FROM roles r WHERE r.id IN ('owner', 'admin');
