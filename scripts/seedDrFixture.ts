/**
 * Seeds the database of the disaster-recovery drill (FC 090 F0 · K-50): business rows in every
 * table the rehearsal must carry across (users, products, inventory_movements, orders with their
 * items, coupons, crm_tags, email_campaigns) and six 200 KB images in `media_blobs` (1.2 MB in
 * all), so `bun scripts/restoreDbBackup.ts --rehearse --min-media 6` restores a realistic volume.
 *
 * The products and their ledger come from the E2E seed (scripts/lib/e2eStackSeed.ts, the same
 * catalog the browser suites use); the rest is written here. Every row is fictitious and fixed,
 * and the statements are idempotent: run twice, the database is the same. The images are WebP
 * containers (`RIFF…WEBP`) whose payload is a deterministic SHA-256 stream: incompressible like a
 * real photo, keyed by their real SHA-256, of a raster type migration 006 accepts. They are not
 * meant to be decoded, only carried and verified byte for byte.
 *
 * Connection from the environment, as scripts/migrateDb.ts: DB_HOST, DB_PORT (default 3306),
 * DB_USER, DB_PASSWORD, DB_NAME. It writes fictitious data, so it runs only on a `yekora_*`
 * database on this machine, never on a production name. Nothing secret is printed.
 *
 * CLI: `bun scripts/seedDrFixture.ts` (after `bun scripts/migrateDb.ts`).
 *
 * @module
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import mysql from 'mysql2/promise';
import {
  type E2eFixture,
  e2eStackSeed,
  type SeedStatement,
} from './lib/e2eStackSeed';
import { isLocalHost } from './lib/migrations';

const host = process.env.DB_HOST ?? '';
const database = process.env.DB_NAME ?? '';
if (!/^yekora_[a-z0-9_]+$/.test(database) || !isLocalHost(host)) {
  throw new Error(
    `seedDrFixture.ts runs only on a yekora_* database on this machine, not ${database}@${host}`
  );
}

/** How many images, and the bytes of each: six of 200 KB give the 1.2 MB the drill needs. */
const MEDIA_COUNT = 6;
const MEDIA_BYTES = 200 * 1024;

/** SHA-256 of a label: deterministic 32 bytes for the binary columns. */
const digest = (label: string): Buffer =>
  createHash('sha256').update(label).digest();

/** Deterministic bytes of any length: SHA-256 in counter mode over a label. */
function stream(label: string, length: number): Buffer {
  const blocks = Array.from({ length: Math.ceil(length / 32) }, (_, index) =>
    digest(`${label}:${index}`)
  );
  return Buffer.concat(blocks).subarray(0, length);
}

/** A WebP container of exactly `size` bytes around a deterministic payload. */
function webp(label: string, size: number): Buffer {
  const header = Buffer.alloc(20);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(size - 8, 4);
  header.write('WEBP', 8, 'ascii');
  header.write('VP8L', 12, 'ascii');
  header.writeUInt32LE(size - 20, 16);
  return Buffer.concat([header, stream(label, size - 20)]);
}

/** A fixed UUID per drill user: `00000000-0000-4000-8000-00000000d00n`. */
const userId = (n: number) =>
  `00000000-0000-4000-8000-${(0xd000 + n).toString(16).padStart(12, '0')}`;

/** Not a usable password: an argon2id-shaped value, as the column demands, that no input hashes to. */
const UNUSABLE_HASH = `$argon2id$v=19$m=65536,t=3,p=4$${'A'.repeat(22)}$${'A'.repeat(43)}`;

