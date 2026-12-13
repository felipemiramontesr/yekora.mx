/**
 * Rules of ADR 0013 (FC 027 T2.5): mail leaves only through the outbox. No module may import
 * an SMTP client except the dispatcher, and no HTTP route may import the dispatcher, so a request
 * can never open an SMTP socket. The dispatcher retries with capped exponential backoff.
 *
 * scripts/checkPlatformGuards.ts applies the import rule to apps/api/src. Until FC 028 adds the
 * dispatcher there is no SMTP client at all, and the rule guards exactly that.
 *
 * @module
 */

/** The only module allowed to talk SMTP (FC 028). */
export const OUTBOX_DISPATCHER = 'apps/api/src/services/outboxDispatcher.ts';

/** Modules that open SMTP connections. */
const SMTP_CLIENTS = ['nodemailer', 'smtp-client', 'emailjs'];

/**
 * Modules that only write mail (FC 100 F3, FC 102 F0): the renderer of every message, its samples
 * (which the mail panel and the local gallery show) and the gallery itself. They may import
 * neither an SMTP client nor the dispatcher, so rendering a message, or every message for review,
 * can never send one.
 */
export const RENDER_ONLY = [
  'apps/api/src/services/mailRender.ts',
  'apps/api/src/services/mailSamples.ts',
  'scripts/renderEmailGallery.ts',
] as const;

/** Directory of the HTTP route handlers. */
const ROUTES_DIR = 'apps/api/src/routes/';

/** Every module a source file imports or requires. */
function importedModules(source: string): string[] {
  // `from 'x'`, `import 'x'`, `import('x')` and `require('x')`: a keyword, then only spaces or
  // an opening parenthesis, then the quoted module.
  const pattern = /\b(?:from|import|require)[\s(]*['"]([^'"\n]+)['"]/g;
  return [...source.matchAll(pattern)].map((match) => match[1]);
}

/**
 * Finds every file that could send mail outside the outbox, and every module that only renders
 * mail but could reach the transport.
 *
 * @param files - Source files by repository path (forward slashes).
 * @returns One message per forbidden import; empty when mail can only leave through the outbox.
 */
export function outboxViolations(files: ReadonlyMap<string, string>): string[] {
  return [...files]
    .filter(([path]) => !path.endsWith('.test.ts'))
    .flatMap(([path, source]) =>
      importedModules(source).flatMap((module) =>
        importViolations(path, module)
      )
    );
}

/** What is wrong with one import of one file, if anything. */
function importViolations(path: string, module: string): string[] {
  const violations: string[] = [];
  const isSmtp = SMTP_CLIENTS.some(
    (client) => module === client || module.startsWith(`${client}/`)
  );
  if (isSmtp && path !== OUTBOX_DISPATCHER)
    violations.push(
      `${path} imports the SMTP client ${module} (only the outbox dispatcher may)`
    );
  if (!module.endsWith('outboxDispatcher')) return violations;
  if (path.startsWith(ROUTES_DIR))
    violations.push(
      `${path} imports the outbox dispatcher (a route only enqueues)`
    );
  if ((RENDER_ONLY as readonly string[]).includes(path))
    violations.push(
      `${path} imports the outbox dispatcher (it only renders mail)`
    );
  return violations;
}

/**
 * Wait before the next attempt of a failed message: doubling from `baseSeconds`, capped.
 *
 * @param attempt - Attempts already made (1 after the first failure).
 * @param baseSeconds - Wait after the first failure.
 * @param capSeconds - Longest wait.
 * @returns Seconds until `next_retry_at`.
 */
export function retryDelaySeconds(
  attempt: number,
  baseSeconds = 30,
  capSeconds = 3600
): number {
  return Math.min(capSeconds, baseSeconds * 2 ** Math.max(0, attempt - 1));
}
