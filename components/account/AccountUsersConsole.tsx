'use client';

import { Power, Save, Send, Store, UserCog, UserPlus, X } from 'lucide-react';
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
import { DataTable, useLocalSearch } from '../ui/DataTable';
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
import { ConsoleTabs } from './consoleParts';
import { Button } from '../ui/Button';
import { type ReachedStores, useReachedStores } from './StorePicker';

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

/** The stores ticked in a form. */
function storesOf(form: HTMLFormElement): number[] {
  return Array.from(
    form.querySelectorAll<HTMLInputElement>('input[name="stores"]:checked'),
    (box) => Number(box.value)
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
      <ConsoleTabs
        label={texts.tabs.label}
        prefix="users"
        tabs={tabs.map(
          (name) =>
            [
              name,
              name === 'recovery' ? texts.recovery.tab : texts.tabs[name],
            ] as const
        )}
        open={tab}
        onOpen={setTab}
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
      </ConsoleTabs>
    </div>
  );
}

/** A change of one account from its row: switch it on or off, or replace its roles or its stores. */
type StaffChange = {
  isActive?: boolean;
  roles?: string[];
  locationIds?: number[];
};

/**
 * The staff tab: it lists the staff the session may see (the owner protected: no control changes
 * it, T2.1), brings a person in by e-mail with its roles (the API mails a 24-hour invitation; no
 * password is ever typed or shown here, T2.4), resends the invitation of someone who has not
 * finished joining (FC 100 O1) and switches an account on or off or changes its roles. With several
 * stores it also says in which ones the person works (FC 131); with one there is nothing to choose
 * and the API gives it. Every write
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
  const { stores } = useReachedStores();
  // FC 103 T1.3: the form waits for the first read, so the list arriving never pushes it down.
  const [settled, setSettled] = useState(false);
  const close = useCallback(() => setNotice(null), []);

  const load = useCallback(async () => {
    const people = await listStaffUsers();
    setSettled(true);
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

  /** Switches an account on or off, or replaces its roles or stores, and names it when done. */
  function change(account: AdminUser, update: StaffChange) {
    const name = account.fullName;
    return run(
      () => updateStaffUser(account.id, update),
      fill(texts.saving, { name }),
      (after) => {
        if (update.roles) {
          return fill(texts.rolesSaved, { name, roles: rolesOfAccount(after) });
        }
        if (update.locationIds) return fill(texts.storesSaved, { name });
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
    const locationIds = storesOf(form);
    if (stores.length > 1 && locationIds.length === 0) {
      setNotice({ tone: 'error', text: texts.noStores });
      return;
    }
    const invited = await run(
      () =>
        inviteStaffUser({
          email,
          fullName,
          roles: chosen,
          ...(locationIds.length === 0 ? {} : { locationIds }),
        }),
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
          stores={stores}
          busy={busy}
          onChange={change}
          onMissing={(text) => setNotice({ tone: 'error', text })}
          onResend={resend}
        />
      )}
      {settled && (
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
          <Choices name="roles" legend={texts.rolesField} options={grantable} />
          {stores.length > 1 && (
            <Choices
              name="stores"
              legend={texts.storesField}
              hint={texts.storesHint}
              options={stores}
            />
          )}
          <Button
            icon={UserPlus}
            type="submit"
            disabled={busy}
            variant="primary"
            className="self-start"
          >
            {busy ? texts.inviting : texts.invite}
          </Button>
        </form>
      )}
    </section>
  );
}

