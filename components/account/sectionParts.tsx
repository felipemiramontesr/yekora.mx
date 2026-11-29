'use client';

import { type ReactNode, useId, useLayoutEffect, useRef } from 'react';

/** The look of the main button of a card. */
export const SECTION_BUTTON =
  'tap-target self-start rounded-lg bg-petroleo px-5 font-semibold text-marfil disabled:cursor-not-allowed disabled:opacity-60';

/** The look of a secondary action of a card. */
export const SECTION_LINK =
  'tap-target self-start underline underline-offset-4';

/** One card of a section of the account, named by its heading. */
export function Card({
  title,
  children,
}: Readonly<{ title: string; children: ReactNode }>) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-4 rounded-lg border border-petroleo/20 p-4"
    >
      <h2 id={id} className="text-lg font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * A native modal `<dialog>` (WCAG 2.1 AA): the browser traps the focus inside and returns it on
 * closing, and Escape closes it, except where closing would lose what is shown once.
 */
export function Modal({
  title,
  onClose,
  keep,
  children,
}: Readonly<{
  title: string;
  onClose: () => void;
  /** True while Escape must not close it. */
  keep?: boolean;
  children: ReactNode;
}>) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  // A layout effect: its cleanup runs while the dialog is still in the page.
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    // Closing, rather than only removing it, gives the focus back to what opened it.
    return () => element?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!keep) onClose();
      }}
      className="m-auto max-h-[calc(100%-2rem)] w-[min(28rem,calc(100%-2rem))] flex-col gap-4 overflow-y-auto rounded-lg border border-petroleo/30 bg-white p-5 text-petroleo open:flex backdrop:bg-petroleo/60"
    >
      <h3 id={id} className="text-lg font-semibold">
        {title}
      </h3>
      {children}
    </dialog>
  );
}
