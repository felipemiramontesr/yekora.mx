-- 042 · V0.176.0 · FC 131 F0 · 2026-12-24 · Merchandise moves between any two stores (K-136).
--
-- Adds:
--   stock_transfers        one row per transfer: from which store to which, its stage, why, and who
--                          asked for it, sent it, received it or cancelled it, and when
--   stock_transfer_items   its products: the units asked for and, once received, those that arrived
--   inventory_movements    two kinds more, TRANSFER_OUT (units leave the origin when it is sent) and
--                          TRANSFER_IN (units enter the destination when it is received), and the
--                          transfer each one belongs to.
--
-- The stage says which people and moments a row must have and which it cannot, column by column, so a
-- received transfer always names who sent it, and that is never who received it (four eyes). What did
-- not arrive needs a note. A store has no number here: any two different rows of store_locations.
-- Additive: no existing row changes and the running API keeps writing what it wrote.
-- Idempotent (DB_LAW): IF NOT EXISTS and IF EXISTS.

CREATE TABLE IF NOT EXISTS stock_transfers (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  from_location_id INT UNSIGNED NOT NULL,
  to_location_id INT UNSIGNED NOT NULL,
  status VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT 'REQUESTED',
  reason VARCHAR(255) NOT NULL,
  discrepancy_note VARCHAR(255) NULL,
  requested_by CHAR(36) NOT NULL,
  dispatched_by CHAR(36) NULL,
  received_by CHAR(36) NULL,
  cancelled_by CHAR(36) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  dispatched_at DATETIME NULL,
  received_at DATETIME NULL,
  cancelled_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY ix_stock_transfers_from (from_location_id, status, created_at, id),
  KEY ix_stock_transfers_to (to_location_id, status, created_at, id),
  KEY ix_stock_transfers_status (status, created_at, id),
  CONSTRAINT fk_stock_transfers_from FOREIGN KEY (from_location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_transfers_to FOREIGN KEY (to_location_id)
    REFERENCES store_locations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_transfers_requester FOREIGN KEY (requested_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_transfers_dispatcher FOREIGN KEY (dispatched_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_transfers_receiver FOREIGN KEY (received_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_transfers_canceller FOREIGN KEY (cancelled_by)
    REFERENCES users (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_stock_transfers_distinct CHECK (from_location_id <> to_location_id),
  CONSTRAINT ck_stock_transfers_status CHECK (
    status IN ('REQUESTED', 'IN_TRANSIT', 'RECEIVED', 'DISCREPANCY', 'CANCELLED')),
  CONSTRAINT ck_stock_transfers_dual_receive CHECK (
    dispatched_by IS NULL OR received_by IS NULL OR dispatched_by <> received_by),
  CONSTRAINT ck_stock_transfers_requested CHECK (
    status <> 'REQUESTED'
    OR (dispatched_by IS NULL AND dispatched_at IS NULL
      AND received_by IS NULL AND received_at IS NULL
      AND cancelled_by IS NULL AND cancelled_at IS NULL)),
  CONSTRAINT ck_stock_transfers_in_transit CHECK (
    status <> 'IN_TRANSIT'
    OR (dispatched_by IS NOT NULL AND dispatched_at IS NOT NULL
      AND received_by IS NULL AND received_at IS NULL
      AND cancelled_by IS NULL AND cancelled_at IS NULL)),
  CONSTRAINT ck_stock_transfers_completed CHECK (
    status NOT IN ('RECEIVED', 'DISCREPANCY')
    OR (dispatched_by IS NOT NULL AND dispatched_at IS NOT NULL
      AND received_by IS NOT NULL AND received_at IS NOT NULL
      AND cancelled_by IS NULL AND cancelled_at IS NULL)),
  CONSTRAINT ck_stock_transfers_cancelled CHECK (
    status <> 'CANCELLED'
    OR (cancelled_by IS NOT NULL AND cancelled_at IS NOT NULL
      AND dispatched_by IS NULL AND dispatched_at IS NULL
      AND received_by IS NULL AND received_at IS NULL)),
  CONSTRAINT ck_stock_transfers_discrepancy_note CHECK (
    status <> 'DISCREPANCY'
    OR (discrepancy_note IS NOT NULL AND CHAR_LENGTH(TRIM(discrepancy_note)) >= 5))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  transfer_id BIGINT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  quantity_requested INT UNSIGNED NOT NULL,
  quantity_received INT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_stock_transfer_items_product (transfer_id, product_id),
  KEY ix_stock_transfer_items_product (product_id),
  CONSTRAINT fk_stock_transfer_items_transfer FOREIGN KEY (transfer_id)
    REFERENCES stock_transfers (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT fk_stock_transfer_items_product FOREIGN KEY (product_id)
    REFERENCES products (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT ck_stock_transfer_items_requested CHECK (quantity_requested BETWEEN 1 AND 1000000),
  CONSTRAINT ck_stock_transfer_items_received CHECK (
    quantity_received IS NULL OR quantity_received <= quantity_requested)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE inventory_movements
  ADD COLUMN IF NOT EXISTS reference_transfer_id BIGINT UNSIGNED NULL,
  ADD KEY IF NOT EXISTS ix_inventory_movements_transfer (reference_transfer_id),
  ADD CONSTRAINT fk_inventory_movements_transfer FOREIGN KEY IF NOT EXISTS (reference_transfer_id)
    REFERENCES stock_transfers (id) ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE inventory_movements
  DROP CONSTRAINT IF EXISTS ck_inventory_movements_type,
  DROP CONSTRAINT IF EXISTS ck_inventory_movements_delta_sign,
  ADD CONSTRAINT ck_inventory_movements_type CHECK (movement_type IN (
    'INITIAL_STOCK', 'STOCK_IN', 'SHRINKAGE', 'MANUAL_ADJUSTMENT',
    'ONLINE_SALE', 'POS_SALE', 'ORDER_REFUND_RESTOCK', 'RETURN_RESTOCK',
    'TRANSFER_OUT', 'TRANSFER_IN')),
  ADD CONSTRAINT ck_inventory_movements_delta_sign CHECK (
    (movement_type IN ('INITIAL_STOCK', 'STOCK_IN', 'ORDER_REFUND_RESTOCK', 'RETURN_RESTOCK', 'TRANSFER_IN')
      AND quantity_delta > 0)
    OR (movement_type IN ('SHRINKAGE', 'ONLINE_SALE', 'POS_SALE', 'TRANSFER_OUT') AND quantity_delta < 0)
    OR (movement_type = 'MANUAL_ADJUSTMENT' AND quantity_delta <> 0));
