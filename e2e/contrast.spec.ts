import { inflateSync } from 'node:zlib';
import { expect, type Locator, type Page } from '@playwright/test';
import {
  mockAccountApi,
  openAccountMenu,
  footerLanguage,
} from './support/accountApi';
import { test } from './support/test';

/**
 * FC 004 · Tier 2 invariant I-HeroContrast:
 *   ∀ x ∈ Hero_Text_Region : Contrast(Text_Color, Effective_Background(x)) ≥ 4.5:1
 *
 * Measured on rendered pixels, not on hex values: the hero heading and lede are made
 * transparent, their boxes are screenshotted with the backdrop drawing and the petróleo
 * overlay behind them, and every pixel is checked against the text color as the browser
 * composites it (the lede is ivory at 90 % opacity, so its effective color depends on the
 * pixel underneath). The domain is finite: each pixel of both boxes in each canonical viewport.
 */

const VIEWPORTS = [
  { width: 360, height: 800 },
  { width: 800, height: 360 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1920, height: 1080 },
];
const WCAG_AA = 4.5;

// The cookie notice is fixed to the bottom and can cover the lede on short screens; it is not
// part of the hero background, so the measurement runs with the notice already accepted.
test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([
    { name: 'yekora_cookie_consent', value: '1', url: baseURL ?? '' },
  ]);
});

/** Lowest contrast between the hidden text and any pixel behind it, for one element. */
async function minContrastBehind(page: Page, selector: string) {
  const element = page.locator(selector);
  const color = await element.evaluate((node) => getComputedStyle(node).color);
  const box = await element.boundingBox();
  if (!box) throw new Error(`${selector} is not rendered`);
  await element.evaluate((node) => {
    (node as HTMLElement).style.color = 'transparent';
  });
  // fullPage lets the clip reach text below the fold (e.g. the lede at 800x360).
  const shot = await page.screenshot({ clip: box, fullPage: true });
  await element.evaluate((node) => {
    (node as HTMLElement).style.color = '';
  });
  const [r, g, b, a = 1] = (color.match(/[\d.]+/g) ?? []).map(Number);
  const { pixels, channels } = decodePng(shot);
  let min = Infinity;
  for (let i = 0; i < pixels.length; i += channels) {
    const [br, bg, bb] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    const text = luminance(
      a * r + (1 - a) * br,
      a * g + (1 - a) * bg,
      a * b + (1 - a) * bb
    );
    const back = luminance(br, bg, bb);
    const ratio = (Math.max(text, back) + 0.05) / (Math.min(text, back) + 0.05);
    min = Math.min(min, ratio);
  }
  return min;
}

/** sRGB channel (0–255) to linear light, as WCAG 2 defines relative luminance. */
function channel(value: number) {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(red: number, green: number, blue: number) {
  return (
    0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
  );
}

/**
 * FC 026: the screenshot is decoded here in Node (zlib), not in a page canvas, so the same
 * measurement runs on every engine; WebKit never finished the canvas decode. Playwright writes
 * 8-bit, non-interlaced RGB or RGBA PNGs; each scanline carries one of the five PNG filters.
 */
function decodePng(png: Buffer): { pixels: Uint8Array; channels: number } {
  const { width, height, channels, data } = readChunks(png);
  const raw = inflateSync(data);
  const stride = width * channels;
  const pixels = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x++) {
      const value = raw[y * (stride + 1) + 1 + x];
      const left = x >= channels ? pixels[y * stride + x - channels] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft =
        x >= channels && y > 0 ? pixels[(y - 1) * stride + x - channels] : 0;
      pixels[y * stride + x] =
        (value + predictor(filter, left, up, upLeft)) & 0xff;
    }
  }
  return { pixels, channels };
}

