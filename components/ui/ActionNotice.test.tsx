// @vitest-environment jsdom
/**
 * FC 100 F0 evidence: the one notice of the result of an action (T1.2, T2.2): what each tone
 * announces and how, how long a confirmation stays, and that it is brought into view.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActionNotice, NoticeSlot } from './ActionNotice';

/** The time a confirmation stays on screen (FC 100 T2.2). */
const SUCCESS_DISMISS_MS = 8000;

const CLOSE = 'Cerrar aviso';

/** How an action stands. */
type Tone = 'pending' | 'success' | 'error';

/** Renders a notice with a spy for its close handler. */
function show(tone: Tone, autoDismissMs?: number | null) {
  const onDismiss = vi.fn();
  const view = render(
    <ActionNotice
      tone={tone}
      message="Listo. Invitamos a Ana."
      dismissLabel={CLOSE}
      onDismiss={onDismiss}
      autoDismissMs={autoDismissMs}
    />
  );
  return {
    onDismiss,
    view,
    box: view.container.firstElementChild as HTMLElement,
  };
}

describe('ActionNotice (FC 100 F0)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });

  it('says a pending action through an output, with no close button and no timer', () => {
    const { onDismiss, box } = show('pending');
    expect(box.dataset.notice).toBe('pending');
    expect(screen.getByRole('status').tagName).toBe('OUTPUT');
    expect(screen.queryByRole('button')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('closes a confirmation by itself after its time, and by its button', () => {
    const { onDismiss } = show('success');
    expect(screen.getByRole('status').textContent).toBe(
      'Listo. Invitamos a Ana.'
    );
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS - 1);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: CLOSE }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });

  it('keeps a confirmation while the pointer or the focus rests on it', () => {
    const { onDismiss, box } = show('success');
    fireEvent.mouseEnter(box);
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.mouseLeave(box);
    const button = screen.getByRole('button', { name: CLOSE });
    fireEvent.focus(button);
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    // A focus that moves inside the notice still holds it; leaving it lets the time run again.
    fireEvent.blur(button, { relatedTarget: box });
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.blur(button, { relatedTarget: null });
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps a confirmation that must be copied until it is closed', () => {
    const { onDismiss } = show('success', null);
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 10);
    });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('says a refusal through an alert that never closes by itself', () => {
    const { onDismiss, box } = show('error');
    expect(box.dataset.notice).toBe('error');
    expect(screen.getByRole('alert').textContent).toBe(
      'Listo. Invitamos a Ana.'
    );
    expect(screen.queryByRole('status')).toBeNull();
    // The close button is outside the live region: only the message is announced.
    expect(screen.getByRole('alert').contains(screen.getByRole('button'))).toBe(
      false
    );
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 10);
    });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('does nothing to scroll where the browser cannot', () => {
    expect(() => show('success')).not.toThrow();
  });
});

describe('ActionNotice reveal (FC 103 T1.2 · RevealScrollAllowed ⟺ U ∧ V)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });

  /** Gives the browser a `scrollIntoView` to watch (V = ⊤). */
  function scrollable() {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    });
    return scroll;
  }

  /** A notice that starts in `first` and then turns into `next`, as a console's would. */
  function turn(first: Tone, next: Tone) {
    const props = { dismissLabel: CLOSE, onDismiss: vi.fn() };
    const view = render(
      <ActionNotice tone={first} message="Guardando…" {...props} />
    );
    view.rerender(
      <ActionNotice tone={next} message="Guardamos «Sabritas»." {...props} />
    );
  }

  it('U ⊤ · V ⊤ → SCROLL_INTO_VIEW, smoothly or not as the system asks', () => {
    const scroll = scrollable();
    turn('pending', 'success');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll).toHaveBeenLastCalledWith({
      behavior: 'smooth',
      block: 'nearest',
    });
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query === '(prefers-reduced-motion: reduce)',
    }));
    turn('pending', 'error');
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({
      behavior: 'auto',
      block: 'nearest',
    });
  });

  it('U ⊤ · V ⊥ → NO_SCROLL_REVEAL: a browser that cannot scroll is left alone', () => {
    expect(() => turn('pending', 'success')).not.toThrow();
  });

  it('U ⊥ · V ⊤ → NO_SCROLL_REVEAL: a notice born as a result, or never pending, stays put', () => {
    const scroll = scrollable();
    show('error');
    cleanup();
    show('success');
    cleanup();
    show('pending');
    cleanup();
    turn('success', 'error');
    cleanup();
    turn('error', 'pending');
    expect(scroll).not.toHaveBeenCalled();
  });

  it('U ⊥ · V ⊥ → NO_SCROLL_REVEAL', () => {
    expect(() => show('error')).not.toThrow();
  });
});

describe('NoticeSlot (FC 100 F2)', () => {
  it('shows nothing without a notice, and the notice of its tone when there is one', () => {
    const onDismiss = vi.fn();
    const view = render(
      <NoticeSlot notice={null} dismissLabel={CLOSE} onDismiss={onDismiss} />
    );
    expect(view.container.firstChild).toBeNull();
    view.rerender(
      <NoticeSlot
        notice={{ tone: 'error', text: 'No se pudo guardar.' }}
        dismissLabel={CLOSE}
        onDismiss={onDismiss}
      />
    );
    expect(screen.getByRole('alert').textContent).toBe('No se pudo guardar.');
    fireEvent.click(screen.getByRole('button', { name: CLOSE }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('keeps a confirmation until it is closed when asked to', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(
      <NoticeSlot
        notice={{ tone: 'success', text: 'Listo. Folio A1.' }}
        dismissLabel={CLOSE}
        onDismiss={onDismiss}
        autoDismissMs={null}
      />
    );
    act(() => {
      vi.advanceTimersByTime(SUCCESS_DISMISS_MS * 2);
    });
    expect(onDismiss).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it('offers what may be done next beside a confirmation only, outside its announcement (FC 116)', () => {
    const onClick = vi.fn();
    const action = { label: 'Publicar ahora', onClick, disabled: false };
    const view = render(
      <NoticeSlot
        notice={{ tone: 'success', text: 'Listo. Guardamos la marca.' }}
        dismissLabel={CLOSE}
        onDismiss={vi.fn()}
        action={action}
      />
    );
    const scope = within(view.container);
    const button = scope.getByRole('button', { name: 'Publicar ahora' });
    expect(scope.getByRole('status').contains(button)).toBe(false);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    view.rerender(
      <NoticeSlot
        notice={{ tone: 'error', text: 'No se pudo guardar.' }}
        dismissLabel={CLOSE}
        onDismiss={vi.fn()}
        action={action}
      />
    );
    expect(scope.queryByRole('button', { name: 'Publicar ahora' })).toBeNull();
  });
});
