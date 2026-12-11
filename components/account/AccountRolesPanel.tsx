'use client';

import { type SubmitEvent, useCallback, useState } from 'react';
import type { RoleView } from '@/lib/account/staffTypes';
import {
  createStaffRole,
  type StaffFailure,
  updateStaffRole,
} from '@/lib/api/staffClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import {
  FIELD,
  failureText,
  givable,
  type Reach,
  roleInReach,
  type UsersTexts,
} from './usersShared';

/** The failures where the request got no answer: only then a repeat reuses its key (T0.3). */
const UNANSWERED: ReadonlySet<StaffFailure> = new Set(['offline', 'timeout']);

/** The permissions each quick template starts a role with; they are then edited in the matrix. */
const TEMPLATES = {
  customer_care: [
    'account:self',
    'orders:read',
    'returns:prepare',
    'returns:view',
  ],
  warehouse: ['account:self', 'orders:manage', 'orders:read'],
  accountant: ['account:self', 'audit:read', 'orders:read'],
} as const;

/** One of the keys of {@link TEMPLATES}. */
type TemplateKey = keyof typeof TEMPLATES;

/** What the form of a new role holds. */
interface Draft {
  id: string;
  name: string;
  description: string;
  assignable: boolean;
  permissions: readonly string[];
}

const EMPTY: Draft = {
  id: '',
  name: '',
  description: '',
  assignable: true,
  permissions: ['account:self'],
};

/**
 * The «Roles» tab of the panel of users and roles (FC 072 F3, FC 089 F1): the roles of the store,
 * and a form to create a role of support, starting from a quick template or from nothing. The
 * owner creates and edits any role that is not of the system. An administrator with
 * `users:manage` and `sellers:manage` creates roles always assignable by administrators, from the
 * templates within its own permissions, and switches on or off only the roles within its reach;
 * the rest read «Solo el dueño». The API decides anyway (089 T1.1, T1.2). The permissions of a
 * role are chosen afterwards in the matrix.
 *
 * @param texts - `account.users` texts.
 * @param reach - Where the session stands in the hierarchy.
 * @param roles - The roles, with their permissions.
 * @param onChanged - Reloads the roles after a write.
 */
