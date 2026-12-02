-- 025 · V0.88.0 · FC 085 F0 · 2026-12-02 · Scheduled offers and discount coupons.
--
-- Adds:
--   product_promotions  a lower price for a product during a window; the database refuses a
--                       price of zero and a window that ends before it starts (overlaps and
--                       "lower than the regular price" are judged by the API under FOR UPDATE);
--   coupons             a code with a percentage or a fixed amount, a window, a minimum
--                       purchase and the limits of use; the database keeps the count under the
--                       global limit;
--   coupon_redemptions  the use of a coupon by one order: RESERVED at checkout, COMMITTED when
--                       paid, RELEASED when the order expires; it goes with its order (a sandbox
--                       purge deletes it, and the purge gives the use back);
--   three columns of orders: the coupon, its code as it was typed, and the discount in cents;
--   the permissions pricing:read and pricing:write.
--
-- No route changes in this phase: the API starts reading these tables in F1, once GrayMan has
-- applied 025 in production (FC 085 gate between F0 and F1).
-- Windows are stored in UTC (FC 085 T2.11): the console converts from Mexico's time.
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS, ADD COLUMN / INDEX / CONSTRAINT IF NOT EXISTS
-- and INSERT IGNORE.

CREATE TABLE IF NOT EXISTS product_promotions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id INT UNSIGNED NOT NULL,
  promo_price_mxn_cents INT UNSIGNED NOT NULL,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_product_promotions_product_active_window (product_id, is_active, starts_at, ends_at),
  KEY ix_product_promotions_created_id (created_at, id),
  KEY ix_product_promotions_creator (created_by),
  CONSTRAINT fk_product_promotions_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_product_promotions_creator FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_product_promotions_price CHECK (promo_price_mxn_cents > 0),
  CONSTRAINT ck_product_promotions_window CHECK (ends_at > starts_at),
  CONSTRAINT ck_product_promotions_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS coupons (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  -- Upper case, as the API normalizes it; ascii_bin, so «verano» and «VERANO» never collide.
  code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  discount_type VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  -- A percentage (1 to 90) or MXN cents (100 to 10,000,000), by discount_type.
  discount_value INT UNSIGNED NOT NULL,
  min_subtotal_mxn_cents INT UNSIGNED NOT NULL DEFAULT 0,
  max_discount_mxn_cents INT UNSIGNED NULL,
  max_uses INT UNSIGNED NULL,
  max_uses_per_customer INT UNSIGNED NULL,
  used_count INT UNSIGNED NOT NULL DEFAULT 0,
  starts_at DATETIME NOT NULL,
  ends_at DATETIME NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_by CHAR(36) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_coupons_code (code),
  KEY ix_coupons_created_id (created_at, id),
  KEY ix_coupons_active_window (is_active, starts_at, ends_at),
  KEY ix_coupons_creator (created_by),
  CONSTRAINT fk_coupons_creator FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_coupons_type CHECK (discount_type IN ('PERCENT', 'FIXED_MXN')),
  CONSTRAINT ck_coupons_value CHECK (
    (discount_type = 'PERCENT' AND discount_value BETWEEN 1 AND 90)
    OR (discount_type = 'FIXED_MXN' AND discount_value BETWEEN 100 AND 10000000)),
  CONSTRAINT ck_coupons_max_discount CHECK (max_discount_mxn_cents IS NULL OR max_discount_mxn_cents > 0),
  CONSTRAINT ck_coupons_max_uses CHECK (max_uses IS NULL OR max_uses > 0),
  CONSTRAINT ck_coupons_max_uses_per_customer CHECK (
    max_uses_per_customer IS NULL OR max_uses_per_customer > 0),
  CONSTRAINT ck_coupons_used CHECK (max_uses IS NULL OR used_count <= max_uses),
  CONSTRAINT ck_coupons_window CHECK (ends_at > starts_at),
  CONSTRAINT ck_coupons_active CHECK (is_active IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  coupon_id INT UNSIGNED NOT NULL,
  order_id INT UNSIGNED NOT NULL,
  -- The buyer's e-mail HMAC (the same pepper as orders): the limit per customer, without PII.
  customer_email_hmac CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  discount_mxn_cents INT UNSIGNED NOT NULL,
  status VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'RESERVED',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_coupon_redemptions_order (order_id),
  KEY ix_coupon_redemptions_coupon_customer (coupon_id, customer_email_hmac, status),
  CONSTRAINT fk_coupon_redemptions_coupon FOREIGN KEY (coupon_id)
    REFERENCES coupons (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_coupon_redemptions_order FOREIGN KEY (order_id)
    REFERENCES orders (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT ck_coupon_redemptions_discount CHECK (discount_mxn_cents > 0),
  CONSTRAINT ck_coupon_redemptions_status CHECK (status IN ('RESERVED', 'COMMITTED', 'RELEASED'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS coupon_id INT UNSIGNED NULL,
  ADD COLUMN IF NOT EXISTS coupon_code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NULL,
  ADD COLUMN IF NOT EXISTS discount_mxn_cents INT UNSIGNED NOT NULL DEFAULT 0,
  ADD INDEX IF NOT EXISTS ix_orders_coupon (coupon_id);

ALTER TABLE orders
  ADD CONSTRAINT fk_orders_coupon FOREIGN KEY IF NOT EXISTS (coupon_id)
    REFERENCES coupons (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('pricing:read', 'pricing', 'Consultar ofertas con vigencia y cupones.'),
  ('pricing:write', 'pricing', 'Crear, editar y retirar ofertas y cupones.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'pricing:read' FROM roles r
  WHERE r.id IN ('owner', 'admin', 'staff_catalog', 'staff_orders');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'pricing:write' FROM roles r WHERE r.id IN ('owner', 'admin', 'staff_catalog');
