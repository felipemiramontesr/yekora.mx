import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  decide,
  formatCounters,
  isLocalHost,
  isYekoraDatabase,
  MIGRATION_NAME,
  migrationChecksum,
  pendingOrder,
  stepsToApply,
  verifyFileFor,
  type MigrationDecision,
} from './migrations';

describe('migration names', () => {
  it('accepts only the canonical scheme and orders by number', () => {
    expect(
      pendingOrder([
        '002_V0.4.1_FC009-F2_20261101_add_stock_index.sql',
        'seed_dev.sql',
        '001_down.sql',
        '001_V0.4.0_FC008-F1_20261018_create_catalog_schema.sql',
        '003_bad name.sql',
        '004_V0.5.0_FC010-F1_20261201_Upper.sql',
      ])
    ).toEqual([
      '001_V0.4.0_FC008-F1_20261018_create_catalog_schema.sql',
      '002_V0.4.1_FC009-F2_20261101_add_stock_index.sql',
    ]);
  });

  it('keeps every real migration of the repo canonical', () => {
    const sql = readdirSync('migrations').filter(
      (name) => name.endsWith('.sql') && !['seed_dev.sql'].includes(name)
    );
    // Rollbacks and verification counters (FC 015) sit next to their migration by number.
    const migrations = sql.filter(
      (name) => !name.endsWith('_down.sql') && !name.endsWith('_verify.sql')
    );
    expect(migrations.length).toBeGreaterThan(0);
    for (const name of migrations) expect(name).toMatch(MIGRATION_NAME);
  });
});

describe('checksums', () => {
  it('ignores CRLF vs LF, so Windows and Linux agree', () => {
    expect(migrationChecksum('SELECT 1;\r\nSELECT 2;\r\n')).toBe(
      migrationChecksum('SELECT 1;\nSELECT 2;\n')
    );
  });

  it('changes when the SQL changes', () => {
    expect(migrationChecksum('SELECT 1;')).not.toBe(
      migrationChecksum('SELECT 2;')
    );
    expect(migrationChecksum('')).toMatch(/^[0-9a-f]{64}$/);
  });
});

// T1.3 · R: an applied migration is skipped if unchanged and aborts the run if altered.
describe('decide (T1.3)', () => {
  it.each([
    ['abc', undefined, 'apply'],
    ['abc', 'abc', 'skip'],
    ['abc', 'def', 'tampered'],
  ] as const)(
    'checksum %s vs registry %s → %s',
    (checksum, registered, decision) => {
      expect(decide(checksum, registered)).toBe(decision);
    }
  );
});

describe('isLocalHost (dev data and rollbacks never reach production)', () => {
  it.each(['localhost', '127.0.0.1', '::1', ' LOCALHOST '])(
    '%s is local',
    (host) => {
      expect(isLocalHost(host)).toBe(true);
    }
  );
  it.each(['srv1234.hstgr.io', 'db.example.com', 'localhost.evil.com', ''])(
    '%s is not local',
    (host) => {
      expect(isLocalHost(host)).toBe(false);
    }
  );
});

describe('isYekoraDatabase (never touch other projects on a shared server)', () => {
  it.each([
    'yekora_dev',
    'yekora_restore',
    'yekora_prod_2026',
    // Hostinger prefixes every database with the account id.
    'u123456789_yekora',
    'u123456789_yekora_prod',
  ])('%s is Yekora', (name) => {
    expect(isYekoraDatabase(name)).toBe(true);
  });
  it.each([
    'archon',
    'dreamtek',
    'mysql',
    'yekora',
    'yekora_',
    'YEKORA_DEV',
    'yekora_dev; DROP',
    // Other projects on the same Hostinger account, or a malformed prefix.
    'u123456789_archon',
    'u123456789_yekora_',
    'u_yekora',
    'x123_yekora',
    'u123456789_yekoraprod',
  ])('%s is refused', (name) => {
    expect(isYekoraDatabase(name)).toBe(false);
  });
});

describe('stepsToApply (one named migration per production run, in order)', () => {
  const A = '001_V0.4.0_FC008-F1_20261018_create_catalog_schema.sql';
  const B = '002_V0.5.0_FC009-F1_20261101_add_orders.sql';
  const C = '003_V0.5.0_FC009-F2_20261102_add_payments.sql';
  const plan = (
    a: MigrationDecision,
    b: MigrationDecision,
    c: MigrationDecision
  ) => [
    { file: A, decision: a },
    { file: B, decision: b },
    { file: C, decision: c },
  ];

  it('applies every pending migration without a target (local development)', () => {
    expect(
      stepsToApply(plan('skip', 'apply', 'apply')).map((s) => s.file)
    ).toEqual([B, C]);
  });

  it('applies only the target when everything before it is applied', () => {
    expect(
      stepsToApply(plan('skip', 'apply', 'apply'), B).map((s) => s.file)
    ).toEqual([B]);
  });

  it('is a safe no-op when the target was already applied unchanged', () => {
    expect(stepsToApply(plan('skip', 'skip', 'apply'), B)).toEqual([]);
  });

  it('refuses a target while an earlier migration is pending', () => {
    expect(() => stepsToApply(plan('skip', 'apply', 'apply'), C)).toThrow(
      `apply ${B} first: migrations run in order`
    );
  });

  it('refuses a target that is not a migration of the folder', () => {
    expect(() =>
      stepsToApply(
        plan('skip', 'skip', 'skip'),
        '009_V9.9.9_FC999-F1_20991231_ghost.sql'
      )
    ).toThrow('is not a canonical migration in migrations/');
  });
});

