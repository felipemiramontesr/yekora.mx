-- Rollback of 039 (FC 127 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by dropping: it restores the encrypted backup taken
-- before the migration.
--
-- A guard runs before anything changes, because the columns of products hold one store: units or
-- reservations outside the web warehouse would be lost, so the rollback stops with SQLSTATE 45000.
-- Then the web warehouse is copied back to products, so what was sold from location_stock after F1
-- is kept. While the API before F1 is the one selling, products already holds the truth and
-- location_stock is a copy of the day of 039: square them before rolling back.

BEGIN NOT ATOMIC
  IF EXISTS (SELECT 1 FROM location_stock ls JOIN store_locations l ON l.id = ls.location_id
    WHERE l.is_web_fulfillment = 0 AND (ls.stock > 0 OR ls.reserved_stock > 0)) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = '039_down: there is stock outside the web warehouse';
  END IF;
END;

UPDATE products p
  JOIN location_stock ls ON ls.product_id = p.id
  JOIN store_locations l ON l.id = ls.location_id AND l.is_web_fulfillment = 1
  SET p.stock = ls.stock, p.reserved_stock = ls.reserved_stock, p.updated_at = p.updated_at;

DELETE FROM role_permissions WHERE permission_id = 'locations:manage';
DELETE FROM permissions WHERE id = 'locations:manage';
ALTER TABLE inventory_movements
  DROP FOREIGN KEY IF EXISTS fk_inventory_movements_location,
  DROP KEY IF EXISTS ix_inventory_movements_location_created_id,
  DROP COLUMN IF EXISTS location_id;
ALTER TABLE order_returns
  DROP FOREIGN KEY IF EXISTS fk_order_returns_location,
  DROP KEY IF EXISTS ix_order_returns_location_created_id,
  DROP COLUMN IF EXISTS location_id;
ALTER TABLE orders
  DROP FOREIGN KEY IF EXISTS fk_orders_location,
  DROP KEY IF EXISTS ix_orders_location_created_id,
  DROP COLUMN IF EXISTS location_id;
ALTER TABLE pos_shifts
  DROP FOREIGN KEY IF EXISTS fk_pos_shifts_location,
  DROP KEY IF EXISTS ix_pos_shifts_location,
  DROP COLUMN IF EXISTS location_id;
DROP TABLE IF EXISTS user_locations;
DROP TABLE IF EXISTS location_stock;
DROP TABLE IF EXISTS store_locations;
