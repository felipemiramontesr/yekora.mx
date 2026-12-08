-- Rollback of 031 (FC 095 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration. It refuses to run, and changes nothing, while a review has lost its order
-- line: the old column does not admit NULL and a review is never deleted to make it fit.

-- The guard goes first, so a refusal changes nothing. A review without its line puts two rows into a
-- table whose key admits one, and the duplicate stops the script (a CHECK cannot read a column that
-- has a SET NULL key, and a NOT NULL change would not stop outside strict mode).
DROP TEMPORARY TABLE IF EXISTS down_guard;
CREATE TEMPORARY TABLE down_guard (n TINYINT PRIMARY KEY);
INSERT INTO down_guard (n)
  SELECT 1 FROM product_reviews WHERE order_item_id IS NULL
  UNION ALL
  SELECT 1 FROM DUAL
    WHERE EXISTS (SELECT 1 FROM product_reviews WHERE order_item_id IS NULL);
DROP TEMPORARY TABLE down_guard;

DELETE FROM role_permissions WHERE permission_id = 'orders:retention';
DELETE FROM permissions WHERE id = 'orders:retention';

ALTER TABLE product_reviews
  DROP FOREIGN KEY IF EXISTS fk_product_reviews_line;

ALTER TABLE product_reviews
  MODIFY order_item_id INT UNSIGNED NOT NULL;

ALTER TABLE product_reviews
  ADD CONSTRAINT fk_product_reviews_line FOREIGN KEY (order_item_id)
    REFERENCES order_items (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE pos_cash_movements
  DROP FOREIGN KEY IF EXISTS fk_pos_cash_movements_return;

ALTER TABLE pos_cash_movements
  ADD CONSTRAINT fk_pos_cash_movements_return FOREIGN KEY (return_id)
    REFERENCES order_returns (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE orders
  DROP INDEX IF EXISTS idx_orders_retention,
  DROP COLUMN IF EXISTS legal_hold_reason,
  DROP COLUMN IF EXISTS legal_hold,
  DROP COLUMN IF EXISTS blocked_at;
