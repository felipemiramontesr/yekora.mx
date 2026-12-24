-- DEVELOPMENT AND TEST DATA ONLY (FC 008 F1). Never applied in production: scripts/migrateDb.ts
-- --seed-dev refuses any host but localhost. These products are fictitious placeholders for
-- building and testing the catalog; real products are loaded by an Admin account (K-07).
-- Idempotent: INSERT IGNORE by unique sku / (product_id, sort_order).
-- FC 011: every product carries weight (g), dimensions (mm) and a shipping class; migration 002
-- makes them mandatory, so these fictitious ones include plausible boxed values.

INSERT IGNORE INTO products
  (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents,
   weight_grams, length_mm, width_mm, height_mm, shipping_class_id)
SELECT 'DEV-0001', 'dev-mochila-ligera-28l', c.id,
  'Mochila ligera 28 L (prueba)', 'Light backpack 28 L (test)',
  'Producto ficticio para desarrollo local.', 'Fictitious product for local development.',
  185000, 1200, 500, 300, 200, k.id
FROM categories c
  JOIN shipping_classes k ON k.slug = 'estandar'
WHERE c.slug = 'senderismo';

INSERT IGNORE INTO products
  (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents,
   weight_grams, length_mm, width_mm, height_mm, shipping_class_id)
SELECT 'DEV-0002', 'dev-arnes-alpino', c.id,
  'Arnés alpino (prueba)', 'Alpine harness (test)',
  'Producto ficticio para desarrollo local.', 'Fictitious product for local development.',
  485000, 450, 300, 250, 100, k.id
FROM categories c
  JOIN shipping_classes k ON k.slug = 'estandar'
WHERE c.slug = 'escalada';

INSERT IGNORE INTO products
  (sku, slug, category_id, name_es, name_en, description_es, description_en, price_mxn_cents,
   weight_grams, length_mm, width_mm, height_mm, shipping_class_id)
SELECT 'DEV-0003', 'dev-tenis-trail', c.id,
  'Tenis de trail (prueba)', 'Trail shoes (test)',
  'Producto ficticio para desarrollo local.', 'Fictitious product for local development.',
  259900, 900, 330, 220, 130, k.id
FROM categories c
  JOIN shipping_classes k ON k.slug = 'estandar'
WHERE c.slug = 'trail-running';

-- FC 127: the units belong to a store; the web sells those of its warehouse. Each one opens its ledger.
INSERT IGNORE INTO location_stock (location_id, product_id, stock)
SELECT l.id, p.id, CASE p.sku WHEN 'DEV-0001' THEN 12 WHEN 'DEV-0002' THEN 4 ELSE 0 END
FROM products p
  JOIN store_locations l ON l.is_web_fulfillment = 1
WHERE p.sku IN ('DEV-0001', 'DEV-0002', 'DEV-0003');

INSERT INTO inventory_movements
  (location_id, product_id, movement_type, quantity_delta, stock_before, stock_after, reason)
SELECT ls.location_id, p.id, 'INITIAL_STOCK', ls.stock, 0, ls.stock, 'Inventario inicial de desarrollo'
FROM products p
  JOIN location_stock ls ON ls.product_id = p.id
WHERE p.sku IN ('DEV-0001', 'DEV-0002') AND ls.stock > 0
  AND NOT EXISTS (SELECT 1 FROM inventory_movements m WHERE m.product_id = p.id);

INSERT IGNORE INTO product_images (product_id, path, alt_es, alt_en, sort_order)
SELECT p.id, '/images/products/dev-arnes-alpino-1.webp', 'Arnés alpino de prueba', 'Test alpine harness', 1
FROM products p WHERE p.sku = 'DEV-0002';

-- Canonical FIX row of the FC (485000 MXN cents / 18.5000 = 26216 USD cents).
INSERT IGNORE INTO exchange_rates (series_id, determination_date, rate_decimal)
VALUES ('SF43718', '2026-10-16', 18.5000);
