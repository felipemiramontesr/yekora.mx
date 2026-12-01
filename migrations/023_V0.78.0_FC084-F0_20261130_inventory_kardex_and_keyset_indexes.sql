-- 023 · V0.78.0 · FC 084 F0 · 2026-11-30 · Inventory ledger and keyset indexes.
--
-- Adds:
--   inventory_movements  the append-only ledger of physical stock: every row keeps the balance
--                        before and after, and the database refuses one that does not add up or
--                        whose sign contradicts its type;
--   one INITIAL_STOCK row per product that already has stock, so the ledger is born squared;
--   the composite indexes of the keyset lists of the panel (date or name, then id);
--   the permissions inventory:read and inventory:write.
--
-- The timestamps of this file are written with UTC_TIMESTAMP(): the API reads them as UTC, and a
-- default would use the time zone of whoever applies the migration.
-- A deleted sandbox order or return (scripts/lib/sandboxPurge.ts) only unlinks its movements.
-- Idempotent (DB_LAW): CREATE TABLE IF NOT EXISTS, ADD INDEX IF NOT EXISTS, INSERT IGNORE and a
-- backfill that skips a product with movements.

CREATE TABLE IF NOT EXISTS inventory_movements (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id INT UNSIGNED NOT NULL,
  movement_type VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  quantity_delta INT NOT NULL,
  stock_before INT UNSIGNED NOT NULL,
  stock_after INT UNSIGNED NOT NULL,
  reason VARCHAR(255) NULL,
  reference_order_id INT UNSIGNED NULL,
  reference_return_id INT UNSIGNED NULL,
  actor_user_id CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_inventory_movements_created_id (created_at, id),
  KEY ix_inventory_movements_product_created_id (product_id, created_at, id),
  KEY ix_inventory_movements_type_created_id (movement_type, created_at, id),
  KEY ix_inventory_movements_order (reference_order_id),
  KEY ix_inventory_movements_return (reference_return_id),
  KEY ix_inventory_movements_actor (actor_user_id),
  CONSTRAINT fk_inventory_movements_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_inventory_movements_order FOREIGN KEY (reference_order_id)
    REFERENCES orders (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_inventory_movements_return FOREIGN KEY (reference_return_id)
    REFERENCES order_returns (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  CONSTRAINT fk_inventory_movements_actor FOREIGN KEY (actor_user_id)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_inventory_movements_type CHECK (movement_type IN (
    'INITIAL_STOCK', 'STOCK_IN', 'SHRINKAGE', 'MANUAL_ADJUSTMENT',
    'ONLINE_SALE', 'POS_SALE', 'ORDER_REFUND_RESTOCK', 'RETURN_RESTOCK')),
  CONSTRAINT ck_inventory_movements_delta_sign CHECK (
    (movement_type IN ('INITIAL_STOCK', 'STOCK_IN', 'ORDER_REFUND_RESTOCK', 'RETURN_RESTOCK')
      AND quantity_delta > 0)
    OR (movement_type IN ('SHRINKAGE', 'ONLINE_SALE', 'POS_SALE') AND quantity_delta < 0)
    OR (movement_type = 'MANUAL_ADJUSTMENT' AND quantity_delta <> 0)),
  CONSTRAINT ck_inventory_movements_balance CHECK (
    CAST(stock_before AS SIGNED) + quantity_delta = CAST(stock_after AS SIGNED))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO inventory_movements
  (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, created_at)
  SELECT p.id, 'INITIAL_STOCK', p.stock, 0, p.stock,
         'Saldo de apertura de inventario (migracion 023)', UTC_TIMESTAMP()
  FROM products p
  WHERE p.stock > 0
    AND NOT EXISTS (SELECT 1 FROM inventory_movements m WHERE m.product_id = p.id);

ALTER TABLE products ADD INDEX IF NOT EXISTS ix_products_name_es_id (name_es, id);

ALTER TABLE orders
  ADD INDEX IF NOT EXISTS ix_orders_created_id (created_at, id),
  ADD INDEX IF NOT EXISTS ix_orders_status_created_id (status_id, created_at, id),
  ADD INDEX IF NOT EXISTS ix_orders_user_created_id (user_id, created_at, id);

-- The new index serves fk_orders_user. MariaDB drops the implicit one on its own but keeps one
-- that was created by hand (after a rollback): saying it here leaves the same schema either way.
ALTER TABLE orders DROP INDEX IF EXISTS fk_orders_user;

ALTER TABLE order_returns
  ADD INDEX IF NOT EXISTS ix_order_returns_created_id (created_at, id),
  ADD INDEX IF NOT EXISTS ix_order_returns_status_created_id (status, created_at, id);

ALTER TABLE invoice_requests
  ADD INDEX IF NOT EXISTS ix_invoice_requests_requested_id (requested_at, id),
  ADD INDEX IF NOT EXISTS ix_invoice_requests_status_requested_id (status, requested_at, id);

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('inventory:read', 'inventory', 'Consultar existencias e historial de inventario.'),
  ('inventory:write', 'inventory', 'Registrar movimientos de inventario.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'inventory:read' FROM roles r
  WHERE r.id IN ('owner', 'admin', 'staff_catalog', 'staff_orders');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'inventory:write' FROM roles r WHERE r.id IN ('owner', 'admin', 'staff_catalog');
