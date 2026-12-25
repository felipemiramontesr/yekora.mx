/**
 * FC 131 F1 evidence of the stores client: each address, the key and the body of a write, and each
 * refusal named by its code.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createLocation,
  listLocationDirectory,
  listLocations,
  updateLocation,
} from './locationsClient';

const API = 'https://apiv1.yekora.mx/v1/admin/locations';
const NORTH = {
  id: 7,
  code: 'NORTE',
  name: 'Norte',
  isWebFulfillment: false,
  isActive: false,
};

const answering = (status: number, body: unknown) =>
  vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify(body), { status })
  );

describe('the stores client', () => {
  it('lists the stores of the session and the directory of the active ones', async () => {
    const mine = answering(200, { items: [NORTH] });
    await expect(listLocations(mine)).resolves.toEqual({
      ok: true,
      data: { items: [NORTH] },
    });
    expect(mine.mock.calls[0][0]).toBe(API);
    const named = { items: [{ id: 7, code: 'NORTE', name: 'Norte' }] };
    const directory = answering(200, named);
    await expect(listLocationDirectory(directory)).resolves.toEqual({
      ok: true,
      data: named,
    });
    expect(directory.mock.calls[0][0]).toBe(`${API}/directory`);
    expect(directory.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      credentials: 'include',
    });
  });

  it('creates and changes a store under the key given', async () => {
    const created = answering(201, NORTH);
    await createLocation({ code: 'NORTE', name: 'Norte' }, 'k-1', created);
    expect(created.mock.calls[0]).toEqual([
      API,
      expect.objectContaining({
        method: 'POST',
        body: '{"code":"NORTE","name":"Norte"}',
        headers: expect.objectContaining({ 'Idempotency-Key': 'k-1' }),
      }),
    ]);
    const on = answering(200, { ...NORTH, isActive: true });
    await expect(
      updateLocation(7, { isActive: true }, 'k-2', on)
    ).resolves.toMatchObject({ ok: true, data: { isActive: true } });
    expect(on.mock.calls[0]).toEqual([
      `${API}/7`,
      expect.objectContaining({ method: 'PATCH', body: '{"isActive":true}' }),
    ]);
  });

  it.each([
    'LOCATION_CODE_TAKEN',
    'LOCATION_HAS_ACTIVE_OPERATIONS',
    'WEB_FULFILLMENT_LOCATION_REQUIRED',
  ] as const)('names %s', async (detail) => {
    await expect(
      updateLocation(7, { isActive: false }, 'k', answering(409, { detail }))
    ).resolves.toEqual({ ok: false, reason: detail });
  });
});
