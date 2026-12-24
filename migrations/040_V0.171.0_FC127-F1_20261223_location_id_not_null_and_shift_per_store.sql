-- 040 · V0.171.0 · FC 127 F1 · 2026-12-23 · Foundations for any number of stores: close (K-132).
--
-- Applied once F1 is live. It first squares what the API before F1 may have written between 039
-- and F1, when it knew no stores, and then closes what 039 left open:
--   1. A movement without a store moved products only, so its units are applied to the web
--      warehouse. The reservations of each store are counted again from their definition: the units
--      of its pending orders.
--   2. The rows left without a store take the web warehouse, and so does a person of the staff
--      without one.
--   3. location_id becomes NOT NULL in the four tables, and the one open till shift of the whole
--      company becomes one open shift per store.
--
-- Steps 1 and 2 are one transaction: a movement is applied and gets its store together, so running
-- the file again never applies it twice. With nothing written in between they change no row.
-- products.stock and products.reserved_stock are not touched: no running code uses them after F1.
-- Idempotent (DB_LAW): updates of NULL or different values only, and IF [NOT] EXISTS.

START TRANSACTION;

INSERT IGNORE INTO location_stock (location_id, product_id, stock, reserved_stock)
  SELECT l.id, p.id, 0, 0
  FROM products p JOIN store_locations l ON l.is_web_fulfillment = 1;

UPDATE orders o JOIN store_locations l ON l.is_web_fulfillment = 1
  SET o.location_id = l.id, o.updated_at = o.updated_at WHERE o.location_id IS NULL;

UPDATE location_stock ls
  JOIN store_locations l ON l.id = ls.location_id
  LEFT JOIN (
    SELECT m.product_id, SUM(m.quantity_delta) AS units
    FROM inventory_movements m WHERE m.location_id IS NULL GROUP BY m.product_id
  ) moved ON moved.product_id = ls.product_id AND l.is_web_fulfillment = 1
  LEFT JOIN (
    SELECT o.location_id, i.product_id, SUM(i.quantity) AS units
    FROM orders o JOIN order_items i ON i.order_id = o.id
    WHERE o.status_id = 1 GROUP BY o.location_id, i.product_id
  ) pending ON pending.location_id = ls.location_id AND pending.product_id = ls.product_id
  SET ls.stock = ls.stock + IFNULL(moved.units, 0),
      ls.reserved_stock = IFNULL(pending.units, 0)
  WHERE moved.units IS NOT NULL OR ls.reserved_stock <> IFNULL(pending.units, 0);

UPDATE inventory_movements m JOIN store_locations l ON l.is_web_fulfillment = 1
  SET m.location_id = l.id WHERE m.location_id IS NULL;
UPDATE pos_shifts s JOIN store_locations l ON l.is_web_fulfillment = 1
  SET s.location_id = l.id WHERE s.location_id IS NULL;
UPDATE order_returns r JOIN orders o ON o.id = r.order_id
  SET r.location_id = o.location_id, r.updated_at = r.updated_at WHERE r.location_id IS NULL;

INSERT IGNORE INTO user_locations (user_id, location_id)
  SELECT DISTINCT ur.user_id, l.id
  FROM user_roles ur JOIN store_locations l ON l.is_web_fulfillment = 1
  WHERE ur.role_id <> 'customer'
    AND NOT EXISTS (SELECT 1 FROM user_locations ul WHERE ul.user_id = ur.user_id);

COMMIT;

ALTER TABLE orders MODIFY COLUMN location_id INT UNSIGNED NOT NULL;
ALTER TABLE order_returns MODIFY COLUMN location_id INT UNSIGNED NOT NULL;
ALTER TABLE inventory_movements MODIFY COLUMN location_id INT UNSIGNED NOT NULL;
ALTER TABLE pos_shifts
  MODIFY COLUMN location_id INT UNSIGNED NOT NULL,
  ADD UNIQUE KEY IF NOT EXISTS uq_pos_shifts_open_per_location (location_id, open_marker),
  DROP KEY IF EXISTS uq_pos_shifts_single_open;
