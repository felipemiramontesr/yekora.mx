-- 027 · V0.95.0 · FC 087 F0 · 2026-12-03 · CRM: customer tags and staff notes.
--
-- Adds:
--   crm_tags            the tags the staff gives customers; a slug that never changes, a name, an
--                       optional description, and a logical retirement (is_active = 0), never a
--                       physical delete;
--   customer_tag_links  which customer carries which tag, and who assigned it; it goes with the
--                       customer's account (ARCO cancellation, FC 080);
--   customer_notes      append-only notes of the staff about a customer (3 to 1000 characters);
--                       they go with the customer's account too;
--   ix_users_created_id the keyset index of the customer directory (created_at DESC, id DESC);
--   the permissions crm:read and crm:write.
--
-- The staff columns (created_by, assigned_by, author_user_id) are ON DELETE RESTRICT: an account
-- that acted on the CRM keeps its trail, and the API refuses to cancel it (hasStaffHistory, F1).
-- No route changes in this phase: the API starts reading these tables in F1, once GrayMan has
-- applied 027 in production (FC 087 gate between F0 and F1).
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS, ADD INDEX IF NOT EXISTS and INSERT IGNORE.

CREATE TABLE IF NOT EXISTS crm_tags (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- Lower case and dashes, as the API checks it; ascii_bin, so two slugs never collide by case.
  slug VARCHAR(48) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(64) NOT NULL,
  description VARCHAR(240) NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_crm_tags_slug (slug),
  KEY ix_crm_tags_active_name (is_active, name, id),
  KEY ix_crm_tags_creator (created_by),
  CONSTRAINT fk_crm_tags_creator FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_crm_tags_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customer_tag_links (
  user_id CHAR(36) NOT NULL,
  tag_id INT UNSIGNED NOT NULL,
  assigned_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, tag_id),
  KEY ix_customer_tag_links_tag_user (tag_id, user_id),
  KEY ix_customer_tag_links_assigner (assigned_by),
  CONSTRAINT fk_customer_tag_links_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_customer_tag_links_tag FOREIGN KEY (tag_id)
    REFERENCES crm_tags (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_customer_tag_links_assigner FOREIGN KEY (assigned_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customer_notes (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id CHAR(36) NOT NULL,
  author_user_id CHAR(36) NOT NULL,
  body VARCHAR(1000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_customer_notes_user_created_id (user_id, created_at, id),
  KEY ix_customer_notes_author (author_user_id),
  CONSTRAINT fk_customer_notes_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_customer_notes_author FOREIGN KEY (author_user_id)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_customer_notes_body CHECK (CHAR_LENGTH(TRIM(body)) >= 3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users ADD INDEX IF NOT EXISTS ix_users_created_id (created_at, id);

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('crm:read', 'crm', 'Consultar clientes, métricas, notas y etiquetas.'),
  ('crm:write', 'crm', 'Agregar notas y administrar etiquetas de clientes.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'crm:read' FROM roles r
  WHERE r.id IN ('owner', 'admin', 'staff_orders', 'staff_catalog');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'crm:write' FROM roles r WHERE r.id IN ('owner', 'admin', 'staff_orders');
