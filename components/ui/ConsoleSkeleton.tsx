/**
 * What a console of the account area shows while its chunk arrives (FC 103 F0, T2.2): the grey
 * shape of a heading, a line and a table, at the height a console usually takes, so the page does
 * not jump when the console replaces it.
 *
 * It has no words: `next/dynamic` gives its `loading` no props, so it could not be in the page's
 * language. It is hidden from assistive technology, which hears the console itself once it loads.
 * The pulse stops for whoever asked the system for less motion.
 */
export function ConsoleSkeleton() {
  const bar = 'rounded bg-petroleo/10 motion-safe:animate-pulse';
  return (
    <div
      data-console-skeleton=""
      aria-hidden="true"
      className="flex min-h-96 flex-col gap-4"
    >
      <span className={`${bar} h-7 w-56`} />
      <span className={`${bar} h-4 w-full max-w-xl`} />
      <span className={`${bar} h-64 w-full`} />
    </div>
  );
}
