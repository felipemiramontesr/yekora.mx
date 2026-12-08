-- 031 · V0.106.0 · FC 095 F0 · 2026-12-08 · Order blocking and real erasure at the legal term (K-96).
--
-- Adds:
--   orders.blocked_at        set when the buyer's account is deleted (LFPDPPP Arts. 2-III, 10, 24):
--                            from then on the order is hidden from the everyday panel and kept only
--                            for the legal and tax duties.
--   orders.legal_hold        1 while a review, claim or litigation forbids erasing the order.
--   orders.legal_hold_reason why, in a few words and without personal data.
--   idx_orders_retention     (blocked_at, legal_hold, created_at): the preview and the purge read
--                            by these three, never a full scan.
--   the permission orders:retention, granted to owner only (an administrator holds none, so it can
--   grant none: FC 089 T1.1, T1.2).
--
-- Two foreign keys stop forbidding an erasure that is legal after 10 years (CCom 38, 46, 49):
--   pos_cash_movements.return_id  RESTRICT → SET NULL: the closed cash shift keeps every movement
--                                 and its totals; only the link to the erased return is lost.
--   product_reviews.order_item_id NOT NULL + RESTRICT → NULL + SET NULL: the review stays, already
--                                 without the name of its author, and UNIQUE (order_item_id) keeps
--                                 working because MariaDB lets several NULL live together.
-- inventory_movements (reference_order_id, reference_return_id) is already SET NULL and
-- coupon_redemptions already CASCADE; nothing else points at an order.
--
-- No row is changed or deleted here: erasing is a decision of the owner, taken in the API with a
-- preview and a backup (FC 095 T1.1). The term itself lives in apps/api/src/lib/retentionGates.ts.
-- Idempotent (DB_LAW): ADD COLUMN / ADD INDEX IF NOT EXISTS, DROP FOREIGN KEY IF EXISTS before
-- each ADD, and INSERT IGNORE.

ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS blocked_at DATETIME NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS legal_hold TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS legal_hold_reason VARCHAR(240)
    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL DEFAULT NULL,
  ADD INDEX IF NOT EXISTS idx_orders_retention (blocked_at, legal_hold, created_at);

ALTER TABLE pos_cash_movements
  DROP FOREIGN KEY IF EXISTS fk_pos_cash_movements_return;

ALTER TABLE pos_cash_movements
  ADD CONSTRAINT fk_pos_cash_movements_return FOREIGN KEY (return_id)
    REFERENCES order_returns (id) ON DELETE SET NULL ON UPDATE RESTRICT;

ALTER TABLE product_reviews
  DROP FOREIGN KEY IF EXISTS fk_product_reviews_line;

ALTER TABLE product_reviews
  MODIFY order_item_id INT UNSIGNED NULL;

ALTER TABLE product_reviews
  ADD CONSTRAINT fk_product_reviews_line FOREIGN KEY (order_item_id)
    REFERENCES order_items (id) ON DELETE SET NULL ON UPDATE RESTRICT;

INSERT IGNORE INTO permissions (id, module, description) VALUES
  ('orders:retention', 'orders', 'Retención y supresión de pedidos al cumplir el plazo legal: vista previa, retención legal, consulta de pedidos bloqueados y supresión definitiva. Solo el Dueño.');

INSERT IGNORE INTO role_permissions (role_id, permission_id)
  SELECT r.id, 'orders:retention' FROM roles r WHERE r.id = 'owner';
