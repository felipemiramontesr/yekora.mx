/**
 * FC 099 F1 · T2.3: the three truth tables of the maintenance window, the constant-time check of
 * the deploy's token, the closed list of exemptions and the window judged against the clock.
 */
import { describe, expect, it } from 'vitest';
import type { TxQuery } from './db';
import {
  deployTokenMatches,
  maintenanceStateOf,
  publicStatusOf,
  readMaintenance,
} from './maintenance';
import {
  decideDeployMaintenance,
  decideMaintenanceRequest,
  decideMaintenanceToggle,
  isEffectivelyActive,
  type MaintenanceRecord,
} from './maintenanceGates';

const NOW = new Date('2026-12-10T20:00:00Z');
const TOKEN = 't'.repeat(40);

const record = (patch: Partial<MaintenanceRecord> = {}): MaintenanceRecord => ({
  active: true,
  reason: 'Cambio de precios',
  publicMessageEs: 'Volvemos pronto.',
  publicMessageEn: 'Back soon.',
  startedAt: new Date('2026-12-10T19:50:00Z'),
  endsAt: new Date('2026-12-10T20:10:00Z'),
  source: 'panel',
  updatedBy: 'Ana Admin',
  updatedAt: new Date('2026-12-10T19:50:00Z'),
  ...patch,
});

describe('T1.1 · MaintenanceToggleGate(R, T, W)', () => {
  it.each([
    [true, true, true, 'MAINT_TOGGLE_ALLOWED'],
    [true, true, false, 'MAINT_WINDOW_INVALID'],
    [true, false, true, 'MAINT_TOTP_FAILED'],
    [true, false, false, 'MAINT_TOTP_FAILED'],
    [false, true, true, 'PERMISSION_DENIED'],
    [false, true, false, 'PERMISSION_DENIED'],
    [false, false, true, 'PERMISSION_DENIED'],
    [false, false, false, 'PERMISSION_DENIED'],
  ] as const)('R=%s T=%s W=%s → %s', (permission, totp, window, row) => {
    expect(decideMaintenanceToggle({ permission, totp, window })).toBe(row);
  });
});

describe('T1.2 · MaintenanceRequestGate(M, W, E)', () => {
  it.each([
    [true, true, true, 'REQUEST_ALLOWED'],
    [true, true, false, 'STORE_MAINTENANCE'],
    [true, false, true, 'REQUEST_ALLOWED'],
    [true, false, false, 'REQUEST_ALLOWED'],
    [false, true, true, 'REQUEST_ALLOWED'],
    [false, true, false, 'REQUEST_ALLOWED'],
    [false, false, true, 'REQUEST_ALLOWED'],
    [false, false, false, 'REQUEST_ALLOWED'],
  ] as const)('M=%s W=%s E=%s → %s', (active, mutating, exempt, row) => {
    expect(decideMaintenanceRequest({ active, mutating, exempt })).toBe(row);
  });
});

describe('T1.3 · DeployMaintenanceGate(K, O)', () => {
  it.each([
    [true, true, 'DEPLOY_MAINT_APPLIED'],
    [true, false, 'MANUAL_MAINTENANCE_PRESERVED'],
    [false, true, 'DEPLOY_TOKEN_INVALID'],
    [false, false, 'DEPLOY_TOKEN_INVALID'],
  ] as const)('K=%s O=%s → %s', (token, notManual, row) => {
    expect(decideDeployMaintenance({ token, notManual })).toBe(row);
  });

  it('matches only the configured token as a Bearer, and nothing without one', () => {
    expect(deployTokenMatches(TOKEN, `Bearer ${TOKEN}`)).toBe(true);
    expect(deployTokenMatches(TOKEN, `Bearer ${TOKEN}x`)).toBe(false);
    expect(deployTokenMatches(TOKEN, TOKEN)).toBe(false);
    expect(deployTokenMatches(TOKEN, undefined)).toBe(false);
    expect(deployTokenMatches(null, `Bearer ${TOKEN}`)).toBe(false);
  });
});

describe('the window against the clock (T0.2)', () => {
  it('counts only while it is on and its end is ahead', () => {
    expect(isEffectivelyActive(record(), NOW)).toBe(true);
    expect(isEffectivelyActive(record({ active: false }), NOW)).toBe(false);
    expect(isEffectivelyActive(record({ endsAt: null }), NOW)).toBe(false);
    expect(isEffectivelyActive(record({ endsAt: NOW }), NOW)).toBe(false);
  });

  it('shows a window that ran out as off, and tells the public nothing of it', () => {
    const lapsed = record({ endsAt: new Date('2026-12-10T19:59:59Z') });
    expect(maintenanceStateOf(lapsed, NOW)).toMatchObject({
      active: false,
      endsAt: '2026-12-10T19:59:59.000Z',
      updatedBy: 'Ana Admin',
    });
    expect(publicStatusOf(lapsed, NOW)).toEqual({
      maintenance: { active: false, endsAt: null, message: { es: '', en: '' } },
    });
    expect(
      maintenanceStateOf(
        record({ startedAt: null, endsAt: null, updatedAt: null }),
        NOW
      )
    ).toMatchObject({ startedAt: null, endsAt: null, updatedAt: null });
  });

  it('reads the row with its name, locks it when asked, and an absent row is the store open', async () => {
    const statements: string[] = [];
    const db = (rows: unknown[]): TxQuery => ({
      async query<Row>(sql: string): Promise<Row[]> {
        statements.push(sql);
        return rows as Row[];
      },
    });
    await expect(
      readMaintenance(
        db([
          {
            active: '1',
            reason: 'r',
            public_message_es: 'es',
            public_message_en: 'en',
            started_at: '2026-12-10T19:50:00Z',
            ends_at: '2026-12-10T20:10:00Z',
            source: 'deploy',
            updated_by_name: null,
            updated_at: null,
          },
        ]),
        true
      )
    ).resolves.toMatchObject({
      active: true,
      source: 'deploy',
      endsAt: new Date('2026-12-10T20:10:00Z'),
      updatedAt: null,
    });
    expect(statements[0]).toMatch(/WHERE m\.id = 1 FOR UPDATE$/);
    await expect(readMaintenance(db([]))).resolves.toMatchObject({
      active: false,
      endsAt: null,
    });
    expect(statements[1]).toMatch(/WHERE m\.id = 1$/);
  });
});