/** A group of checkboxes, one for each role or store that may be given; `chosen` are those held. */
function Choices<Id extends string | number>({
  name,
  legend,
  hint,
  options,
  chosen = [],
}: Readonly<{
  name: 'roles' | 'stores';
  legend: string;
  hint?: string;
  options: readonly { id: Id; name: string }[];
  chosen?: readonly Id[];
}>) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="font-medium">{legend}</legend>
      {hint && <p className="text-sm">{hint}</p>}
      {options.map((option) => (
        <label key={option.id} className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            name={name}
            value={option.id}
            defaultChecked={chosen.includes(option.id)}
            className="size-5 accent-petroleo"
          />
          {option.name}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * The form under a row that replaces the roles or the stores of an account. It starts from the ones
 * held; saving with none is refused here, as the API would. A store that is switched off cannot be
 * given again, so the form says beforehand that saving takes it away (FC 131).
 */
function EditForm({
  texts,
  account,
  kind,
  grantable,
  stores,
  busy,
  onChange,
  onMissing,
  onClose,
}: Readonly<{
  texts: UsersTexts;
  account: AdminUser;
  kind: 'roles' | 'stores';
  grantable: readonly RoleView[];
  stores: ReachedStores['stores'];
  busy: boolean;
  onChange: (account: AdminUser, change: StaffChange) => Promise<boolean>;
  onMissing: (text: string) => void;
  onClose: () => void;
}>) {
  const name = { name: account.fullName };
  const works = account.locationIds ?? [];
  const losesOne = works.some((id) => stores.every((store) => store.id !== id));

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const change =
      kind === 'roles'
        ? { roles: rolesOf(form) }
        : { locationIds: storesOf(form) };
    if (Object.values(change).some((given) => given.length === 0)) {
      onMissing(kind === 'roles' ? texts.noRoles : texts.noStores);
      return;
    }
    if (await onChange(account, change)) onClose();
  }

  return (
    <form
      onSubmit={(event) => void save(event)}
      className="flex flex-col gap-2"
    >
      {kind === 'roles' ? (
        <Choices
          name="roles"
          legend={fill(texts.rolesLegend, name)}
          options={grantable}
          chosen={account.roles}
        />
      ) : (
        <Choices
          name="stores"
          legend={fill(texts.storesLegend, name)}
          options={stores}
          chosen={works}
        />
      )}
      {kind === 'stores' && losesOne && (
        <p className="rounded-xl border-2 border-amber-700 bg-amber-50 p-4">
          {texts.storesOff}
        </p>
      )}
      <span className="flex gap-3">
        <Button icon={Save} type="submit" disabled={busy} variant="link">
          {kind === 'roles' ? texts.saveRoles : texts.saveStores}
        </Button>
        <Button icon={X} type="button" onClick={onClose} variant="link">
          {texts.cancel}
        </Button>
      </span>
    </form>
  );
}

/** The accounts: the owner without controls, each of the others with its actions. */
function StaffTable({
  texts,
  accounts,
  rolesOf: rolesNamed,
  grantable,
  stores,
  busy,
  onChange,
  onMissing,
  onResend,
}: Readonly<{
  texts: UsersTexts;
  accounts: AdminUser[];
  rolesOf: (account: AdminUser) => string;
  grantable: readonly RoleView[];
  stores: ReachedStores['stores'];
  busy: boolean;
  onChange: (account: AdminUser, change: StaffChange) => Promise<boolean>;
  onMissing: (text: string) => void;
  onResend: (account: AdminUser) => void;
}>) {
  const [editing, setEditing] = useState<{
    id: string;
    kind: 'roles' | 'stores';
  } | null>(null);
  const search = useLocalSearch(texts.search);

  return (
    <DataTable
      stackBelow="lg"
      caption={texts.caption}
      search={search}
      rowHeader
      columns={[
        texts.name,
        texts.email,
        texts.roles,
        texts.status,
        texts.twoStep,
        texts.actions,
      ]}
      rows={accounts.map((account) => {
        const owner = account.roles.includes('owner');
        // Each control names its account: several rows carry the same two actions.
        const toggle = account.isActive ? texts.deactivate : texts.activate;
        // An administrator reaches every store, and without knowing the ones held nothing is replaced.
        const choosesStores =
          stores.length > 1 &&
          account.locationIds !== undefined &&
          !account.roles.includes('admin');
        return {
          key: account.id,
          cells: [
            account.fullName,
            account.email,
            rolesNamed(account),
            account.isActive ? texts.active : texts.inactive,
            account.totpEnabled ? texts.twoStepOn : texts.twoStepOff,
            owner ? (
              texts.protected
            ) : (
              <span key="actions" className="flex flex-col gap-2">
                <span className="flex flex-wrap gap-3">
                  <Button
                    icon={Power}
                    type="button"
                    disabled={busy}
                    aria-label={`${toggle}: ${account.fullName}`}
                    onClick={() =>
                      void onChange(account, {
                        isActive: !account.isActive,
                      })
                    }
                    variant="link"
                  >
                    {toggle}
                  </Button>
                  {account.isActive && !account.totpEnabled && (
                    <Button
                      icon={Send}
                      type="button"
                      disabled={busy}
                      aria-label={`${texts.resend}: ${account.fullName}`}
                      onClick={() => onResend(account)}
                      variant="link"
                    >
                      {texts.resend}
                    </Button>
                  )}
                  <Button
                    icon={UserCog}
                    type="button"
                    disabled={busy}
                    aria-label={`${texts.changeRoles}: ${account.fullName}`}
                    onClick={() =>
                      setEditing({ id: account.id, kind: 'roles' })
                    }
                    variant="link"
                  >
                    {texts.changeRoles}
                  </Button>
                  {choosesStores && (
                    <Button
                      icon={Store}
                      type="button"
                      disabled={busy}
                      aria-label={`${texts.changeStores}: ${account.fullName}`}
                      onClick={() =>
                        setEditing({ id: account.id, kind: 'stores' })
                      }
                      variant="link"
                    >
                      {texts.changeStores}
                    </Button>
                  )}
                </span>
                {editing?.id === account.id && (
                  <EditForm
                    key={editing.kind}
                    texts={texts}
                    account={account}
                    kind={editing.kind}
                    grantable={grantable}
                    stores={stores}
                    busy={busy}
                    onChange={onChange}
                    onMissing={onMissing}
                    onClose={() => setEditing(null)}
                  />
                )}
              </span>
            ),
          ],
        };
      })}
    />
  );
}
