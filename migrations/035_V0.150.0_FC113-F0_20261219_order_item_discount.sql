-- 035 · V0.150.0 · FC 113 F0b · 2026-12-19 · Each line sold keeps the discount it took (K-116).
--
-- Adds to order_items:
--   discount_mxn_cents   the share of orders.discount_mxn_cents this line took when it was sold.
--
-- With a coupon that covers one product or one discipline, the discount is no longer spread over
-- the whole order, and neither the scope of the coupon nor the discipline of the product is a safe
-- source later: both may change after the sale. The line keeps its own copy, as allows_return does
-- (FC 071), and the refund suggested for a return reads it (T2.4).
-- NULL means the order was placed before the API wrote the copy: its refund keeps being prorated
-- over the whole order. No row that exists is touched. No ENUM nor SET (ADR 0003, ADR 0007).
-- The API writes and reads the column from FC 113 F1 on: apply this in production before it.
-- Idempotent (DB_LAW): ADD COLUMN IF NOT EXISTS, so a second run changes nothing.

ALTER TABLE order_items
  ADD COLUMN IF NOT EXISTS discount_mxn_cents INT UNSIGNED NULL;