describe('the dev seed', () => {
  it('only touches dev rows (fictitious SKUs)', () => {
    const seed = readFileSync('migrations/seed_dev.sql', 'utf8');
    const skus = [...seed.matchAll(/'(DEV-\d{4}|[A-Z]+-\d+)'/g)].map(
      (m) => m[1]
    );
    expect(skus.length).toBeGreaterThan(0);
    for (const sku of skus) expect(sku).toMatch(/^DEV-\d{4}$/);
  });
});

describe('verification counters (FC 015 §4)', () => {
  it('pairs each migration with NNN_verify.sql, like NNN_down.sql', () => {
    expect(
      verifyFileFor('003_V0.8.0_FC012-F0_20261021_orders_and_payments.sql')
    ).toBe('003_verify.sql');
  });

  it('prints one line of name=value pairs, in the order of the query', () => {
    expect(
      formatCounters('001_V0.4.0_FC008-F1_20261018_create_catalog_schema.sql', {
        disciplines: 5,
        levels: 4,
        products: '3',
      })
    ).toBe('[VERIFY] 001 disciplines=5 levels=4 products=3');
  });
});

describe('023, the inventory ledger (FC 084 T2.9)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('023_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('can run twice: it only creates what is missing and skips a product with movements', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS inventory_movements');
    expect(sql.match(/ADD INDEX(?! IF NOT EXISTS)/g)).toBeNull();
    expect(sql.match(/INSERT INTO permissions|INSERT INTO role_/g)).toBeNull();
    expect(sql).toContain(
      'NOT EXISTS (SELECT 1 FROM inventory_movements m WHERE m.product_id = p.id)'
    );
    expect(sql).toContain('DROP INDEX IF EXISTS fk_orders_user');
  });

  it('dates the opening balance in UTC, whatever the time zone of who applies it', () => {
    expect(sql).toMatch(/\(migracion 023\)', UTC_TIMESTAMP\(\)/);
  });

  it('gives the foreign key of the buyer its index back before rolling back', () => {
    const down = readFileSync('migrations/023_down.sql', 'utf8');
    expect(down.indexOf('ADD INDEX IF NOT EXISTS fk_orders_user')).toBeLessThan(
      down.indexOf('DROP INDEX IF EXISTS ix_orders_user_created_id')
    );
  });
});

describe('025, scheduled offers and coupons (FC 085 F0, T2.7)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('025_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('can run twice: it only creates what is missing', () => {
    for (const table of [
      'product_promotions',
      'coupons',
      'coupon_redemptions',
    ]) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    expect(sql.match(/ADD (COLUMN|INDEX)(?! IF NOT EXISTS)/g)).toBeNull();
    expect(sql).toContain(
      'ADD CONSTRAINT fk_orders_coupon FOREIGN KEY IF NOT EXISTS'
    );
    expect(sql.match(/INSERT INTO permissions|INSERT INTO role_/g)).toBeNull();
  });

  it('keeps the money rules the API relies on in the database itself', () => {
    expect(sql).toContain('CHECK (promo_price_mxn_cents > 0)');
    expect(sql).toContain(
      "discount_type = 'PERCENT' AND discount_value BETWEEN 1 AND 90"
    );
    expect(sql).toContain('CHECK (max_uses IS NULL OR used_count <= max_uses)');
    expect(sql).toContain(
      "CHECK (status IN ('RESERVED', 'COMMITTED', 'RELEASED'))"
    );
    expect(sql.match(/CHECK \(ends_at > starts_at\)/g)).toHaveLength(2);
  });

  it('lets a sandbox purge take an order with its use of a coupon, and nothing else go silently', () => {
    expect(sql).toMatch(
      /FOREIGN KEY \(order_id\)\s+REFERENCES orders \(id\) ON DELETE CASCADE/
    );
    expect(sql.match(/ON DELETE CASCADE/g)).toHaveLength(1);
  });

  it('unlinks the orders from their coupon before dropping the tables on the way down', () => {
    const down = readFileSync('migrations/025_down.sql', 'utf8');
    expect(
      down.indexOf('DROP FOREIGN KEY IF EXISTS fk_orders_coupon')
    ).toBeLessThan(down.indexOf('DROP TABLE IF EXISTS coupons'));
    expect(
      down.indexOf('DROP TABLE IF EXISTS coupon_redemptions')
    ).toBeLessThan(down.indexOf('DROP TABLE IF EXISTS coupons'));
  });
});

describe('026, the reason of a late payment (FC 086 F0)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('026_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('only widens the check of the reasons, and can run twice', () => {
    expect(sql).toContain('DROP CONSTRAINT IF EXISTS ck_order_returns_reason');
    expect(sql).toContain(
      "CHECK (reason IN ('DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND', 'LATE_PAYMENT'))"
    );
    expect(sql).not.toMatch(/CREATE TABLE|ADD COLUMN|INSERT|UPDATE|DELETE/);
  });

  it('gives back the three reasons of before on the way down', () => {
    const down = readFileSync('migrations/026_down.sql', 'utf8');
    expect(down).toContain(
      "CHECK (reason IN ('DEFECT', 'NOT_AS_DESCRIBED', 'CHANGED_MIND'))"
    );
  });
});

