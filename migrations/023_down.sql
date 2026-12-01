-- Rollback of 023 (FC 084 F0). Local use only: scripts/migrateDb.ts --down refuses any host but
-- localhost. Production never rolls back by deleting: it restores the encrypted backup taken
-- before the migration.

DELETE FROM role_permissions WHERE permission_id IN ('inventory:read', 'inventory:write');
DELETE FROM permissions WHERE id IN ('inventory:read', 'inventory:write');

DROP TABLE IF EXISTS inventory_movements;

ALTER TABLE products DROP INDEX IF EXISTS ix_products_name_es_id;

-- MariaDB silently dropped the implicit index of fk_orders_user when 023 added an index that
-- starts with user_id, and refuses to drop that one while the foreign key has no other.
ALTER TABLE orders ADD INDEX IF NOT EXISTS fk_orders_user (user_id);

ALTER TABLE orders
  DROP INDEX IF EXISTS ix_orders_created_id,
  DROP INDEX IF EXISTS ix_orders_status_created_id,
  DROP INDEX IF EXISTS ix_orders_user_created_id;

ALTER TABLE order_returns
  DROP INDEX IF EXISTS ix_order_returns_created_id,
  DROP INDEX IF EXISTS ix_order_returns_status_created_id;

ALTER TABLE invoice_requests
  DROP INDEX IF EXISTS ix_invoice_requests_requested_id,
  DROP INDEX IF EXISTS ix_invoice_requests_status_requested_id;
