-- 034 · V0.149.0 · FC 113 F0 · 2026-12-18 · A coupon may cover one product or one discipline (K-116).
--
-- Adds to coupons:
--   scope_product_id    the only product the coupon discounts, or NULL.
--   scope_category_id   the only discipline the coupon discounts, or NULL.
--
-- Both NULL means the whole order, so every coupon that exists keeps working exactly as before
-- (T0.1). Never both at once: ck_coupons_scope_exclusive holds it in the table itself (T2.1). A
-- product or a discipline named by a coupon cannot be deleted (ON DELETE RESTRICT): the store
-- retires them instead. No ENUM nor SET (ADR 0003, ADR 0007).
-- The API reads these columns from FC 113 F1 on: apply this in production before deploying it.
-- Idempotent (DB_LAW): ADD COLUMN / KEY / CONSTRAINT IF NOT EXISTS, so a second run changes nothing.

ALTER TABLE coupons
  ADD COLUMN IF NOT EXISTS scope_product_id INT UNSIGNED NULL AFTER max_uses_per_customer,
  ADD COLUMN IF NOT EXISTS scope_category_id SMALLINT UNSIGNED NULL AFTER scope_product_id;

ALTER TABLE coupons
  ADD KEY IF NOT EXISTS ix_coupons_scope_product (scope_product_id),
  ADD KEY IF NOT EXISTS ix_coupons_scope_category (scope_category_id),
  ADD CONSTRAINT fk_coupons_scope_product FOREIGN KEY IF NOT EXISTS (scope_product_id)
    REFERENCES products (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT fk_coupons_scope_category FOREIGN KEY IF NOT EXISTS (scope_category_id)
    REFERENCES categories (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT IF NOT EXISTS ck_coupons_scope_exclusive CHECK (
    scope_product_id IS NULL OR scope_category_id IS NULL);