describe('027, the CRM tags and notes (FC 087 F0, T2.6)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('027_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('creates the three tables and the index of users, and can run twice', () => {
    for (const table of ['crm_tags', 'customer_tag_links', 'customer_notes']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    expect(sql).toContain(
      'ALTER TABLE users ADD INDEX IF NOT EXISTS ix_users_created_id (created_at, id)'
    );
    expect(sql).not.toMatch(/ENUM\(|SET\(/);
    expect(sql).not.toMatch(/^(UPDATE|DELETE) /m);
  });

  it('lets a cancelled account take its links and notes, and keeps the trail of the staff', () => {
    expect(sql).toMatch(
      /fk_customer_tag_links_user FOREIGN KEY \(user_id\)\s+REFERENCES users \(id\) ON DELETE CASCADE/
    );
    expect(sql).toMatch(
      /fk_customer_notes_user FOREIGN KEY \(user_id\)\s+REFERENCES users \(id\) ON DELETE CASCADE/
    );
    for (const staff of [
      /fk_crm_tags_creator FOREIGN KEY \(created_by\)\s+REFERENCES users \(id\) ON DELETE RESTRICT/,
      /fk_customer_tag_links_assigner FOREIGN KEY \(assigned_by\)\s+REFERENCES users \(id\) ON DELETE RESTRICT/,
      /fk_customer_notes_author FOREIGN KEY \(author_user_id\)\s+REFERENCES users \(id\) ON DELETE RESTRICT/,
    ]) {
      expect(sql).toMatch(staff);
    }
    expect(sql).toContain('CHECK (CHAR_LENGTH(TRIM(body)) >= 3)');
  });

  it('drops the links before the tags on the way down, and the index of users', () => {
    const down = readFileSync('migrations/027_down.sql', 'utf8');
    expect(
      down.indexOf('DROP TABLE IF EXISTS customer_tag_links')
    ).toBeLessThan(down.indexOf('DROP TABLE IF EXISTS crm_tags'));
    expect(down).toContain('DROP INDEX IF EXISTS ix_users_created_id');
    expect(down).toContain(
      "DELETE FROM permissions WHERE id IN ('crm:read', 'crm:write')"
    );
  });
});

describe('028, the email campaigns and their deliveries (FC 088 F0, T2.6)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('028_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('creates the two tables without ENUM, SET or data changes, and can run twice', () => {
    for (const table of ['email_campaigns', 'email_campaign_deliveries']) {
      expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table} (`);
    }
    expect(sql).not.toMatch(/ENUM\(|SET\(/);
    expect(sql).not.toMatch(/^(UPDATE|DELETE) /m);
    expect(sql).toContain(
      'UNIQUE KEY uq_campaign_delivery_user (campaign_id, user_id)'
    );
  });

  it('keys the outbox with its own type, and keeps the counters of a cancelled account (810_AN)', () => {
    expect(sql).toContain('outbox_event_id BIGINT UNSIGNED NULL');
    expect(sql).toMatch(
      /fk_campaign_deliveries_outbox FOREIGN KEY \(outbox_event_id\)\s+REFERENCES outbox_events \(id\) ON DELETE SET NULL/
    );
    expect(sql).toMatch(
      /fk_campaign_deliveries_user FOREIGN KEY \(user_id\)\s+REFERENCES users \(id\) ON DELETE SET NULL/
    );
    for (const staff of [
      /fk_email_campaigns_creator FOREIGN KEY \(created_by\)\s+REFERENCES users \(id\) ON DELETE RESTRICT/,
      /fk_email_campaigns_launcher FOREIGN KEY \(launched_by\)\s+REFERENCES users \(id\) ON DELETE RESTRICT/,
      /fk_email_campaigns_tag FOREIGN KEY \(target_tag_id\)\s+REFERENCES crm_tags \(id\) ON DELETE RESTRICT/,
    ]) {
      expect(sql).toMatch(staff);
    }
  });

  it('names a cancelled delivery apart from an opt-out, and the four states of a campaign (809_AN)', () => {
    expect(sql).toContain(
      "status IN ('QUEUED', 'SENT', 'FAILED', 'SKIPPED_OPT_OUT', 'CANCELLED')"
    );
    expect(sql).toContain(
      "status IN ('DRAFT', 'QUEUED', 'COMPLETED', 'CANCELLED')"
    );
    expect(sql).toContain(
      "CHECK (cta_url IS NULL OR cta_url LIKE 'https://%')"
    );
    expect(sql).toContain('CHECK (CHAR_LENGTH(TRIM(name)) >= 3)');
  });

  it('drops the deliveries before the campaigns on the way down, and the permissions', () => {
    const down = readFileSync('migrations/028_down.sql', 'utf8');
    expect(
      down.indexOf('DROP TABLE IF EXISTS email_campaign_deliveries')
    ).toBeLessThan(down.indexOf('DROP TABLE IF EXISTS email_campaigns'));
    expect(down).toContain(
      "DELETE FROM permissions WHERE id IN ('campaigns:read', 'campaigns:write')"
    );
  });
});

describe('030, the verified-purchase reviews (FC 094 F0, T2.3)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('030_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('creates one table without ENUM, SET or data changes, and can run twice', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS product_reviews (');
    expect(sql).not.toMatch(/ENUM\(|SET\(/);
    expect(sql).not.toMatch(/^(UPDATE|DELETE) /m);
    expect(sql).toContain('INSERT IGNORE INTO permissions');
  });

  it('types the keys like the tables they point to, and one review per order line', () => {
    expect(sql).toContain('product_id INT UNSIGNED NOT NULL');
    expect(sql).toContain('order_item_id INT UNSIGNED NOT NULL');
    expect(sql).toContain('UNIQUE KEY uq_product_reviews_line (order_item_id)');
  });

  it('lets a cancelled account go (user_id SET NULL) and never lets a purchased line go (RESTRICT)', () => {
    expect(sql).toMatch(
      /fk_product_reviews_user FOREIGN KEY \(user_id\)\s+REFERENCES users \(id\) ON DELETE SET NULL/
    );
    expect(sql).toMatch(
      /fk_product_reviews_line FOREIGN KEY \(order_item_id\)\s+REFERENCES order_items \(id\) ON DELETE RESTRICT/
    );
  });

  it('closes the rating, the four states and the five rejection codes in the table itself', () => {
    expect(sql).toContain('CHECK (rating BETWEEN 1 AND 5)');
    expect(sql).toContain("'PENDING', 'PUBLISHED', 'REJECTED', 'HIDDEN'");
    expect(sql).toContain(
      "'SPAM', 'OFFENSIVE', 'PERSONAL_DATA', 'OFF_TOPIC', 'OTHER'"
    );
  });

  it('drops the table and the permission on the way down', () => {
    const down = readFileSync('migrations/030_down.sql', 'utf8');
    expect(down).toContain('DROP TABLE IF EXISTS product_reviews');
    expect(down).toContain(
      "DELETE FROM permissions WHERE id = 'reviews:moderate'"
    );
  });
});

describe('031, the retention and blocking of orders (FC 095 F0, T2.4)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('031_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('adds the three columns and the retention index to orders, and changes no row', () => {
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS blocked_at DATETIME NULL');
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS legal_hold TINYINT(1) NOT NULL DEFAULT 0'
    );
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS legal_hold_reason VARCHAR(240)'
    );
    expect(sql).toContain(
      'ADD INDEX IF NOT EXISTS idx_orders_retention (blocked_at, legal_hold, created_at)'
    );
    expect(sql).not.toMatch(/^(UPDATE|DELETE) /m);
    expect(sql).not.toMatch(/ENUM\(|SET\(/);
  });

  it('lets the cash shifts and the reviews survive the erasure of their order (SET NULL)', () => {
    expect(sql).toMatch(
      /fk_pos_cash_movements_return FOREIGN KEY \(return_id\)\s+REFERENCES order_returns \(id\) ON DELETE SET NULL/
    );
    expect(sql).toContain('MODIFY order_item_id INT UNSIGNED NULL');
    expect(sql).toMatch(
      /fk_product_reviews_line FOREIGN KEY \(order_item_id\)\s+REFERENCES order_items \(id\) ON DELETE SET NULL/
    );
  });

  it('drops each key before it adds it again, so it can run twice', () => {
    expect(sql).toContain(
      'DROP FOREIGN KEY IF EXISTS fk_pos_cash_movements_return'
    );
    expect(sql).toContain('DROP FOREIGN KEY IF EXISTS fk_product_reviews_line');
    expect(sql).toContain('INSERT IGNORE INTO permissions');
  });

  it('puts the old keys back on the way down, and the columns away', () => {
    const down = readFileSync('migrations/031_down.sql', 'utf8');
    expect(down).toContain('MODIFY order_item_id INT UNSIGNED NOT NULL');
    // A review is never deleted to fit the old column: the check refuses the way down instead.
    expect(down).not.toMatch(/DELETE FROM product_reviews/);
    expect(down).toContain('CREATE TEMPORARY TABLE down_guard');
    // The guard runs before anything is changed, so a refusal leaves the database as it was.
    expect(down.indexOf('CREATE TEMPORARY TABLE down_guard')).toBeLessThan(
      down.indexOf('DELETE FROM role_permissions')
    );
    expect(down).toMatch(/ON DELETE RESTRICT ON UPDATE RESTRICT/);
    expect(down).toContain('DROP COLUMN IF EXISTS blocked_at');
    expect(down).toContain(
      "DELETE FROM permissions WHERE id = 'orders:retention'"
    );
  });
});

describe('033, the store’s own words for its mail (FC 102 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('033_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('keys each row by kind and language, in ASCII, with no ENUM (ADR 0007)', () => {
    expect(file).toBe('033_V0.121.0_FC102-F0_20261213_mail_templates.sql');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS mail_templates');
    expect(sql).toContain(
      'event_type VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL'
    );
    expect(sql).toContain('PRIMARY KEY (event_type, locale)');
    expect(sql).not.toMatch(/ENUM\(|SET\(/);
  });

  it('closes the language and the JSON of the paragraphs in the table itself', () => {
    expect(sql).toContain(
      "CONSTRAINT ck_mail_templates_locale CHECK (locale IN ('es-MX', 'en'))"
    );
    expect(sql).toContain(
      'CONSTRAINT ck_mail_templates_json CHECK (JSON_VALID(paragraphs_json))'
    );
    expect(sql).toMatch(
      /fk_mail_templates_user FOREIGN KEY \(updated_by\)\s+REFERENCES users \(id\) ON DELETE SET NULL/
    );
  });

  it('seeds no words: an empty table sends every mail as the code writes it', () => {
    expect(sql).not.toMatch(/INSERT (IGNORE )?INTO mail_templates/);
    expect(sql).toContain('INSERT IGNORE INTO permissions');
  });

  it('drops the table and the permission on the way down', () => {
    const down = readFileSync('migrations/033_down.sql', 'utf8');
    expect(down).toContain('DROP TABLE IF EXISTS mail_templates');
    expect(down).toContain(
      "DELETE FROM role_permissions WHERE permission_id = 'mail:templates'"
    );
    expect(down).toContain(
      "DELETE FROM permissions WHERE id = 'mail:templates'"
    );
  });
});

describe('034, the scope of a coupon (FC 113 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('034_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('adds both scopes as optional, so a coupon that exists still covers the whole order (T0.1)', () => {
    expect(file).toBe('034_V0.149.0_FC113-F0_20261218_coupon_scope.sql');
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS scope_product_id INT UNSIGNED NULL'
    );
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS scope_category_id SMALLINT UNSIGNED NULL'
    );
    expect(sql).not.toMatch(/\b(INSERT|UPDATE|DELETE FROM)\b(?! RESTRICT)/);
    expect(sql).not.toMatch(/ENUM\(|SET\(/);
  });

  it('closes the exclusivity in the table and keeps what a coupon names from being deleted', () => {
    expect(sql).toMatch(
      /ck_coupons_scope_exclusive CHECK \(\s+scope_product_id IS NULL OR scope_category_id IS NULL\)/
    );
    expect(sql).toMatch(
      /fk_coupons_scope_product FOREIGN KEY IF NOT EXISTS \(scope_product_id\)\s+REFERENCES products \(id\) ON DELETE RESTRICT ON UPDATE RESTRICT/
    );
    expect(sql).toMatch(
      /fk_coupons_scope_category FOREIGN KEY IF NOT EXISTS \(scope_category_id\)\s+REFERENCES categories \(id\) ON DELETE RESTRICT ON UPDATE RESTRICT/
    );
  });

  it('drops the constraints before their keys and columns on the way down', () => {
    const down = readFileSync('migrations/034_down.sql', 'utf8');
    const order = [
      'DROP CONSTRAINT IF EXISTS ck_coupons_scope_exclusive',
      'DROP FOREIGN KEY IF EXISTS fk_coupons_scope_product',
      'DROP FOREIGN KEY IF EXISTS fk_coupons_scope_category',
      'DROP KEY IF EXISTS ix_coupons_scope_product',
      'DROP KEY IF EXISTS ix_coupons_scope_category',
      'DROP COLUMN IF EXISTS scope_product_id',
      'DROP COLUMN IF EXISTS scope_category_id',
    ].map((part) => down.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe('035, the discount each line sold took (FC 113 F0b, T2.4)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('035_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('adds one optional column and touches no row, so an older order stays without a copy', () => {
    expect(file).toBe('035_V0.150.0_FC113-F0_20261219_order_item_discount.sql');
    expect(sql.trim()).toMatch(
      /^ALTER TABLE order_items\s+ADD COLUMN IF NOT EXISTS discount_mxn_cents INT UNSIGNED NULL;$/
    );
  });

  it('takes away only that column on the way down', () => {
    const down = readFileSync('migrations/035_down.sql', 'utf8').replace(
      /^--.*$/gm,
      ''
    );
    expect(down.trim()).toMatch(
      /^ALTER TABLE order_items\s+DROP COLUMN IF EXISTS discount_mxn_cents;$/
    );
  });
});

describe('036, the disciplines of a product (FC 114 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('036_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('links each product once to each discipline and lets neither be deleted while linked', () => {
    expect(file).toBe('036_V0.152.0_FC114-F0_20261219_product_categories.sql');
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS product_categories');
    expect(sql).toContain('PRIMARY KEY (product_id, category_id)');
    expect(sql).toContain(
      'KEY ix_product_categories_category (category_id, product_id)'
    );
    expect(sql.match(/ON DELETE RESTRICT ON UPDATE RESTRICT/g)).toHaveLength(2);
    expect(sql).not.toMatch(/ENUM|\bSET\b|CASCADE/i);
  });

  it('links every product to its main discipline and leaves products as it was', () => {
    expect(sql).toMatch(
      /INSERT IGNORE INTO product_categories \(product_id, category_id, sort_order\)\s+SELECT id, category_id, 0 FROM products;/
    );
    expect(sql).not.toMatch(/ALTER TABLE|UPDATE products|DELETE FROM/);
  });

  it('takes away only that table on the way down', () => {
    const down = readFileSync('migrations/036_down.sql', 'utf8').replace(
      /^--.*$/gm,
      ''
    );
    expect(down.trim()).toBe('DROP TABLE IF EXISTS product_categories;');
  });
});

describe('037, the versions of each product photo (FC 117 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('037_V')
  );
  const sql = readFileSync(`migrations/${file}`, 'utf8').replace(
    /^--.*$/gm,
    ''
  );

  it('adds two nullable versions to product_media that cannot be deleted while in use', () => {
    expect(file).toBe(
      '037_V0.157.0_FC117-F0_20261220_product_media_variants.sql'
    );
    expect(sql).toContain('ALTER TABLE product_media');
    for (const column of ['thumb_sha256', 'zoom_sha256']) {
      expect(sql).toContain(`ADD COLUMN IF NOT EXISTS ${column} CHAR(64) NULL`);
      expect(sql).toMatch(
        new RegExp(
          `FOREIGN KEY IF NOT EXISTS \\(${column}\\)\\s+REFERENCES media_blobs \\(sha256\\) ON DELETE RESTRICT ON UPDATE RESTRICT`
        )
      );
    }
    expect(sql).toContain('ADD KEY IF NOT EXISTS ix_product_media_thumb');
    expect(sql).toContain('ADD KEY IF NOT EXISTS ix_product_media_zoom');
    expect(sql).not.toMatch(
      /ENUM|\bSET\b|CASCADE|NOT NULL|UPDATE product_media|DELETE FROM/i
    );
  });

  it('takes away only those columns, their keys and indexes on the way down', () => {
    const down = readFileSync('migrations/037_down.sql', 'utf8').replace(
      /^--.*$/gm,
      ''
    );
    expect(down.trim()).toMatch(
      /^ALTER TABLE product_media\s+DROP FOREIGN KEY/
    );
    expect(down.match(/DROP (FOREIGN KEY|KEY|COLUMN) IF EXISTS/g)).toHaveLength(
      6
    );
    expect(down).not.toMatch(/DROP TABLE|media_sha256/);
  });
});

describe('038, cash back for a cancelled card (FC 126 F0, T2.6)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('038_V')
  );
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');

  it('adds the proof of the exception, all of it or none, with a folio never repeated', () => {
    expect(file).toBe(
      '038_V0.168.0_FC126-F0_20261223_return_cancelled_card_exception.sql'
    );
    const sql = withoutComments(String(file));
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS cancelled_card_exception TINYINT(1) NOT NULL DEFAULT 0'
    );
    expect(sql).toContain(
      'ADD UNIQUE KEY IF NOT EXISTS uq_order_returns_signed_folio (signed_receipt_folio)'
    );
    expect(sql).toContain("refund_method = 'CASH'");
    expect(sql).not.toMatch(/ENUM|CASCADE|UPDATE order_returns|DELETE FROM/i);
  });

  it('takes away only what it added on the way down', () => {
    const down = withoutComments('038_down.sql');
    expect(down.match(/DROP COLUMN IF EXISTS/g)).toHaveLength(4);
    expect(down).not.toMatch(/DROP TABLE|refund_method/);
  });
});

describe('039, foundations for any number of stores (FC 127 F0, T2.7)', () => {
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');
  const file = String(
    readdirSync('migrations').find((name) => name.startsWith('039_V'))
  );
  const TABLES = [
    'pos_shifts',
    'orders',
    'order_returns',
    'inventory_movements',
  ];

  it('only widens: location_id is NULL and the single open shift stays, so the API before F1 keeps selling (O1)', () => {
    expect(file).toBe(
      '039_V0.170.0_FC127-F0_20261223_store_locations_and_local_inventory.sql'
    );
    const sql = withoutComments(file);
    expect(
      sql.match(/ADD COLUMN IF NOT EXISTS location_id INT UNSIGNED NULL/g)
    ).toHaveLength(TABLES.length);
    expect(sql).not.toMatch(/uq_pos_shifts|DROP |DELETE FROM|UPDATE products/);
  });

  it('names no store by its number: the web warehouse is the marked one (T2.1)', () => {
    expect(withoutComments(file)).not.toMatch(/location_id\s*=\s*\d/);
    expect(withoutComments(file)).toContain(
      'UNIQUE KEY uq_store_locations_single_web (web_fulfillment_marker)'
    );
  });

  it('refuses to go down with stock outside the web warehouse, before anything changes, and copies it back (O2)', () => {
    const down = withoutComments('039_down.sql');
    const guard = down.indexOf("SIGNAL SQLSTATE '45000'");
    const copy = down.indexOf('UPDATE products');
    expect(guard).toBeGreaterThan(0);
    expect(copy).toBeGreaterThan(guard);
    expect(down.indexOf('ALTER TABLE')).toBeGreaterThan(copy);
    for (const table of TABLES) expect(down).toContain(`ALTER TABLE ${table}`);
  });
});

describe('040, a store in every row and one open shift for each store (FC 127 F1, T1.2, T2.7)', () => {
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');
  const file = String(
    readdirSync('migrations').find((name) => name.startsWith('040_V'))
  );
  const TABLES = [
    'pos_shifts',
    'orders',
    'order_returns',
    'inventory_movements',
  ];

  it('squares what the API before F1 still wrote before it closes the columns', () => {
    const sql = withoutComments(file);
    const committed = sql.lastIndexOf('COMMIT');
    expect(sql.indexOf('START TRANSACTION')).toBeGreaterThanOrEqual(0);
    for (const table of TABLES) {
      expect(sql.indexOf(`ALTER TABLE ${table}`)).toBeGreaterThan(committed);
    }
    expect(sql.match(/location_id INT UNSIGNED NOT NULL/g)).toHaveLength(
      TABLES.length
    );
  });

  it('names no store by its number', () => {
    expect(withoutComments(file)).not.toMatch(/location_id\s*=\s*\d/);
  });

  it('refuses to go down with two open shifts, before anything changes', () => {
    const down = withoutComments('040_down.sql');
    const guard = down.indexOf("SIGNAL SQLSTATE '45000'");
    expect(guard).toBeGreaterThan(0);
    expect(down.indexOf('ALTER TABLE')).toBeGreaterThan(guard);
  });
});

describe('041, the state of the automatic publication (FC 130 F0, T2.1)', () => {
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');
  const sql = withoutComments(
    String(readdirSync('migrations').find((name) => name.startsWith('041_V')))
  );

  it('only adds: no other table changes, and running it twice is harmless', () => {
    expect(sql).not.toMatch(/\b(?:ALTER|DROP|DELETE|UPDATE TABLE)\b/);
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS');
    expect(sql).toContain('INSERT IGNORE INTO');
  });

  it('keeps every moment to the millisecond, so an edit during the read is told apart', () => {
    expect(sql).not.toMatch(/DATETIME(?!\(3\))/);
    expect(sql).not.toMatch(/\bTIMESTAMP\b/);
  });

  it('goes down by its own table alone', () => {
    expect(withoutComments('041_down.sql').trim()).toBe(
      'DROP TABLE IF EXISTS catalog_auto_publish_state;'
    );
  });
});

describe('042, the transfers between any two stores (FC 131 F0)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('042_V')
  );
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');
  const sql = withoutComments(String(file));
  const down = withoutComments('042_down.sql');

  it('closes every stage of a transfer in the table itself: 8 checks, and 2 for its products', () => {
    expect(file).toBe(
      '042_V0.176.0_FC131-F0_20261224_stock_transfers_and_cross_store_returns.sql'
    );
    expect(sql.match(/CONSTRAINT ck_stock_transfers_/g)).toHaveLength(8);
    expect(sql.match(/CONSTRAINT ck_stock_transfer_items_/g)).toHaveLength(2);
    expect(sql).not.toMatch(/ENUM/i);
  });

  it('names no store by its number and changes no row that exists', () => {
    expect(sql).not.toMatch(/location_id\s*=\s*\d/);
    expect(sql).not.toMatch(/\b(?:INSERT|UPDATE [a-z]|DELETE FROM)\b/);
  });

  it('gives the ledger its two kinds with their sign, and keeps every one it had', () => {
    for (const kind of [
      'INITIAL_STOCK',
      'STOCK_IN',
      'SHRINKAGE',
      'MANUAL_ADJUSTMENT',
      'ONLINE_SALE',
      'POS_SALE',
      'ORDER_REFUND_RESTOCK',
      'RETURN_RESTOCK',
    ]) {
      // Once in the list of kinds and once in the rule of its sign, on both ways.
      for (const text of [sql, down]) {
        expect(text.split(`'${kind}'`)).toHaveLength(3);
      }
    }
    expect(sql).toContain("'POS_SALE', 'TRANSFER_OUT') AND quantity_delta < 0");
    expect(sql).toMatch(/'TRANSFER_IN'\)\s+AND quantity_delta > 0/);
  });

  it('refuses to go down with any transfer, before anything changes (P3)', () => {
    expect(down.indexOf('SIGNAL')).toBeGreaterThan(-1);
    expect(down.indexOf('SIGNAL')).toBeLessThan(down.indexOf('ALTER TABLE'));
    expect(down).toMatch(
      /DROP TABLE IF EXISTS stock_transfer_items;\s+DROP TABLE IF EXISTS stock_transfers;\s*$/
    );
  });
});

describe('043, the featured discipline of a product (FC 144 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('043_V')
  );
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');

  it('only adds to product_categories, with one featured discipline at most per product', () => {
    expect(file).toBe(
      '043_V0.188.0_FC144-F0_20261230_featured_disciplines.sql'
    );
    const sql = withoutComments(String(file));
    expect(sql.trim()).toMatch(/^ALTER TABLE product_categories\s+ADD COLUMN/);
    expect(sql).toContain(
      'ADD UNIQUE KEY IF NOT EXISTS uq_product_categories_one_featured (product_id, featured_marker)'
    );
    expect(sql.match(/IF NOT EXISTS/g)).toHaveLength(7);
    expect(sql).not.toMatch(
      /ENUM|\bSET\b|CASCADE|DROP|MODIFY|UPDATE product_categories|DELETE FROM/i
    );
  });

  it('takes away only what it added on the way down', () => {
    const down = withoutComments('043_down.sql');
    expect(down.match(/DROP (CONSTRAINT|KEY|COLUMN) IF EXISTS/g)).toHaveLength(
      7
    );
    expect(down).not.toMatch(/DROP TABLE|sort_order|category_id/);
  });
});

describe('044, product types and the role of each property (FC 147 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('044_V')
  );
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');

  it('only adds, seeds nothing and keeps every list open', () => {
    expect(file).toBe(
      '044_V0.192.0_FC147-F0_20261231_product_types_and_attribute_roles.sql'
    );
    const sql = withoutComments(String(file));
    expect(sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/g)).toEqual([
      'CREATE TABLE IF NOT EXISTS product_types',
      'CREATE TABLE IF NOT EXISTS product_type_facet_groups',
    ]);
    expect(sql.match(/ALTER TABLE (\w+)/g)).toEqual([
      'ALTER TABLE product_facet_groups',
      'ALTER TABLE product_facet_values',
      'ALTER TABLE product_facet_links',
      'ALTER TABLE products',
    ]);
    expect(sql.match(/\bADD\b/g)).toHaveLength(12);
    expect(sql.match(/\bADD\b[^,;]*?IF NOT EXISTS/g)).toHaveLength(12);
    expect(sql).not.toMatch(
      /\bENUM\b|\bSET\b(?! ascii)|\bDROP\b|\bMODIFY\b|\bINSERT\b|\bUPDATE \w+ SET\b|DELETE FROM|price_mxn_cents|inventory_movements|location_stock|order_items/i
    );
  });

  it('never erases a type that a product has', () => {
    expect(withoutComments(String(file))).toMatch(
      /fk_products_product_type FOREIGN KEY IF NOT EXISTS \(product_type_id\)\s+REFERENCES product_types \(id\) ON DELETE RESTRICT ON UPDATE RESTRICT/
    );
  });

  it('takes away only what it added on the way down', () => {
    const down = withoutComments('044_down.sql');
    expect(down.match(/DROP TABLE IF EXISTS (\w+)/g)).toEqual([
      'DROP TABLE IF EXISTS product_type_facet_groups',
      'DROP TABLE IF EXISTS product_types',
    ]);
    expect(down.match(/DROP COLUMN IF EXISTS (\w+)/g)).toEqual([
      'DROP COLUMN IF EXISTS product_type_id',
      'DROP COLUMN IF EXISTS evidence_url',
      'DROP COLUMN IF EXISTS is_active',
      'DROP COLUMN IF EXISTS requires_document',
      'DROP COLUMN IF EXISTS role',
    ]);
  });
});

describe('045, product families and the new fields of a SKU (FC 148 F0, T2.1)', () => {
  const file = readdirSync('migrations').find((name) =>
    name.startsWith('045_V')
  );
  const withoutComments = (name: string) =>
    readFileSync(`migrations/${name}`, 'utf8').replace(/^--.*$/gm, '');

  it('only adds, seeds nothing and alters no table but products', () => {
    expect(file).toBe(
      '045_V0.194.0_FC148-F0_20261231_product_families_and_sku_inventory_fields.sql'
    );
    const sql = withoutComments(String(file));
    expect(sql.match(/CREATE TABLE IF NOT EXISTS (\w+)/g)).toEqual([
      'CREATE TABLE IF NOT EXISTS product_families',
      'CREATE TABLE IF NOT EXISTS product_family_axes',
      'CREATE TABLE IF NOT EXISTS product_family_categories',
      'CREATE TABLE IF NOT EXISTS product_family_media',
      'CREATE TABLE IF NOT EXISTS catalog_slug_redirects',
    ]);
    expect(sql.match(/ALTER TABLE (\w+)/g)).toEqual(['ALTER TABLE products']);
    expect(sql.match(/\bADD\b/g)).toHaveLength(9);
    expect(sql.match(/\bADD\b[^,;]*?IF NOT EXISTS/g)).toHaveLength(9);
    expect(sql).not.toMatch(
      /\bENUM\b|\bSET\b(?! ascii)|\bDROP\b|\bMODIFY\b|\bINSERT\b|\bUPDATE \w+ SET\b|DELETE FROM|price_mxn_cents|inventory_movements|location_stock|order_items/i
    );
  });

  it('never erases a family that a product or an address still has', () => {
    const sql = withoutComments(String(file));
    expect(sql).toMatch(
      /fk_products_family FOREIGN KEY IF NOT EXISTS \(family_id\)\s+REFERENCES product_families \(id\) ON DELETE RESTRICT/
    );
    expect(sql).toMatch(
      /fk_catalog_slug_redirects_family FOREIGN KEY \(target_family_id\)\s+REFERENCES product_families \(id\) ON DELETE RESTRICT/
    );
  });

  it('takes away only what it added on the way down', () => {
    const down = withoutComments('045_down.sql');
    expect(down.match(/DROP TABLE IF EXISTS (\w+)/g)).toEqual([
      'DROP TABLE IF EXISTS catalog_slug_redirects',
      'DROP TABLE IF EXISTS product_family_media',
      'DROP TABLE IF EXISTS product_family_categories',
      'DROP TABLE IF EXISTS product_family_axes',
      'DROP TABLE IF EXISTS product_families',
    ]);
    expect(down.match(/DROP COLUMN IF EXISTS (\w+)/g)).toEqual([
      'DROP COLUMN IF EXISTS min_stock',
      'DROP COLUMN IF EXISTS barcode',
      'DROP COLUMN IF EXISTS variant_key',
      'DROP COLUMN IF EXISTS family_id',
    ]);
  });
});
