// @vitest-environment jsdom
/**
 * FC 105 F0 evidence of the one button of the store (T0.2, T1.3): six closed looks, two sizes
 * with a touch target of 44 px, the focus ring, a decorative pictogram, `type="button"` by
 * default, and the four rows of `ButtonIconAccessGate(T, A)`.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Search } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { Button } from './Button';

type ButtonProps = ComponentProps<typeof Button>;

afterEach(cleanup);

describe('Button · T1.3 (T, A)', () => {
  it('¬T ∧ ¬A: refuses to render → REJECT_UNLABELED_BUTTON', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const props = { children: '  ' } as unknown as ButtonProps;
    expect(() => render(<Button {...props} />)).toThrow(/FC 105 T1\.3/);
  });

  it('¬T ∧ A, T ∧ ¬A, T ∧ A: renders with its name → ALLOW_ACCESSIBLE_BUTTON', () => {
    render(
      <>
        <Button icon={Search} aria-label="Solo etiqueta" />
        <Button>Solo palabras</Button>
        <Button aria-label="Etiqueta que manda">Palabras</Button>
      </>
    );
    for (const name of [
      'Solo etiqueta',
      'Solo palabras',
      'Etiqueta que manda',
    ]) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
  });
});

describe('Button', () => {
  it('is a secondary button of size md by default, never a submit by accident', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Guardar</Button>);
    const button = screen.getByRole('button', { name: 'Guardar' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.className).toContain('bg-white');
    expect(button.className).toContain('min-h-11');
    expect(button.className).toContain('rounded-lg');
    expect(button.className).toContain('focus-visible:outline-ocre');
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['primary', 'bg-petroleo text-marfil'],
    ['secondary', 'border-petroleo/30 bg-white text-petroleo'],
    ['secondary', 'hover:bg-marfil'],
    ['danger', 'bg-red-700 text-white'],
    ['link', 'underline'],
    ['ghost', 'aria-[current=true]:bg-petroleo/10'],
    ['onDark', 'text-marfil hover:bg-marfil/10'],
  ] as const)('draws the %s look', (variant, classes) => {
    render(<Button variant={variant}>Acción</Button>);
    expect(screen.getByRole('button').className).toContain(classes);
  });

  it('keeps 44 px in the small size, and a link sits in its sentence without padding', () => {
    render(
      <>
        <Button size="sm">Chico</Button>
        <Button variant="link">Ver</Button>
      </>
    );
    const small = screen.getByRole('button', { name: 'Chico' });
    expect(small.className).toContain('min-h-11');
    expect(small.className).toContain('text-sm');
    const link = screen.getByRole('button', { name: 'Ver' });
    expect(link.className).toContain('min-h-11');
    expect(link.className).not.toContain('px-');
  });

  it('submits when told, keeps extra layout classes and passes its attributes on', () => {
    render(
      <form>
        <Button type="submit" className="w-full" disabled aria-current="true">
          Enviar
        </Button>
      </form>
    );
    const button = screen.getByRole('button', {
      name: 'Enviar',
    }) as HTMLButtonElement;
    expect(button.type).toBe('submit');
    expect(button.className).toContain('w-full');
    expect(button.disabled).toBe(true);
    expect(button.getAttribute('aria-current')).toBe('true');
  });

  it('looks unavailable when aria-disabled, yet keeps its focus', () => {
    render(<Button aria-disabled="true">Activar</Button>);
    const button = screen.getByRole('button', {
      name: 'Activar',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(button.className).toContain('aria-disabled:opacity-50');
    button.focus();
    expect(document.activeElement).toBe(button);
  });

  it('draws a decorative pictogram: the words or the label name the button', () => {
    render(
      <>
        <Button icon={Search}>Buscar</Button>
        <Button icon={Search} variant="ghost" aria-label="Buscar en la tabla" />
      </>
    );
    expect(screen.getByRole('button', { name: 'Buscar' })).toBeTruthy();
    const alone = screen.getByRole('button', { name: 'Buscar en la tabla' });
    const svg = alone.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
  });

  it('takes its name from a label elsewhere, or from a number or an element', () => {
    render(
      <>
        <span id="far">Cerrar aviso</span>
        <Button aria-labelledby="far" icon={Search} />
        <Button>{3}</Button>
        <Button>
          <span>Uno</span>
        </Button>
      </>
    );
    expect(screen.getByRole('button', { name: 'Cerrar aviso' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '3' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Uno' })).toBeTruthy();
  });

  it('refuses to render a button with neither words nor a label (REJECT_UNLABELED_BUTTON)', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const unnamed = [
      { 'aria-label': '   ' },
      { children: ['', '  '] },
      { children: null },
    ] as unknown as ButtonProps[];
    for (const props of unnamed) {
      expect(() => render(<Button {...props} />)).toThrow(/FC 105 T1\.3/);
    }
  });
});