/** Size and format from IHDR, and the compressed image data of every IDAT, in order. */
function readChunks(png: Buffer) {
  let offset = 8; // PNG signature
  let header: Buffer | undefined;
  const data: Buffer[] = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') header = body;
    if (type === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  if (header === undefined) throw new Error('PNG without IHDR');
  const [depth, colorType, , , interlace] = header.subarray(8, 13);
  if (depth !== 8 || interlace !== 0 || (colorType !== 2 && colorType !== 6)) {
    throw new Error('only 8-bit, non-interlaced RGB or RGBA PNGs');
  }
  return {
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    channels: colorType === 6 ? 4 : 3,
    data: Buffer.concat(data),
  };
}

/** The value a PNG filter adds back to each byte (None, Sub, Up, Average, Paeth). */
function predictor(filter: number, left: number, up: number, upLeft: number) {
  if (filter === 1) return left;
  if (filter === 2) return up;
  if (filter === 3) return Math.floor((left + up) / 2);
  if (filter === 4) {
    const p = left + up - upLeft;
    const [pa, pb, pc] = [
      Math.abs(p - left),
      Math.abs(p - up),
      Math.abs(p - upLeft),
    ];
    if (pa <= pb && pa <= pc) return left;
    return pb <= pc ? up : upLeft;
  }
  return 0;
}

for (const viewport of VIEWPORTS) {
  test(`hero text keeps WCAG AA contrast at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    for (const path of ['/', '/en/']) {
      await page.goto(path);
      // FC 143: this Spanish browser is offered Spanish there; the offer floats over the words that
      // are measured, so it is closed first, as a reader would.
      if (path === '/en/') {
        await page.getByRole('button', { name: 'Seguir en inglés' }).click();
      }
      for (const selector of ['[data-hero] h1', '[data-hero] h1 + p']) {
        const ratio = await minContrastBehind(page, selector);
        test.info().annotations.push({
          type: 'contrast',
          description: `${path} ${selector}: ${ratio.toFixed(2)}:1`,
        });
        expect(ratio).toBeGreaterThanOrEqual(WCAG_AA);
      }
    }
  });
}

/** Contrast between the words of an element and its own opaque background, as the browser paints them. */
async function ownContrast(cell: Locator): Promise<number> {
  const [text, back] = await cell.evaluate((node) => {
    const style = getComputedStyle(node);
    return [style.color, style.backgroundColor];
  });
  const [tl, bl] = [text, back].map((color) => {
    const [r, g, b] = (color.match(/[\d.]+/g) ?? []).map(Number);
    return luminance(r, g, b);
  });
  return (Math.max(tl, bl) + 0.05) / (Math.min(tl, bl) + 0.05);
}

/** Opens a tab of the users console as the owner, on a screen wide enough for the headings. */
async function ownerUsersTab(page: Page, tab: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await mockAccountApi(page, { signedIn: 'owner' });
  await page.goto('/cuenta/');
  await openAccountMenu(page);
  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Administración' })
    .click();
  await page
    .getByRole('main')
    .getByRole('link', { name: /^Usuarios, roles y permisos/ })
    .click();
  await page.getByRole('tab', { name: tab }).click();
}

test('the headings of a table are marfil on petroleo, at WCAG AA or above (FC 105 T2.2)', async ({
  page,
}) => {
  await ownerUsersTab(page, 'Roles');
  const heading = page
    .getByRole('table', { name: 'Roles de la tienda' })
    .getByRole('columnheader')
    .first();
  await expect(heading).toBeVisible();
  // petroleo #213C41 under marfil #F8F5EE: the colors of the store, opaque.
  await expect(heading).toHaveCSS('background-color', 'rgb(33, 60, 65)');
  await expect(heading).toHaveCSS('color', 'rgb(248, 245, 238)');
  expect(await ownContrast(heading)).toBeGreaterThanOrEqual(WCAG_AA);
});

test('the groups of the permissions matrix are petroleo on marfil, at WCAG AA or above (FC 105 T2.2)', async ({
  page,
}) => {
  await ownerUsersTab(page, 'Permisos');
  const group = page
    .getByRole('region', { name: 'Matriz de permisos por rol' })
    .getByRole('rowheader')
    .and(page.locator('[scope="rowgroup"]'))
    .first();
  await expect(group).toBeVisible();
  await expect(group).toHaveCSS('background-color', 'rgb(248, 245, 238)');
  expect(await ownContrast(group)).toBeGreaterThanOrEqual(WCAG_AA);
});

/**
 * Contrast between the words of an element and what is really behind them: every veil, from the
 * element up to its first opaque ancestor, laid one over another (Porter-Duff `source-over`). It
 * waits for the change of color to end, so a hover is judged by where it arrives.
 */
async function effectiveContrast(target: Locator): Promise<number> {
  const { text, layers } = await target.evaluate(async (node) => {
    const frame = () =>
      new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    await frame();
    await Promise.allSettled(node.getAnimations().map((a) => a.finished));
    const found: string[] = [];
    for (let at: Element | null = node; at !== null; at = at.parentElement) {
      const color = getComputedStyle(at).backgroundColor;
      found.push(color);
      if (/^rgb\(/.test(color)) break;
    }
    return { text: getComputedStyle(node).color, layers: found };
  });
  const parse = (color: string) =>
    (color.match(/[\d.]+/g) ?? []).map(Number) as [
      number,
      number,
      number,
      number?,
    ];
  const over = (under: readonly number[], color: string) => {
    const [r, g, b, a = 1] = parse(color);
    return [r, g, b].map((value, i) => a * value + (1 - a) * under[i]);
  };
  const back = layers.reverse().reduce(over, [255, 255, 255]);
  const [tl, bl] = [over(back, text), back].map(([r, g, b]) =>
    luminance(r, g, b)
  );
  return (Math.max(tl, bl) + 0.05) / (Math.min(tl, bl) + 0.05);
}

/** Its contrast at rest, with the keyboard on it and with the pointer over it. */
async function expectReadable(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  await page.mouse.move(0, 0);
  const rest = await effectiveContrast(target);
  await page.keyboard.press('Shift');
  await target.focus();
  const focus = await effectiveContrast(target);
  await target.hover();
  const hover = await effectiveContrast(target);
  for (const ratio of [rest, focus, hover]) {
    expect(ratio).toBeGreaterThanOrEqual(WCAG_AA);
  }
}

for (const width of [360, 768, 1366]) {
  for (const [path, forget, leave] of [
    ['/cuenta/', 'Olvidar este dispositivo', 'Salir'],
    ['/en/account/', 'Forget this device', 'Sign out'],
  ] as const) {
    test(`the actions of the account menu fit one line and stay readable at ${width} px in ${path} (FC 133 T1.1)`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockAccountApi(page, { signedIn: 'buyer' });
      await page.goto(path);
      await expect(
        page
          .getByRole('main')
          .getByText(/^(Hola|Hello), /)
          .first()
      ).toBeVisible();
      await openAccountMenu(page);
      for (const name of [forget, leave]) {
        const button = page
          .getByRole('banner')
          .getByRole('button', { name, exact: true });
        await expectReadable(page, button);
        // The words alone: the pictogram beside them has a line of its own.
        const { lines, overflow, indent, gap } = await button.evaluate(
          (node) => {
            const words = document.createRange();
            words.selectNodeContents(node.lastChild as Text);
            const box = words.getBoundingClientRect();
            const icon = node.querySelector('svg')?.getBoundingClientRect();
            return {
              lines: words.getClientRects().length,
              overflow: node.scrollWidth - node.clientWidth,
              indent: (icon?.left ?? 0) - node.getBoundingClientRect().left,
              gap: box.left - (icon?.right ?? 0),
            };
          }
        );
        expect(lines).toBe(1);
        expect(overflow).toBeLessThanOrEqual(0);
        // At the left like the rows above, not centred, with the words beside the pictogram.
        expect(indent).toBeLessThanOrEqual(13);
        expect(gap).toBeLessThanOrEqual(12);
      }
    });
  }
}

test('the button of the page without a connection stays readable on petroleo (FC 133 T2.1)', async ({
  page,
}) => {
  for (const [path, name] of [
    ['/offline/', 'Reintentar'],
    ['/en/offline/', 'Try again'],
  ] as const) {
    await page.goto(path);
    await expectReadable(page, page.getByRole('button', { name }));
  }
});

for (const width of [360, 1366]) {
  test(`the link to the other language stays readable at ${width} px (FC 143 T2.2)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/nosotros/');
    await expectReadable(page, await footerLanguage(page));
  });
}
