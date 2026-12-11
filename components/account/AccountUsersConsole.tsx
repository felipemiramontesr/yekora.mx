'use client';

import { type SubmitEvent, useCallback, useEffect, useState } from 'react';
import type { AdminUser } from '@/lib/account/adminUserTypes';
import { type RoleView, withinAuthority } from '@/lib/account/staffTypes';
import {
  inviteStaffUser,
  listStaffRoles,
  listStaffUsers,
  resendStaffInvite,
  updateStaffUser,
} from '@/lib/api/staffClient';
import { fill } from '@/lib/catalog/format';
import { ActionNotice, type NoticeState } from '../ui/ActionNotice';
import { Field } from '../ui/Field';
import { Account2faRecoveryPanel } from './Account2faRecoveryPanel';
import { AccountMatrixPanel } from './AccountMatrixPanel';
import { AccountRolesPanel } from './AccountRolesPanel';
import {
  FIELD,
  failureText,
  type Reach,
  reachOf,
  type UsersTexts,
} from './usersShared';

export type { UsersTexts } from './usersShared';

/** What the console needs of the session: its roles and its permissions. */
export interface StaffSession {
  roles: readonly string[];
  permissions: readonly string[];
}

/** The tabs of the panel, in order. */
const TABS = ['staff', 'roles', 'matrix'] as const;

/** A tab of the panel; `recovery` exists only for the owner (FC 083). */
type Tab = (typeof TABS)[number] | 'recovery';

/** The roles an account of the staff never receives through this panel. */
const OUT_OF_BAND = new Set(['owner', 'customer']);

/** A text field of a form, trimmed. */
function textOf(form: HTMLFormElement, name: 'email' | 'fullName'): string {
  return (form.elements.namedItem(name) as HTMLInputElement).value.trim();
}

/** The roles ticked in a form. */
function rolesOf(form: HTMLFormElement): string[] {
  return Array.from(
    form.querySelectorAll<HTMLInputElement>('input[name="roles"]:checked'),
    (box) => box.value
  );
}

/**
 * The roles the session may give: the owner any but its own and the buyer's, an administrator
 * those marked for it whose permissions are all within its own (FC 089 T1.3).
 */
function grantableRoles(roles: readonly RoleView[], reach: Reach) {
  return roles.filter(
    (role) =>
      role.isActive &&
      !OUT_OF_BAND.has(role.id) &&
      (reach.owner ||
        (role.assignableByAdmin &&
          withinAuthority(reach.held, role.permissions)))
  );
}

/**
 * The panel of users and roles of `/cuenta/usuarios` (FC 072 F2, F3): the tabs of the staff, the
 * roles and the matrix of permissions, and for the owner alone the recovery of a customer's second
 * factor (FC 083). It is shown to the owner and to an administrator, and only as a convenience,
 * since the API decides by the hierarchy Dueño › Administrador › the rest: the owner edits every
 * role and the matrix, an administrator with `users:manage` and `sellers:manage` the roles of
 * support below it, with permissions it holds (FC 089). The roles are read once here and shared
 * by the three tabs.
 *
 * @param texts - `account.users` texts.
 * @param session - The roles and permissions of the session; where it stands in the hierarchy is
 *   read here, in the chunk of the panel, so the area does not load it.
 */
