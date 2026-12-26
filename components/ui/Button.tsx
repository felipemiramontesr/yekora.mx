import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

/**
 * The look of a {@link Button} (FC 105 F0), a closed set:
 * - `primary`: the one main action of a place, petroleo with marfil words;
 * - `secondary`: the actions beside it, white with a petroleo outline;
 * - `danger`: an action that removes or cancels;
 * - `link`: an action that reads as a link inside a sentence or a row;
 * - `ghost`: no fill, for tabs, rows that can be chosen, tokens, menus, arrows and icon-only actions;
 * - `onDark`: the same, over a petroleo surface such as the account menu (FC 133).
 */
type ButtonVariant =
  'primary' | 'secondary' | 'danger' | 'link' | 'ghost' | 'onDark';

/** The size of a {@link Button}: both keep a touch target of 44 px. */
type ButtonSize = 'md' | 'sm';

/**
 * The classes every button shares: shape, focus ring, disabled state. `aria-disabled` looks the
 * same as `disabled`: a button that must keep its focus (the one a dialog gives it back to) is
 * never `disabled`, yet it still has to look unavailable while its action runs.
 */
const BASE =
  'inline-flex items-center justify-center gap-2 rounded-lg font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ocre disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50';

/**
 * The classes of each variant. Contrast (WCAG 2.1 AA): marfil on petroleo 10.8:1, white on red-700 6.5:1.
 * The hover of `secondary` is opaque (FC 133): a veil of petroleo hid its words over petroleo.
 */
const VARIANTS: Readonly<Record<ButtonVariant, string>> = {
  primary: 'bg-petroleo text-marfil hover:bg-petroleo/90',
  secondary:
    'border border-petroleo/30 bg-white text-petroleo hover:border-petroleo hover:bg-marfil',
  danger: 'bg-red-700 text-white hover:bg-red-800',
  link: 'text-petroleo underline underline-offset-4 hover:text-petroleo/80',
  ghost:
    'text-petroleo hover:bg-petroleo/10 aria-[current=true]:bg-petroleo/10 aria-selected:bg-petroleo/10',
  onDark: 'text-marfil hover:bg-marfil/10',
};

/** The classes of each size; `link` takes no padding so it sits in its sentence. */
const SIZES: Readonly<Record<ButtonSize, string>> = {
  md: 'min-h-11 min-w-11 px-4 text-base',
  sm: 'min-h-11 min-w-11 px-3 text-sm',
};

/** Who names a button, as FC 105 T1.3 asks: its own words, or a label for an icon alone. */
type Named =
  | {
      /** The words of the button: what it says is what it does. */
      children: ReactNode;
      'aria-label'?: string;
      'aria-labelledby'?: string;
    }
  | { children?: never; 'aria-label': string; 'aria-labelledby'?: string }
  | { children?: never; 'aria-label'?: string; 'aria-labelledby': string };

/** Props of {@link Button}. */
type ButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children' | 'aria-label' | 'aria-labelledby'
> &
  Named & {
    /** The look; `secondary` by default. */
    variant?: ButtonVariant;
    /** The size; `md` by default. */
    size?: ButtonSize;
    /** A pictogram before the words, always decorative: the words or the label name the button. */
    icon?: LucideIcon;
  };

/** What FC 105 T1.3 decides of a button: it renders only with a name. */
type ButtonNameVerdict = 'ALLOW_ACCESSIBLE_BUTTON' | 'REJECT_UNLABELED_BUTTON';

/**
 * T1.3 (`ButtonIconAccessGate(T, A)`): a button has a name when it has words (T) or a label (A).
 *
 * @param hasText - The button has words of its own.
 * @param hasLabel - It has a non-empty `aria-label` or `aria-labelledby`.
 * @returns Whether it may render.
 */
function judgeButtonName(
  hasText: boolean,
  hasLabel: boolean
): ButtonNameVerdict {
  return hasText || hasLabel
    ? 'ALLOW_ACCESSIBLE_BUTTON'
    : 'REJECT_UNLABELED_BUTTON';
}

/** Whether a child of a button carries words. */
function hasWords(node: ReactNode): boolean {
  if (typeof node === 'string') return node.trim() !== '';
  if (typeof node === 'number') return true;
  if (Array.isArray(node)) return node.some(hasWords);
  // An element (a <span>, a count, a translated phrase) carries what it renders.
  return typeof node === 'object' && node !== null;
}

/**
 * The one button of the store (FC 105 F0, T0.2): one shape, one focus ring, six looks and two
 * sizes, every one with a touch target of 44 px. Its type is `button` unless told otherwise, so
 * it never submits a form by accident. A pictogram is decorative (`aria-hidden`): the words, or
 * `aria-label` when there are none, name it (T1.3). The type of its props already refuses a
 * button with neither; one that still arrives without a name throws, so no test lets it pass.
 *
 * @param variant - The look; `secondary` by default.
 * @param size - The size; `md` by default.
 * @param Icon - A decorative pictogram before the words (the `icon` prop).
 * @param type - `button` unless told otherwise.
 * @param className - Layout classes only (width, margins); the look comes from `variant`.
 * @param children - The words of the button.
 * @param rest - Any other attribute of a `<button>` (`onClick`, `disabled`, `aria-*`…).
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  type = 'button',
  className = '',
  children,
  ...rest
}: Readonly<ButtonProps>) {
  const label = rest['aria-label'] ?? rest['aria-labelledby'] ?? '';
  if (
    judgeButtonName(hasWords(children), label.trim() !== '') ===
    'REJECT_UNLABELED_BUTTON'
  ) {
    throw new Error('A button needs words or an aria-label (FC 105 T1.3).');
  }
  const sizing = variant === 'link' ? 'min-h-11 text-base' : SIZES[size];
  return (
    <button
      type={type}
      className={`${BASE} ${VARIANTS[variant]} ${sizing} ${className}`.trim()}
      {...rest}
    >
      {Icon && (
        <Icon
          aria-hidden="true"
          focusable="false"
          size={18}
          className="shrink-0"
        />
      )}
      {children}
    </button>
  );
}
