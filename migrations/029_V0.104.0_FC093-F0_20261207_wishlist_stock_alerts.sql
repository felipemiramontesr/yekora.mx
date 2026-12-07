-- 029 · V0.104.0 · FC 093 F0 · 2026-12-07 · Wishlist and back-in-stock alerts (K-39 part A).
--
-- Adds:
--   wishlist_items  the products an account saved to come back to; one row per account and product;
--   stock_alerts    the «tell me when it is back» requests of an account for a product that is out
--                   of stock; notified_at is NULL while the request waits and is set, in the same
--                   transaction that queues the e-mail, when it is answered, so each request is
--                   answered at most once.
--
-- Both go with the account (ARCO cancellation, FC 080): ON DELETE CASCADE from users, and from
-- products too, so a product that is ever removed never leaves a dangling row. product_id is
-- INT UNSIGNED because products.id is (migration 001); a different type would refuse the key.
-- No permission is added: both tables are the account's own (`account:self`).
-- No route reads these tables in this phase: the API starts using them in F1, once GrayMan has
-- applied 029 in production (FC 093 gate between F0 and F1).
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS.

CREATE TABLE IF NOT EXISTS wishlist_items (
  user_id CHAR(36) NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, product_id),
  KEY ix_wishlist_items_product (product_id),
  CONSTRAINT fk_wishlist_items_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_wishlist_items_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_alerts (
  user_id CHAR(36) NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  notified_at TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (user_id, product_id),
  -- The restock looks up the pending requests of one product: never a full scan.
  KEY idx_stock_alerts_pending (product_id, notified_at),
  CONSTRAINT fk_stock_alerts_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_alerts_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE CASCADE ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