/** The rows this drill adds to the E2E catalog. */
function drillStatements(): SeedStatement[] {
  const users = [1, 2, 3].map((n) => ({
    sql: "INSERT IGNORE INTO users (id, email, password_hash, full_name, email_verified_at, preferred_locale) VALUES (?, ?, ?, ?, UTC_TIMESTAMP(), 'es-MX')",
    params: [
      userId(n),
      `simulacro${n}@example.invalid`,
      UNUSABLE_HASH,
      `Cliente Simulacro ${n}`,
    ],
  }));
  const orders = [1, 2, 3].flatMap((n) => {
    const number = `YEK-2026-DR00000${n}`;
    return [
      {
        // PENDING_PAYMENT by card to Aguascalientes: 1 unit of 1 160.00 MXN with VAT, plus 150.00 shipping.
        sql: "INSERT IGNORE INTO orders (location_id, user_id, order_number, status_id, payment_method_id, shipping_zone_id, items_base_mxn_cents, items_tax_mxn_cents, items_total_mxn_cents, shipping_base_mxn_cents, shipping_tax_mxn_cents, shipping_total_mxn_cents, total_mxn_cents, customer_name_enc, customer_email_enc, customer_phone_enc, shipping_address_enc, customer_email_hmac, access_token_hash, privacy_consent_at, expires_at, locale, is_test) SELECT l.id, ?, ?, s.id, m.id, z.id, 100000, 16000, 116000, 12931, 2069, 15000, 131000, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL 1 DAY, 'es-MX', 1 FROM order_statuses s JOIN payment_methods m ON m.code = 'CARD' JOIN shipping_zones z ON z.code = 'AGU' JOIN store_locations l ON l.is_web_fulfillment = 1 WHERE s.code = 'PENDING_PAYMENT'",
        params: [
          userId(n),
          number,
          stream(`${number}:name`, 96),
          stream(`${number}:email`, 96),
          stream(`${number}:phone`, 64),
          stream(`${number}:address`, 320),
          digest(`${number}:email-hmac`),
          digest(`${number}:access-token`),
        ],
      },
      {
        sql: "INSERT INTO order_items (order_id, product_id, sku, quantity, unit_price_mxn_cents, line_base_mxn_cents, line_tax_mxn_cents, line_total_mxn_cents) SELECT o.id, p.id, p.sku, 1, 116000, 100000, 16000, 116000 FROM orders o JOIN products p ON p.sku = 'E2E-0001' WHERE o.order_number = ? AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id = o.id)",
        params: [number],
      },
    ];
  });
  const media = Array.from({ length: MEDIA_COUNT }, (_, n) => {
    const bytes = webp(`dr-media-${n}`, MEDIA_BYTES);
    return {
      sql: "INSERT IGNORE INTO media_blobs (sha256, mime_type, width, height, size_bytes, media_data) VALUES (?, 'image/webp', 1200, 1200, ?, ?)",
      params: [
        createHash('sha256').update(bytes).digest('hex'),
        bytes.length,
        bytes,
      ],
    };
  });
  return [
    ...users,
    ...orders,
    {
      sql: "INSERT IGNORE INTO coupons (code, discount_type, discount_value, starts_at, ends_at, is_active) VALUES ('SIMULACRO10', 'PERCENT', 10, UTC_TIMESTAMP(), UTC_TIMESTAMP() + INTERVAL 30 DAY, 0)",
      params: [],
    },
    {
      sql: "INSERT IGNORE INTO crm_tags (slug, name, description) VALUES ('simulacro-dr', 'Simulacro DR', 'Etiqueta del simulacro de restauración (FC 090)')",
      params: [],
    },
    {
      sql: "INSERT INTO email_campaigns (name, subject_es, body_es, subject_en, body_en, status) SELECT 'Simulacro DR', 'Asunto del simulacro', 'Cuerpo del simulacro de restauración.', 'Drill subject', 'Body of the restore drill.', 'DRAFT' FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM email_campaigns WHERE name = 'Simulacro DR')",
      params: [],
    },
    ...media,
  ];
}

const fixture = JSON.parse(
  readFileSync('e2e/fixtures/catalog.json', 'utf8')
) as E2eFixture;
const statements = [...e2eStackSeed(fixture), ...drillStatements()];

const connection = await mysql.createConnection({
  host,
  port: Number(process.env.DB_PORT ?? 3306),
  user: process.env.DB_USER ?? 'root',
  password: process.env.DB_PASSWORD ?? '',
  database,
});
try {
  await connection.beginTransaction();
  for (const { sql, params } of statements) await connection.query(sql, params);
  await connection.commit();
} catch (error) {
  await connection.rollback();
  throw error;
} finally {
  await connection.end();
}
console.log(
  `[OK] DR drill seeded: ${statements.length} statements on ${database} · ${MEDIA_COUNT} images of ${MEDIA_BYTES} bytes.`
);
