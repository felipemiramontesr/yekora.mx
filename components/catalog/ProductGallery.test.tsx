// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/app/i18n';
import { ProductGallery } from './ProductGallery';

const texts = getMessages('es-MX').catalog.product.gallery;
const digest = (letter: string) => `/v1/media/${letter.repeat(64)}`;
const PHOTOS = [
  {
    path: digest('a'),
    thumbPath: digest('b'),
    zoomPath: digest('c'),
    alt: 'Frente',
  },
  { path: digest('d'), alt: 'Costado' },
  { path: digest('e'), thumbPath: digest('f'), alt: 'Detrás' },
];

beforeAll(() => {
  // jsdom has no <dialog> methods nor pointer capture: they only have to do what the browser does.
  HTMLDialogElement.prototype.showModal = vi.fn(function (
    this: HTMLDialogElement
  ) {
    this.setAttribute('open', '');
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  });
  HTMLElement.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = (images = PHOTOS) =>
  render(
    <ProductGallery
      images={images}
      discipline="escalada"
      name="Arnés"
      texts={texts}
    />
  );
const main = () =>
  document.querySelector('img[loading="eager"]')?.getAttribute('src');
const counter = () => screen.getByRole('status').textContent;
/** The zoom and the move of the viewer's photo, rounded to a hundredth. */
const frameOf = (image: HTMLImageElement) =>
  (
    /scale\(([\d.]+)\) translate\((-?[\d.]+)%, (-?[\d.]+)%\)/.exec(
      image.style.transform
    ) ?? []
  )
    .slice(1)
    .map((value) => Math.round(Number(value) * 100) / 100 || 0);

describe('ProductGallery (FC 117)', () => {
  it('shows the pictogram of the discipline without photos', () => {
    const { container } = show([]);
    expect(
      container.querySelector('[data-discipline="escalada"]')
    ).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows one photo alone, with no strip nor counter', () => {
    show([PHOTOS[1]]);
    expect(main()).toContain(PHOTOS[1].path);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.queryByRole('list')).toBeNull();
    expect(screen.getByRole('button', { name: texts.open })).toBeTruthy();
  });

  it('shows the page photo first and a lazy strip of 300 px thumbnails, never the zoom', () => {
    const { container } = show();
    expect(main()).toContain(PHOTOS[0].path);
    const strip = [...container.querySelectorAll('ul img')];
    expect(strip.map((image) => image.getAttribute('src'))).toEqual([
      expect.stringContaining(digest('b')),
      expect.stringContaining(digest('d')),
      expect.stringContaining(digest('f')),
    ]);
    expect(strip.map((image) => image.getAttribute('srcset'))).toEqual([
      expect.stringMatching(new RegExp(`${digest('b')} 300w$`)),
      expect.stringMatching(new RegExp(`${digest('d')} 800w$`)),
      expect.stringMatching(new RegExp(`${digest('f')} 300w$`)),
    ]);
    expect(
      strip.every(
        (image) =>
          image.getAttribute('loading') === 'lazy' &&
          image.getAttribute('sizes') === '72px'
      )
    ).toBe(true);
    expect(container.innerHTML).not.toContain(digest('c'));
    expect(counter()).toBe('1 / 3');
  });

  it('goes through the photos with the buttons, the strip and the arrow keys, round', () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: texts.previous }));
    expect(counter()).toBe('3 / 3');
    fireEvent.click(screen.getByRole('button', { name: texts.next }));
    expect(counter()).toBe('1 / 3');
    const second = screen.getByRole('button', {
      name: 'Ver la foto 2',
    });
    fireEvent.click(second);
    expect(second.getAttribute('aria-current')).toBe('true');
    expect(main()).toContain(PHOTOS[1].path);
    fireEvent.keyDown(second, { key: 'ArrowRight' });
    expect(counter()).toBe('3 / 3');
    fireEvent.keyDown(second, { key: 'ArrowLeft' });
    expect(counter()).toBe('2 / 3');
    fireEvent.keyDown(second, { key: 'Enter' });
    expect(counter()).toBe('2 / 3');
  });

  it('follows a horizontal swipe on the photo, and lets a short or upward one scroll the page', () => {
    show();
    const stage = document.querySelector('.touch-pan-y') as HTMLElement;
    const swipe = (from: number, to: number, dy = 0) => {
      fireEvent.pointerDown(stage, { clientX: from, clientY: 100 });
      fireEvent.pointerUp(stage, { clientX: to, clientY: 100 + dy });
    };
    swipe(200, 100);
    expect(counter()).toBe('2 / 3');
    swipe(100, 200);
    expect(counter()).toBe('1 / 3');
    swipe(100, 120);
    swipe(100, 160, 200);
    expect(counter()).toBe('1 / 3');
    // A release with no press before it is no swipe.
    fireEvent.pointerUp(stage, { clientX: 0, clientY: 0 });
    expect(counter()).toBe('1 / 3');
  });

  describe('the viewer', () => {
    /** Opens the viewer of the photo shown, its frame measuring 400 px. */
    function openViewer() {
      fireEvent.click(screen.getByRole('button', { name: texts.open }));
      const dialog = screen.getByRole('dialog', { name: 'Fotos de Arnés' });
      const frame = screen.getByRole('application', { name: 'Frente' });
      vi.spyOn(frame, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 400,
        height: 400,
      } as DOMRect);
      const image = () => frame.querySelector('img') as HTMLImageElement;
      return { dialog, frame, image };
    }

    it('asks for the zoom only when opened, as a native modal that the arrows do not leave', () => {
      show();
      const { dialog, frame, image } = openViewer();
      expect(dialog.hasAttribute('open')).toBe(true);
      expect(image().getAttribute('src')).toContain(digest('c'));
      fireEvent.keyDown(frame, { key: 'ArrowRight' });
      expect(counter()).toBe('1 / 3');
      fireEvent.click(screen.getByRole('button', { name: texts.close }));
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('shows the page photo of a photo without a zoom', () => {
      show([PHOTOS[1]]);
      fireEvent.click(screen.getByRole('button', { name: texts.open }));
      const frame = screen.getByRole('application', { name: 'Costado' });
      expect(frame.querySelector('img')?.getAttribute('src')).toContain(
        digest('d')
      );
    });

    it('zooms with the buttons, the wheel and two fingers, and resets', () => {
      show();
      const { frame, image } = openViewer();
      const zoom = () =>
        Number(/scale\(([\d.]+)\)/.exec(image().style.transform)?.[1]);
      fireEvent.click(screen.getByRole('button', { name: texts.zoomIn }));
      expect(zoom()).toBe(1.25);
      fireEvent.click(screen.getByRole('button', { name: texts.zoomOut }));
      expect(zoom()).toBe(1);
      fireEvent.wheel(frame, { deltaY: -100, clientX: 200, clientY: 200 });
      expect(zoom()).toBe(1.25);
      fireEvent.wheel(frame, { deltaY: 100, clientX: 200, clientY: 200 });
      expect(zoom()).toBe(1);
      // Two fingers 100 px apart that move to 200 px apart: twice the zoom.
      fireEvent.pointerDown(frame, {
        pointerId: 1,
        clientX: 150,
        clientY: 200,
      });
      fireEvent.pointerDown(frame, {
        pointerId: 2,
        clientX: 250,
        clientY: 200,
      });
      fireEvent.pointerMove(frame, {
        pointerId: 2,
        clientX: 350,
        clientY: 200,
      });
      expect(zoom()).toBe(2);
      fireEvent.pointerUp(frame, { pointerId: 2, clientX: 350, clientY: 200 });
      // A finger put down on the other says nothing of a distance.
      fireEvent.pointerDown(frame, {
        pointerId: 3,
        clientX: 150,
        clientY: 200,
      });
      fireEvent.pointerMove(frame, {
        pointerId: 3,
        clientX: 300,
        clientY: 200,
      });
      expect(zoom()).toBe(2);
      fireEvent.pointerUp(frame, { pointerId: 3, clientX: 300, clientY: 200 });
      fireEvent.pointerCancel(frame, { pointerId: 1 });
      fireEvent.keyDown(frame, { key: '-' });
      expect(zoom()).toBeCloseTo(1.6);
      fireEvent.click(screen.getByRole('button', { name: texts.reset }));
      expect(zoom()).toBe(1);
    });

    it('drags the photo, and a double tap zooms in to 2.5 and back', () => {
      show();
      const { frame, image } = openViewer();
      let now = 1_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      const tap = (x: number, y: number) => {
        fireEvent.pointerDown(frame, { pointerId: 1, clientX: x, clientY: y });
        fireEvent.pointerUp(frame, { pointerId: 1, clientX: x, clientY: y });
      };
      tap(200, 200);
      now += 200;
      tap(200, 200);
      expect(frameOf(image())).toEqual([2.5, -30, -30]);
      // A drag of 40 px to the right shows more of the left.
      fireEvent.pointerDown(frame, {
        pointerId: 1,
        clientX: 200,
        clientY: 200,
      });
      fireEvent.pointerMove(frame, {
        pointerId: 1,
        clientX: 240,
        clientY: 200,
      });
      fireEvent.pointerUp(frame, { pointerId: 1, clientX: 240, clientY: 200 });
      expect(frameOf(image())).toEqual([2.5, -26, -30]);
      // A move with no press before it moves nothing.
      fireEvent.pointerMove(frame, { pointerId: 9, clientX: 0, clientY: 0 });
      fireEvent.pointerUp(frame, { pointerId: 9, clientX: 0, clientY: 0 });
      // Two taps too far apart in time are no double tap; two in time go back to the whole photo.
      now += 1_000;
      tap(100, 100);
      now += 1_000;
      tap(100, 100);
      expect(frameOf(image())[0]).toBe(2.5);
      now += 100;
      tap(100, 100);
      expect(frameOf(image())).toEqual([1, 0, 0]);
    });
  });
});
