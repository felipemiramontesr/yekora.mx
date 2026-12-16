// @vitest-environment jsdom
/**
 * FC 105 F0 evidence of the thumbnail of a product (T1.2, `ProductThumbResolutionGate(P, E)`):
 * the photo only with a valid path the browser loaded, the pictogram of its discipline otherwise,
 * a fixed square box in both sizes, and the index of the site asked once for every thumbnail.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PHOTO = `/v1/media/${'c'.repeat(64)}`;
const INDEX = {
  'E2E-0001': { path: PHOTO, discipline: 'escalada', slug: 'cuerda' },
  'E2E-0002': { path: null, discipline: 'campismo', slug: 'tienda' },
};

const fetchMock = vi.fn<typeof fetch>(
  async () => new Response(JSON.stringify(INDEX), { status: 200 })
);

/** The component with a fresh shared index, so each test asks the site anew. */
async function thumb() {
  vi.resetModules();
  return (await import('./ProductThumb')).ProductThumb;
}

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

const img = () => document.querySelector('img');

describe('ProductThumb · T1.2 (P, E)', () => {
  it('¬P ∧ ¬E: no photo → the pictogram of its discipline, decorative', async () => {
    const ProductThumb = await thumb();
    const { container } = render(
      <ProductThumb imagePath={null} discipline="escalada" />
    );
    expect(img()).toBeNull();
    const box = container.firstElementChild as HTMLElement;
    expect(box.className).toContain('size-10');
    expect(box.className).toContain('bg-petroleo');
    expect(box.querySelector('.sr-only')).toBeNull();
    expect(box.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('¬P (a path that is not a blob of the API) → never requested; a mountain for an unknown discipline', async () => {
    const ProductThumb = await thumb();
    const { container } = render(
      <ProductThumb imagePath="https://evil.test/a.jpg" discipline="nada" />
    );
    expect(img()).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('P ∧ ¬E: the photo, lazy, decoded off the main thread, in a fixed box', async () => {
    const ProductThumb = await thumb();
    render(<ProductThumb imagePath={PHOTO} size="md" />);
    const photo = img() as HTMLImageElement;
    expect(photo.getAttribute('src')).toBe(`https://apiv1.yekora.mx${PHOTO}`);
    expect(photo.getAttribute('loading')).toBe('lazy');
    expect(photo.getAttribute('decoding')).toBe('async');
    expect(photo.getAttribute('width')).toBe('48');
    expect(photo.getAttribute('height')).toBe('48');
    expect(photo.getAttribute('alt')).toBe('');
    expect(photo.className).toContain('size-12');
  });

  it('P ∧ E: the browser could not load it → the pictogram, named when told', async () => {
    const ProductThumb = await thumb();
    render(
      <ProductThumb
        imagePath={PHOTO}
        discipline="campismo"
        alt="Casa de campaña"
      />
    );
    fireEvent.error(img() as HTMLImageElement);
    expect(img()).toBeNull();
    expect(screen.getByText('Casa de campaña').className).toBe('sr-only');
  });

  it('finds the photo of a SKU in the index of the site, asked once for every thumbnail', async () => {
    const ProductThumb = await thumb();
    render(
      <>
        <ProductThumb sku="E2E-0001" />
        <ProductThumb sku="E2E-0002" />
        <ProductThumb sku="NO-EXISTE" />
      </>
    );
    expect(await screen.findByRole('presentation')).toBeTruthy();
    expect(img()?.getAttribute('src')).toBe(`https://apiv1.yekora.mx${PHOTO}`);
    expect(document.querySelectorAll('svg')).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/catalog/thumbs.json');
  });

  it('finds a product the screen knows only by its slug (FC 105 F3)', async () => {
    const ProductThumb = await thumb();
    render(
      <>
        <ProductThumb slug="cuerda" />
        <ProductThumb slug="tienda" />
        <ProductThumb slug="no-existe" />
      </>
    );
    expect(await screen.findByRole('presentation')).toBeTruthy();
    expect(document.querySelectorAll('img')).toHaveLength(1);
    expect(document.querySelectorAll('svg')).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ignores an index that arrives after the thumbnail left the page', async () => {
    let answer!: (value: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        })
    );
    const ProductThumb = await thumb();
    const { unmount } = render(<ProductThumb sku="E2E-0001" />);
    unmount();
    await act(async () => {
      answer(new Response(JSON.stringify(INDEX), { status: 200 }));
    });
    expect(img()).toBeNull();
  });
});
