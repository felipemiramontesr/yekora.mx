-- 024 · V0.79.0 · FC 084 F1 · 2026-11-30 · Squares the inventory ledger with the stock.
--
-- Data only. Between 023 (the ledger and its opening balance) and the release that writes a
-- movement with every change of stock, sales moved `products.stock` with no row. This adds one
-- MANUAL_ADJUSTMENT to each product whose stock differs from the sum of its movements, so the
-- ledger adds up again. Apply it right after that release is live.
-- A product whose movements add to less than zero is left alone (stock_before cannot say it) and
-- shows in 024_verify.sql as mismatched.
-- Idempotent (DB_LAW): once a product adds up, a second run finds nothing.

INSERT INTO inventory_movements
  (product_id, movement_type, quantity_delta, stock_before, stock_after, reason, created_at)
  SELECT p.id, 'MANUAL_ADJUSTMENT', CAST(p.stock AS SIGNED) - s.total, s.total, p.stock,
         'Cuadre de transicion tras despliegue FC 084', UTC_TIMESTAMP()
  FROM products p
  JOIN (
    SELECT q.id, IFNULL(SUM(m.quantity_delta), 0) AS total
    FROM products q LEFT JOIN inventory_movements m ON m.product_id = q.id
    GROUP BY q.id
  ) s ON s.id = p.id
  WHERE p.stock <> s.total AND s.total >= 0;
