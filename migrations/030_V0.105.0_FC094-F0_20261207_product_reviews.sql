-- 030 · V0.105.0 · FC 094 F0 · 2026-12-07 · Verified-purchase product reviews (K-39 part B).
--
-- Adds:
--   product_reviews     one review per order line (UNIQUE order_item_id), written by the account
--                       that bought and received it. It starts PENDING; a moderator publishes,
--                       rejects (with a code from a closed catalog) or hides it. The reviewer is
--                       shown as first name and last initial, kept in display_name when it is
--                       written, so the review never needs the account's name again.
--   the permission reviews:moderate, granted to owner and admin.
--
-- user_id is NULL once the account is cancelled (ON DELETE SET NULL, LFPDPPP): the review stays as
-- «Cliente verificado» / «Verified buyer» with its rating and text, and nothing else of the person.
-- order_item_id is RESTRICT: a purchased line is never removed, and the review is the proof of it.
-- product_id and order_item_id are INT UNSIGNED because products.id and order_items.id are
-- (migrations 001 and 003); a different type would refuse the keys.
-- One review per account and product is judged by the service (FC 094 T1.1 U), not by an index:
-- user_id turns NULL on cancellation, and several NULL rows must be able to live together.
-- The reasons of a rejection are a closed catalog (rejection_code); rejection_reason is a note kept
-- only when the code is OTHER. No rating ever decides a moderation.
-- No route reads this table in this phase: the API starts using it in F1, once GrayMan has applied
-- 030 in production (FC 094 gate between F0 and F1).
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS and INSERT IGNORE.

CREATE TABLE IF NOT EXISTS product_reviews (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id INT UNSIGNED NOT NULL,
  order_item_id INT UNSIGNED NOT NULL,
  user_id CHAR(36) NULL,
  rating TINYINT UNSIGNED NOT NULL,
  title VARCHAR(120) NOT NULL,
  body VARCHAR(2000) NOT NULL,
  display_name VARCHAR(80) NOT NULL,
  locale VARCHAR(5) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  status VARCHAR(10) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'PENDING',
  rejection_code VARCHAR(24) CHARACTER SET ascii COLLATE ascii_bin NULL,
  rejection_reason VARCHAR(300) NULL,
  moderated_by CHAR(36) NULL,
  moderated_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_product_reviews_line (order_item_id),
  -- The public list of one product: published reviews by stars, newest first (keyset).
  KEY idx_reviews_product_status_rating (product_id, status, rating, created_at DESC, id DESC),
  -- The moderation queue: by status, oldest first.
  KEY idx_reviews_status_created (status, created_at, id),
  -- «Has this account reviewed this product?» and the account's own list.
  KEY ix_product_reviews_user_product (user_id, product_id),
  KEY ix_product_reviews_moderator (moderated_by),
  CONSTRAINT fk_product_reviews_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_product_reviews_line FOREIGN KEY (order_item_id)
    REFERENCES order_items (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_reviews_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_product_reviews_moderator FOREIGN KEY (moderated_by)
    REFERENCES users (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT ck_product_reviews_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT ck_product_reviews_status CHECK (
    status IN ('PENDING', 'PUBLISHED', 'REJECTED', 'HIDDEN')),
  CONSTRAINT ck_product_reviews_locale CHECK (locale IN ('es-MX', 'en')),
  CONSTRAINT ck_product_reviews_rejection CHECK (
    rejection_code IS NULL
    OR (status = 'REJECTED'
        AND rejection_code IN ('SPAM', 'OFFENSIVE', 'PERSONAL_DATA', 'OFF_TOPIC', 'OTHER'))),
  CONSTRAINT ck_product_reviews_reason CHECK (
    rejection_reason IS NULL OR rejection_code = 'OTHER')
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('reviews:moderate', 'reviews', 'Moderar reseñas de compra verificada: publicar, rechazar con motivo, ocultar y restaurar.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'reviews:moderate' FROM roles r WHERE r.id IN ('owner', 'admin');