export function AccountUsersConsole({
  texts,
  session,
}: Readonly<{ texts: UsersTexts; session: StaffSession }>) {
  const reach = reachOf(session.roles, session.permissions);
  const { owner } = reach;
  const [tab, setTab] = useState<Tab>('staff');
  const [roles, setRoles] = useState<RoleView[]>([]);
  const [catalog, setCatalog] = useState<string[]>([]);

  const loadRoles = useCallback(async () => {
    const answer = await listStaffRoles();
    if (answer.ok) {
      setRoles(answer.data.items);
      setCatalog(answer.data.catalog);
    }
  }, []);

  useEffect(() => {
    void loadRoles();
  }, [loadRoles]);

  const tabs: readonly Tab[] = owner ? [...TABS, 'recovery'] : TABS;

  return (
    <div className="flex flex-col gap-6">
      <div
        role="tablist"
        aria-label={texts.tabs.label}
        className="flex flex-wrap gap-2"
      >
        {tabs.map((name) => (
          <button
            key={name}
            type="button"
            role="tab"
            id={`users-tab-${name}`}
            aria-selected={tab === name}
            aria-controls={`users-panel-${name}`}
            onClick={() => setTab(name)}
            className={`tap-target rounded-lg px-4 ${tab === name ? 'bg-petroleo text-marfil' : 'border border-petroleo/40'}`}
          >
            {name === 'recovery' ? texts.recovery.tab : texts.tabs[name]}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id={`users-panel-${tab}`}
        aria-labelledby={`users-tab-${tab}`}
      >
        {tab === 'staff' && (
          <StaffPanel texts={texts} reach={reach} roles={roles} />
        )}
        {tab === 'roles' && (
          <AccountRolesPanel
            texts={texts}
            reach={reach}
            roles={roles}
            onChanged={loadRoles}
          />
        )}
        {tab === 'recovery' && <Account2faRecoveryPanel texts={texts} />}
        {tab === 'matrix' && (
          <AccountMatrixPanel
            texts={texts}
            reach={reach}
            roles={roles}
            catalog={catalog}
            onChanged={loadRoles}
          />
        )}
      </div>
    </div>
  );
}

/** A change of one account from its row: switch it on or off, or replace its roles. */
type StaffChange = { isActive?: boolean; roles?: string[] };

/**
 * The staff tab: it lists the staff the session may see (the owner protected: no control changes
 * it, T2.1), brings a person in by e-mail with its roles (the API mails a 24-hour invitation; no
 * password is ever typed or shown here, T2.4), resends the invitation of someone who has not
 * finished joining (FC 100 O1) and switches an account on or off or changes its roles. Every write
 * says what it is doing and, once the API answered, what happened and to whom (FC 100 T1.2).
 */
function StaffPanel({
  texts,
  reach,
  roles,
}: Readonly<{
  texts: UsersTexts;
  reach: Reach;
  roles: readonly RoleView[];
}>) {
  const [accounts, setAccounts] = useState<AdminUser[] | null>(null);
  const [notice, setNotice] = useState<NoticeState>(null);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => setNotice(null), []);

  const load = useCallback(async () => {
    const people = await listStaffUsers();
    if (!people.ok) {
      setNotice({ tone: 'error', text: failureText(texts, people.reason) });
      return;
    }
    setAccounts(people.data.items);
  }, [texts]);

  useEffect(() => {
    void load();
  }, [load]);

  const names = new Map(roles.map((role) => [role.id, role.name]));
  const grantable = grantableRoles(roles, reach);
  /** The staff roles of an account by the names the panel shows. */
  const rolesOfAccount = (account: AdminUser) =>
    account.roles
      .filter((role) => role !== 'customer')
      .map((role) => names.get(role) ?? role)
      .join(', ');

  /**
   * Runs one write: the buttons wait and the notice says what is under way; only the API's answer
   * turns it into a confirmation naming the account, or into the refusal. Then the list reloads.
   */
  async function run(
    write: () => ReturnType<typeof inviteStaffUser>,
    pending: string,
    done: (account: AdminUser) => string
  ) {
    setBusy(true);
    setNotice({ tone: 'pending', text: pending });
    const result = await write();
    setBusy(false);
    if (!result.ok) {
      setNotice({ tone: 'error', text: failureText(texts, result.reason) });
      return false;
    }
    setNotice({ tone: 'success', text: done(result.data) });
    await load();
    return true;
  }

  /** Switches an account on or off, or replaces its roles, and names it in the confirmation. */
  function change(account: AdminUser, update: StaffChange) {
    const name = account.fullName;
    return run(
      () => updateStaffUser(account.id, update),
      fill(texts.saving, { name }),
      (after) => {
        if (update.roles) {
          return fill(texts.rolesSaved, { name, roles: rolesOfAccount(after) });
        }
        return fill(after.isActive ? texts.activated : texts.deactivated, {
          name,
        });
      }
    );
  }

  /** Sends a new invitation to someone who has not finished joining (FC 100 O1). */
  function resend(account: AdminUser) {
    const words = { name: account.fullName, email: account.email };
    void run(
      () => resendStaffInvite(account.id),
      fill(texts.resending, words),
      () => fill(texts.resent, words)
    );
  }

  async function invite(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const email = textOf(form, 'email');
    const fullName = textOf(form, 'fullName');
    const chosen = rolesOf(form);
    if (chosen.length === 0) {
      setNotice({ tone: 'error', text: texts.noRoles });
      return;
    }
    const invited = await run(
      () => inviteStaffUser({ email, fullName, roles: chosen }),
      fill(texts.invitingTo, { email }),
      (account) =>
        fill(texts.invited, {
          name: account.fullName,
          email: account.email,
          roles: rolesOfAccount(account),
        })
    );
    if (invited) form.reset();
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
      {accounts === null ? (
        <output className="block">{texts.loading}</output>
      ) : (
        <StaffTable
          texts={texts}
          accounts={accounts}
          rolesOf={rolesOfAccount}
          grantable={grantable}
          busy={busy}
          onChange={change}
          onResend={resend}
        />
      )}
      <form
        onSubmit={(event) => void invite(event)}
        aria-busy={busy}
        className="flex max-w-xl flex-col gap-3"
      >
        <h2 className="text-lg font-semibold">{texts.new}</h2>
        <p className="text-sm">{texts.explain}</p>
        <Field
          id="staff-fullName"
          label={texts.name}
          description={texts.fields.name.description}
          example={texts.fields.name.example}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              name="fullName"
              required
              minLength={2}
              maxLength={150}
              autoComplete="off"
              className={FIELD}
            />
          )}
        </Field>
        <Field
          id="staff-email"
          label={texts.email}
          description={texts.fields.email.description}
          example={texts.fields.email.example}
          exampleLabel={texts.exampleLabel}
        >
          {(control) => (
            <input
              {...control}
              name="email"
              type="email"
              required
              maxLength={255}
              autoComplete="off"
              className={FIELD}
            />
          )}
        </Field>
        <RoleChoices legend={texts.rolesField} roles={grantable} chosen={[]} />
        <button
          type="submit"
          disabled={busy}
          className="tap-target self-start rounded-lg bg-petroleo px-5 font-semibold text-marfil disabled:opacity-60"
        >
          {busy ? texts.inviting : texts.invite}
        </button>
      </form>
    </section>
  );
}