export function AccountRolesPanel({
  texts,
  reach,
  roles,
  onChanged,
}: Readonly<{
  texts: UsersTexts;
  reach: Reach;
  roles: readonly RoleView[];
  onChanged: () => Promise<void>;
}>) {
  const t = texts.rolesTab;
  const { owner, support } = reach;
  const [notice, setNotice] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => setNotice(null), []);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  // The key of a creation that got no answer: a repeat of the same draft reuses it (T0.3).
  const [sent, setSent] = useState<{ draft: Draft; key: string } | null>(null);
  const templates = (Object.keys(TEMPLATES) as TemplateKey[]).filter((key) =>
    TEMPLATES[key].every((permission) => givable(reach, permission))
  );

  /**
   * Runs one write: the notice says what is under way until the API answers, then confirms it by
   * the role's name or gives the refusal (FC 100 T1.2). Reloads the roles; answers why it failed.
   */
  async function run(
    write: () => ReturnType<typeof createStaffRole>,
    pending: string,
    done: string
  ): Promise<StaffFailure | null> {
    setBusy(true);
    setNotice({ tone: 'pending', text: pending });
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setNotice({ tone: 'error', text: failureText(texts, result.reason) });
      return result.reason;
    }
    setNotice({ tone: 'success', text: done });
    await onChanged();
    return null;
  }

  async function create(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const key = sent?.draft === draft ? sent.key : crypto.randomUUID();
    const failure = await run(
      () =>
        createStaffRole(
          {
            id: draft.id.trim(),
            name: draft.name.trim(),
            ...(draft.description.trim() && {
              description: draft.description.trim(),
            }),
            permissions: [...draft.permissions],
            // An administrator only creates roles it may give (T1.1 F).
            assignableByAdmin: owner ? draft.assignable : true,
          },
          key
        ),
      t.creating,
      fill(t.created, { name: draft.name.trim() })
    );
    setSent(failure && UNANSWERED.has(failure) ? { draft, key } : null);
    if (failure === null) setDraft(EMPTY);
  }

  function startFrom(key: TemplateKey) {
    const template = t.templateList[key];
    setDraft({
      id: key,
      name: template.name,
      description: template.description,
      assignable: true,
      permissions: TEMPLATES[key],
    });
  }

  return (
    <section className="flex flex-col gap-6">
      {notice && (
        <ActionNotice
          tone={notice.tone}
          message={notice.text}
          dismissLabel={texts.dismiss}
          onDismiss={close}
        />
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{t.caption}</caption>
          <thead>
            <tr>
              <th scope="col">{t.name}</th>
              <th scope="col">{t.slug}</th>
              <th scope="col">{t.description}</th>
              <th scope="col">{t.state}</th>
              <th scope="col">{t.givenBy}</th>
              <th scope="col">{t.permissions}</th>
              {support && <th scope="col">{t.actions}</th>}
            </tr>
          </thead>
          <tbody>
            {roles.map((role) => (
              <tr key={role.id}>
                <td>{role.name}</td>
                <td>{role.id}</td>
                <td>{role.description ?? ''}</td>
                <td>{role.isActive ? t.active : t.inactive}</td>
                <td>{role.assignableByAdmin ? t.adminToo : t.ownerOnly}</td>
                <td>{role.permissions.length}</td>
                {support && (
                  <td>
                    <RoleCell
                      texts={t}
                      reach={reach}
                      role={role}
                      busy={busy}
                      onChange={(change) =>
                        run(
                          () => updateStaffRole(role.id, change),
                          fill(t.saving, { name: role.name }),
                          fill(t.saved, { name: role.name })
                        )
                      }
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {support ? (
        <form
          onSubmit={(event) => void create(event)}
          className="flex max-w-xl flex-col gap-3"
        >
          <h2 className="text-lg font-semibold">{t.new}</h2>
          {!owner && <p className="text-sm">{t.adminIntro}</p>}
          <p className="text-sm">{t.explain}</p>
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="font-medium">{t.templates}</legend>
            {templates.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => startFrom(key)}
                className="tap-target rounded-lg border border-petroleo/40 px-4"
              >
                {t.templateList[key].name}
              </button>
            ))}
          </fieldset>
          <Field
            id="role-slug"
            label={t.fieldSlug}
            description={t.slugHelp}
            example={t.slugExample}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                required
                pattern="[a-z][a-z0-9_]{2,30}"
                value={draft.id}
                onChange={(event) =>
                  setDraft({ ...draft, id: event.target.value })
                }
                autoComplete="off"
                className={FIELD}
              />
            )}
          </Field>
          <Field
            id="role-name"
            label={t.fieldName}
            description={t.nameHelp}
            example={t.nameExample}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                required
                minLength={2}
                maxLength={100}
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
                autoComplete="off"
                className={FIELD}
              />
            )}
          </Field>
          <Field
            id="role-description"
            label={t.fieldDescription}
            description={t.descriptionHelp}
            example={t.descriptionExample}
            exampleLabel={texts.exampleLabel}
          >
            {(control) => (
              <input
                {...control}
                maxLength={500}
                value={draft.description}
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
                autoComplete="off"
                className={FIELD}
              />
            )}
          </Field>
          {owner ? (
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                checked={draft.assignable}
                onChange={(event) =>
                  setDraft({ ...draft, assignable: event.target.checked })
                }
                className="size-5 accent-petroleo"
              />
              {t.assignable}
            </label>
          ) : (
            <p className="text-sm font-medium">{t.assignableFixed}</p>
          )}
          <button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className="tap-target self-start rounded-lg bg-petroleo px-5 font-semibold text-marfil disabled:opacity-60"
          >
            {busy ? t.creating : t.create}
          </button>
        </form>
      ) : (
        <p className="text-sm">{t.readOnly}</p>
      )}
    </section>
  );
}

/**
 * The actions of a role: none in a role of the system or in one out of the reach of an
 * administrator, nothing for the administrator role but its own rules; switching on or off, and
 * for the owner alone whether administrators may give it (089 T1.2 D).
 */
function RoleCell({
  texts,
  reach,
  role,
  busy,
  onChange,
}: Readonly<{
  texts: UsersTexts['rolesTab'];
  reach: Reach;
  role: RoleView;
  busy: boolean;
  onChange: (change: {
    isActive?: boolean;
    assignableByAdmin?: boolean;
  }) => Promise<unknown>;
}>) {
  if (role.isSystem) return texts.system;
  if (!roleInReach(reach, role)) return texts.ownerOnly;
  if (role.id === 'admin') return null;
  const toggle = role.isActive ? texts.deactivate : texts.activate;
  const gift = role.assignableByAdmin ? texts.denyAdmin : texts.allowAdmin;
  return (
    <span className="flex gap-3">
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        aria-label={`${toggle}: ${role.name}`}
        onClick={() => void onChange({ isActive: !role.isActive })}
        className="tap-target underline"
      >
        {toggle}
      </button>
      {reach.owner && (
        <button
          type="button"
          disabled={busy}
          aria-busy={busy}
          aria-label={`${gift}: ${role.name}`}
          onClick={() =>
            void onChange({ assignableByAdmin: !role.assignableByAdmin })
          }
          className="tap-target underline"
        >
          {gift}
        </button>
      )}
    </span>
  );
}
