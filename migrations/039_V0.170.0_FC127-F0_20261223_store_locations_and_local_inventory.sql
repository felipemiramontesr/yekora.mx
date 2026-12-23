-- 039 · V0.170.0 · FC 127 F0 · 2026-12-23 · Foundations for any number of stores: expand (K-132).
--
-- Adds, without changing what the running API writes:
--   store_locations   one row per store. Exactly one may be the web warehouse: a generated marker
--                     under a unique key refuses a second one, and it is always active
--   location_stock    the stock and the reservations of each product in each store
--   user_locations    the stores each person of the staff works in
--   location_id       NULL for now, in pos_shifts, orders, order_returns and inventory_movements
--   the permission locations:manage, granted to owner and admin.
--
-- Backfill: the store there is today becomes TIENDA_1, the web warehouse. Every product copies its
-- stock and reservations to it, every person of the staff belongs to it, and every earlier shift,
-- order, return and movement happened in it (updated_at is kept: nothing else about them changed).
--
-- location_id stays NULL and uq_pos_shifts_single_open stays in place because the API before F1
-- inserts without a store: 040 closes both once F1 is live and squared. products.stock and
-- products.reserved_stock are not touched.
-- Idempotent (DB_LAW): IF NOT EXISTS, INSERT IGNORE and updates of NULL only.

CREATE TABLE IF NOT EXISTS store_locations (
  id INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  is_web_fulfillment TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  web_fulfillment_marker TINYINT GENERATED ALWAYS AS (IF(is_web_fulfillment = 1, 1, NULL)) VIRTUAL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_store_locations_code (code),
  UNIQUE KEY uq_store_locations_single_web (web_fulfillment_marker),
  CONSTRAINT ck_store_locations_flags CHECK (
    is_web_fulfillment IN (0, 1) AND is_active IN (0, 1)
    AND (is_web_fulfillment = 0 OR is_active = 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO store_locations (code, name, is_web_fulfillment, is_active) VALUES
  ('TIENDA_1', 'Tienda Principal', 1, 1);

CREATE TABLE IF NOT EXISTS location_stock (
  location_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  stock INT UNSIGNED NOT NULL DEFAULT 0,
  reserved_stock INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (location_id, product_id),
  KEY ix_location_stock_product (product_id),
  CONSTRAINT fk_location_stock_location FOREIGN KEY (location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_location_stock_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_location_stock_reserved CHECK (reserved_stock <= stock)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO location_stock (location_id, product_id, stock, reserved_stock)
  SELECT l.id, p.id, p.stock, p.reserved_stock
  FROM products p JOIN store_locations l ON l.is_web_fulfillment = 1;

CREATE TABLE IF NOT EXISTS user_locations (
  user_id CHAR(36) NOT NULL,
  location_id INT UNSIGNED NOT NULL,
  PRIMARY KEY (user_id, location_id),
  KEY ix_user_locations_location (location_id),
  CONSTRAINT fk_user_locations_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_user_locations_location FOREIGN KEY (location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO user_locations (user_id, location_id)
  SELECT DISTINCT ur.user_id, l.id
  FROM user_roles ur JOIN store_locations l ON l.is_web_fulfillment = 1
  WHERE ur.role_id <> 'customer';

ALTER TABLE pos_shifts
  ADD COLUMN IF NOT EXISTS location_id INT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS ix_pos_shifts_location (location_id, status, opened_at),
  ADD CONSTRAINT fk_pos_shifts_location FOREIGN KEY IF NOT EXISTS (location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS location_id INT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS ix_orders_location_created_id (location_id, created_at, id),
  ADD CONSTRAINT fk_orders_location FOREIGN KEY IF NOT EXISTS (location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE order_returns
  ADD COLUMN IF NOT EXISTS location_id INT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS ix_order_returns_location_created_id (location_id, created_at, id),
  ADD CONSTRAINT fk_order_returns_location FOREIGN KEY IF NOT EXISTS (location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE inventory_movements
  ADD COLUMN IF NOT EXISTS location_id INT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS ix_inventory_movements_location_created_id (location_id, created_at, id),
  ADD CONSTRAINT fk_inventory_movements_location FOREIGN KEY IF NOT EXISTS (location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

UPDATE pos_shifts s JOIN store_locations l ON l.is_web_fulfillment = 1
  SET s.location_id = l.id WHERE s.location_id IS NULL;
UPDATE orders o JOIN store_locations l ON l.is_web_fulfillment = 1
  SET o.location_id = l.id, o.updated_at = o.updated_at WHERE o.location_id IS NULL;
UPDATE order_returns r JOIN store_locations l ON l.is_web_fulfillment = 1
  SET r.location_id = l.id, r.updated_at = r.updated_at WHERE r.location_id IS NULL;
UPDATE inventory_movements m JOIN store_locations l ON l.is_web_fulfillment = 1
  SET m.location_id = l.id WHERE m.location_id IS NULL;

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('locations:manage', 'locations', 'Crear y editar tiendas y elegir la bodega de la tienda en línea.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'locations:manage' FROM roles r WHERE r.id IN ('owner', 'admin');