/** A group of checkboxes, one for each role that may be given; `chosen` are the ones already held. */
function RoleChoices({
  legend,
  roles,
  chosen,
}: Readonly<{
  legend: string;
  roles: readonly RoleView[];
  chosen: readonly string[];
}>) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="font-medium">{legend}</legend>
      {roles.map((role) => (
        <label key={role.id} className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            name="roles"
            value={role.id}
            defaultChecked={chosen.includes(role.id)}
            className="size-5 accent-petroleo"
          />
          {role.name}
        </label>
      ))}
    </fieldset>
  );
}

/** The accounts: the owner without controls, each of the others with its actions. */
function StaffTable({
  texts,
  accounts,
  rolesOf: rolesNamed,
  grantable,
  busy,
  onChange,
  onResend,
}: Readonly<{
  texts: UsersTexts;
  accounts: AdminUser[];
  rolesOf: (account: AdminUser) => string;
  grantable: readonly RoleView[];
  busy: boolean;
  onChange: (account: AdminUser, change: StaffChange) => Promise<boolean>;
  onResend: (account: AdminUser) => void;
}>) {
  const [editing, setEditing] = useState<string | null>(null);

  async function saveRoles(
    event: SubmitEvent<HTMLFormElement>,
    account: AdminUser
  ) {
    event.preventDefault();
    const chosen = rolesOf(event.currentTarget);
    if (chosen.length === 0) return;
    if (await onChange(account, { roles: chosen })) setEditing(null);
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{texts.caption}</caption>
        <thead>
          <tr>
            <th scope="col">{texts.name}</th>
            <th scope="col">{texts.email}</th>
            <th scope="col">{texts.roles}</th>
            <th scope="col">{texts.status}</th>
            <th scope="col">{texts.twoStep}</th>
            <th scope="col">{texts.actions}</th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((account) => {
            const owner = account.roles.includes('owner');
            // Each control names its account: several rows carry the same two actions.
            const toggle = account.isActive ? texts.deactivate : texts.activate;
            const held = account.roles.filter((role) => role !== 'customer');
            return (
              <tr key={account.id}>
                <td>{account.fullName}</td>
                <td>{account.email}</td>
                <td>{rolesNamed(account)}</td>
                <td>{account.isActive ? texts.active : texts.inactive}</td>
                <td>
                  {account.totpEnabled ? texts.twoStepOn : texts.twoStepOff}
                </td>
                {owner ? (
                  <td>{texts.protected}</td>
                ) : (
                  <td className="flex flex-col gap-2">
                    <span className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`${toggle}: ${account.fullName}`}
                        onClick={() =>
                          void onChange(account, {
                            isActive: !account.isActive,
                          })
                        }
                        className="tap-target underline"
                      >
                        {toggle}
                      </button>
                      {account.isActive && !account.totpEnabled && (
                        <button
                          type="button"
                          disabled={busy}
                          aria-label={`${texts.resend}: ${account.fullName}`}
                          onClick={() => onResend(account)}
                          className="tap-target underline"
                        >
                          {texts.resend}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`${texts.changeRoles}: ${account.fullName}`}
                        onClick={() => setEditing(account.id)}
                        className="tap-target underline"
                      >
                        {texts.changeRoles}
                      </button>
                    </span>
                    {editing === account.id && (
                      <form
                        onSubmit={(event) => void saveRoles(event, account)}
                        className="flex flex-col gap-2"
                      >
                        <RoleChoices
                          legend={fill(texts.rolesLegend, {
                            name: account.fullName,
                          })}
                          roles={grantable}
                          chosen={held}
                        />
                        <span className="flex gap-3">
                          <button
                            type="submit"
                            disabled={busy}
                            className="tap-target underline"
                          >
                            {texts.saveRoles}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(null)}
                            className="tap-target underline"
                          >
                            {texts.cancel}
                          </button>
                        </span>
                      </form>
                    )}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
