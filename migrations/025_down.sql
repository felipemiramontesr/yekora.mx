-- Rollback of 025 (FC 085 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DELETE FROM role_permissions WHERE permission_id IN ('pricing:read', 'pricing:write');
DELETE FROM permissions WHERE id IN ('pricing:read', 'pricing:write');

-- The order's link to its coupon goes first: coupons cannot be dropped while orders point at it.
ALTER TABLE orders DROP FOREIGN KEY IF EXISTS fk_orders_coupon;
ALTER TABLE orders
  DROP INDEX IF EXISTS ix_orders_coupon,
  DROP COLUMN IF EXISTS coupon_id,
  DROP COLUMN IF EXISTS coupon_code,
  DROP COLUMN IF EXISTS discount_mxn_cents;

DROP TABLE IF EXISTS coupon_redemptions;
DROP TABLE IF EXISTS coupons;
DROP TABLE IF EXISTS product_promotions;
