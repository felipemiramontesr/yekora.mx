// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { readReceipt } from '@/lib/api/posClient';
import { PosReceipt } from './PosReceipt';

vi.mock('@/lib/api/posClient', () => ({ readReceipt: vi.fn() }));

const read = vi.mocked(readReceipt);
const t = getMessages('es-MX').account.pos;
const NUMBER = 'YEK-2026-AAAA0001';
const click = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  read.mockReset();
  read.mockImplementation(async (orderNumber, widthMm) => ({
    ok: true,
    data: { orderNumber, widthMm, lines: ['YEKORA', `papel ${widthMm}`] },
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('receipt of a counter sale (FC 145 T2.3)', () => {
  it('prints it again from the order on either paper, asking for the reprint', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    render(<PosReceipt texts={t} orderNumber={NUMBER} reprint />);
    click(t.showReceipt);
    const paper = await screen.findByText(/papel 80/);
    expect(read).toHaveBeenLastCalledWith(NUMBER, 80, true);
    // Only the receipt goes to the paper (app/globals.css).
    expect(paper.dataset.printDocument).toBeDefined();
    const width = screen.getByLabelText(t.paperWidth);
    fireEvent.change(width, { target: { value: '58' } });
    expect(await screen.findByText(/papel 58/)).toBeTruthy();
    fireEvent.change(width, { target: { value: '80' } });
    expect(await screen.findByText(/papel 80/)).toBeTruthy();
    click(t.reprint);
    expect(print).toHaveBeenCalledTimes(1);
  });

  it('right after the sale has one paper and no reprint', async () => {
    render(<PosReceipt texts={t} orderNumber={NUMBER} />);
    click(t.showReceipt);
    await screen.findByText(/papel 80/);
    expect(read).toHaveBeenLastCalledWith(NUMBER, 80, false);
    expect(screen.queryByLabelText(t.paperWidth)).toBeNull();
    expect(screen.queryByRole('button', { name: t.reprint })).toBeNull();
  });

  it('says why there is no receipt, in general words for what it does not name', async () => {
    read.mockResolvedValueOnce({
      ok: false,
      reason: 'LOCATION_ACCESS_FORBIDDEN',
    });
    render(<PosReceipt texts={t} orderNumber={NUMBER} reprint />);
    click(t.showReceipt);
    expect(
      await screen.findByText(t.errors.LOCATION_ACCESS_FORBIDDEN)
    ).toBeTruthy();
    click(t.dismiss);
    read.mockResolvedValueOnce({ ok: false, reason: 'nope' as never });
    click(t.showReceipt);
    expect(await screen.findByText(t.errors.unknown)).toBeTruthy();
  });
});
