import { useCallback, useEffect, useState } from 'react';
import {
  approveLicense,
  changeClientUserRole,
  createClientUser,
  downloadClientBackup,
  getClient,
  getClientBackup,
  getClientSettings,
  getHealth,
  getPrinting,
  setClientSetting,
  listClients,
  listClientUsers,
  listLicenses,
  login,
  restoreClientBackup,
  revokeLicense,
  setPosLimits,
  suspendLicense,
  toApiError,
  triggerClientBackup,
  verifyMfa,
  type ApiError,
  type ClientBackup,
  type ClientHealth,
  type ClientRole,
  type ClientSetting,
  type ClientUser,
  type ClientView,
  type LicenseView,
  type PrintSettingsSection,
} from './api';
import { clearSession, readSession, writeSession, type AdminSession } from './session';
import { PrintLayoutEditor } from './print-layout';
import { useLocale } from '@packages/ui-components';

type Tab = 'clients' | 'licenses';

export default function App() {
  const [session, setSession] = useState<AdminSession | null>(() => readSession());

  const signOut = useCallback(() => {
    clearSession();
    setSession(null);
  }, []);

  if (!session) return <SignIn onSignedIn={setSession} />;

  return <Panel session={session} onSignOut={signOut} />;
}

// ─── Sign in (password, then mandatory TOTP) ─────────────────────────────────

function SignIn({ onSignedIn }: { onSignedIn: (session: AdminSession) => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  const submitPassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await login(email, password);
      setChallengeToken(result.challengeToken);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!challengeToken) return;
    setBusy(true);
    setError(null);
    try {
      const result = await verifyMfa(challengeToken, code);
      const session: AdminSession = { accessToken: result.accessToken, admin: result.admin };
      writeSession(session);
      onSignedIn(session);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="centered">
      <form className="card narrow" onSubmit={challengeToken ? submitCode : submitPassword}>
        <h1>Master panel</h1>
        <p className="muted">
          Vendor access only. This is a separate sign-in from any client account, and a client
          token is refused here.
        </p>

        {challengeToken ? (
          <>
            <label htmlFor="code">Authenticator code</label>
            <input
              id="code"
              value={code}
              onChange={(event) => setCode(event.target.value)}
              inputMode="numeric"
              maxLength={6}
              autoFocus
              placeholder="123456"
            />
          </>
        ) : (
          <>
            <label htmlFor="email">Email</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoFocus
            />
            <label htmlFor="password">Password</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </>
        )}

        {error && (
          <p className="error">
            {error.message} <code>{error.code}</code>
          </p>
        )}

        <button type="submit" disabled={busy || (challengeToken ? code.length < 6 : !email || !password)}>
          {busy ? 'Working…' : challengeToken ? 'Verify' : 'Continue'}
        </button>
      </form>
    </main>
  );
}

// ─── Panel ───────────────────────────────────────────────────────────────────

/**
 * The language switch: one control, the product's two languages.
 *
 * It writes through the provider, which keeps the choice in the browser, so the
 * panel and the till agree on the language the operator works in.
 */
function LanguageSwitch(): JSX.Element {
  const { locale, setLocale, t } = useLocale();
  return (
    <div className="lang-switch" role="group" aria-label={t('admin.language')}>
      <button
        type="button"
        className={locale === 'ar' ? 'tab active' : 'tab'}
        aria-pressed={locale === 'ar'}
        onClick={() => setLocale('ar')}
      >
        {t('admin.language.ar')}
      </button>
      <button
        type="button"
        className={locale === 'en' ? 'tab active' : 'tab'}
        aria-pressed={locale === 'en'}
        onClick={() => setLocale('en')}
      >
        {t('admin.language.en')}
      </button>
    </div>
  );
}

function Panel({ session, onSignOut }: { session: AdminSession; onSignOut: () => void }) {
  const { t } = useLocale();
  const [tab, setTab] = useState<Tab>('licenses');
  const [selected, setSelected] = useState<string | null>(null);

  return (
    <div className="shell">
      <header className="topbar">
        <strong>{t('admin.panel.title')}</strong>
        <nav>
          <button className={tab === 'licenses' ? 'tab active' : 'tab'} onClick={() => setTab('licenses')}>
            {t('admin.tab.licences')}
          </button>
          <button className={tab === 'clients' ? 'tab active' : 'tab'} onClick={() => setTab('clients')}>
            {t('admin.tab.clients')}
          </button>
        </nav>
        <LanguageSwitch />
        <span className="muted">{session.admin.email}</span>
        <button className="ghost" onClick={onSignOut}>
          {t('admin.signOut')}
        </button>
      </header>

      <main className="content">
        {tab === 'licenses' ? (
          <LicenceQueue onOpenClient={(companyId) => { setSelected(companyId); setTab('clients'); }} />
        ) : selected ? (
          <ClientDetail companyId={selected} onBack={() => setSelected(null)} />
        ) : (
          <ClientList onSelect={setSelected} />
        )}
      </main>
    </div>
  );
}

function ClientList({ onSelect }: { onSelect: (companyId: string) => void }) {
  const [clients, setClients] = useState<ClientView[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<ApiError | null>(null);

  useEffect(() => {
    let cancelled = false;
    listClients(search)
      .then((rows) => {
        if (!cancelled) setClients(rows);
      })
      .catch((caught) => {
        if (!cancelled) setError(toApiError(caught));
      });
    return () => {
      cancelled = true;
    };
  }, [search]);

  return (
    <section>
      <div className="row">
        <h2>Clients</h2>
        <input
          placeholder="Search by name"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>
      {error && <p className="error">{error.message}</p>}
      <table>
        <thead>
          <tr>
            <th>Client</th>
            <th>Status</th>
            <th>Entitlement</th>
            <th>POS</th>
            <th>Provisioning</th>
          </tr>
        </thead>
        <tbody>
          {clients.map((client) => (
            <tr key={client.companyId} onClick={() => onSelect(client.companyId)}>
              <td>
                <strong>{client.name}</strong>
                <div className="muted small">{client.tenant.slug ?? 'no tenant slug'}</div>
              </td>
              <td>
                <span className={`badge ${client.subscription.status}`}>{client.subscription.status}</span>
              </td>
              <td>{client.subscription.entitlement}</td>
              <td>
                {client.posTerminals.registered}/{client.posTerminals.effectivePosTerminals}
              </td>
              <td>
                {client.tenant.provisioningComplete ? (
                  <span className="ok">complete</span>
                ) : (
                  <span className="warn">incomplete</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {clients.length === 0 && <p className="muted">No clients yet.</p>}
    </section>
  );
}

function ClientDetail({ companyId, onBack }: { companyId: string; onBack: () => void }) {
  const [client, setClient] = useState<ClientView | null>(null);
  const [printing, setPrinting] = useState<PrintSettingsSection | null>(null);
  const [health, setHealth] = useState<ClientHealth | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editingLayout, setEditingLayout] = useState(false);

  const reload = useCallback(async () => {
    try {
      const [loaded, printingSection, healthView] = await Promise.all([
        getClient(companyId),
        getPrinting(companyId),
        getHealth(companyId),
      ]);
      setClient(loaded);
      setPrinting(printingSection);
      setHealth(healthView);
      setError(null);
    } catch (caught) {
      setError(toApiError(caught));
    }
  }, [companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  if (error) return <p className="error">{error.message}</p>;
  if (!client) return <p className="muted">Loading…</p>;

  return (
    <section>
      <div className="row">
        <button className="ghost" onClick={onBack}>
          ← Clients
        </button>
        <h2>{client.name}</h2>
      </div>

      <div className="grid">
        <div className="card">
          <h3>Licence</h3>
          <p>
            Status <strong>{client.subscription.status}</strong> · entitlement{' '}
            <strong>{client.subscription.entitlement}</strong>
          </p>
          <p className="muted small">
            Plan {client.subscription.planName ?? '—'} · trial ends{' '}
            {client.subscription.trialEndsAt ?? '—'}
          </p>
          <p className="muted small">
            Licence key {client.licenseKey.present ? 'present' : 'absent'}
            {client.licenseKey.withinGracePeriod ? ' · in grace period' : ''}
          </p>
        </div>

        <PosLimitsCard client={client} onSaved={(message) => { setNotice(message); void reload(); }} />

        <UsersCard companyId={client.companyId} />

        <SettingsCard
          companyId={client.companyId}
          onSaved={(message) => {
            setNotice(message);
            void reload();
          }}
        />

        <div className="card">
          <h3>Printing</h3>
          {printing ? (
            printing.status === 'pending-print-lane' ? (
              <p className="muted">
                Not configurable yet: the print lane owns this shape and has not reported it.
                Nothing is guessed here.
              </p>
            ) : (
              printing.fields.map((field) => (
                <p key={field.key}>
                  {field.label}: <code>{String(printing.values?.[field.key] ?? '—')}</code>
                </p>
              ))
            )
          ) : (
            <p className="muted">Loading…</p>
          )}
        </div>

        <div className="card">
          <h3>Invoice layout</h3>
          <p className="muted small">
            The words, the lines and the sizes this client prints. Edited here for this client
            only; the same layout can be edited on the client's own machine as a file.
          </p>
          <button className="ghost" onClick={() => setEditingLayout((open) => !open)}>
            {editingLayout ? 'Close the layout editor' : 'Edit the invoice layout'}
          </button>
        </div>

        <div className="card">
          <h3>Health</h3>
          {health ? (
            <>
              <p>
                {health.reachable ? <span className="ok">reachable</span> : <span className="warn">not seen recently</span>}
              </p>
              <p className="muted small">Last seen {health.lastSeenAt ?? 'never'}</p>
              <p className="muted small">Last sync {health.lastSyncedAt ?? 'never'}</p>
              <p className="muted small">
                Version {health.version ?? 'unreported'} · {health.activeTerminals} terminals
              </p>
              <p className="muted small">Read-only: nothing here can change the client's data.</p>
            </>
          ) : (
            <p className="muted">Loading…</p>
          )}
        </div>

        <ClientBackupCard companyId={companyId} clientName={client.name} onNotice={setNotice} />
      </div>

      {editingLayout && (
        <section className="card">
          <PrintLayoutEditor
            companyId={companyId}
            onSaved={(message) => {
              setNotice(message);
              void reload();
            }}
          />
        </section>
      )}

      {notice && <p className="ok">{notice}</p>}
    </section>
  );
}

function ClientBackupCard({
  companyId,
  clientName,
  onNotice,
}: {
  companyId: string;
  clientName: string;
  onNotice: (message: string) => void;
}) {
  const [backup, setBackup] = useState<ClientBackup | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState('');
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [generation, setGeneration] = useState<'current' | 'previous'>('current');

  const load = useCallback(async () => {
    try {
      setBackup(await getClientBackup(companyId));
      setError(null);
    } catch (caught) {
      setError(toApiError(caught));
    }
  }, [companyId]);

  useEffect(() => {
    void load();
  }, [load]);

  const withReason = async (action: () => Promise<string>) => {
    if (!reason.trim()) {
      setError({ code: 'REASON_REQUIRED', message: 'Write a reason first: it is recorded against your account.' });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onNotice(await action());
      await load();
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  const handleBackUpNow = () =>
    withReason(async () => {
      const run = await triggerClientBackup(companyId, reason.trim());
      return run.ok
        ? `Backup written: ${(run.rowCount ?? 0).toLocaleString()} rows.`
        : `The backup did not finish: ${run.error ?? 'unknown error'}`;
    });

  const handleDownload = () => {
    setError(null);
    void downloadClientBackup(companyId, `backup-${clientName.replace(/[^\w.-]+/g, '-')}.posbak`).catch(
      (caught) => setError(toApiError(caught)),
    );
  };

  const handleRestore = () =>
    withReason(async () => {
      const result = await restoreClientBackup(companyId, {
        reason: reason.trim(),
        confirmCompanyId: confirmId.trim(),
        generation,
      });
      setRestoreOpen(false);
      setConfirmId('');
      return `Restored ${result.restoredRows.toLocaleString()} rows from the ${result.generation} backup written ${new Date(result.createdAt).toLocaleString()}.`;
    });

  const header = backup?.file.header ?? null;

  return (
    <div className="card">
      <h3>Backup</h3>
      {error && <p className="error">{error.message}</p>}
      {!backup ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          {backup.file.exists && header ? (
            <>
              <p>
                Written <strong>{new Date(header.createdAt).toLocaleString()}</strong>
                {backup.file.damaged ? <span className="error"> · damaged</span> : null}
              </p>
              <p className="muted small">
                {header.rowCount.toLocaleString()} rows · {(backup.file.sizeBytes / 1024).toFixed(0)} KB · because of{' '}
                {header.trigger}
              </p>
            </>
          ) : (
            <p className="muted">No backup on the server yet.</p>
          )}
          {backup.lastRun && !backup.lastRun.ok && (
            <p className="warn small">Last attempt failed: {backup.lastRun.error ?? 'unknown error'}</p>
          )}
          <p className="muted small">
            This is the copy of the client&apos;s data held on the server: what has synced. It is not the shop&apos;s
            own disk, which holds everything including rows that have not synced yet.
          </p>
          <p className="muted small">
            Previous generation:{' '}
            {backup.previous.exists && backup.previous.header
              ? `${new Date(backup.previous.header.createdAt).toLocaleString()} · ${backup.previous.header.rowCount.toLocaleString()} rows`
              : 'none yet'}
          </p>
          <p className="muted small">Daily at {backup.settings.dailyAt}</p>

          <label htmlFor="backup-reason">Reason (recorded)</label>
          <input
            id="backup-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="Why this action is being taken"
          />

          <div className="row" style={{ marginTop: 8 }}>
            <button className="ghost" disabled={busy} onClick={handleBackUpNow}>
              Back up now
            </button>
            <button className="ghost" disabled={busy || !backup.file.exists} onClick={handleDownload}>
              Download
            </button>
            <button
              className="danger"
              disabled={busy || !backup.file.exists || backup.file.damaged}
              onClick={() => setRestoreOpen(true)}
            >
              Restore…
            </button>
          </div>

          {restoreOpen && (
            <div>
              <p className="warn small">
                This replaces {clientName}&apos;s live data on the server with the backup. Type the client id to
                confirm.
              </p>
              <label htmlFor="backup-generation">Which generation</label>
              <select
                id="backup-generation"
                value={generation}
                onChange={(event) => setGeneration(event.target.value as 'current' | 'previous')}
              >
                <option value="current">Current</option>
                <option value="previous">Previous</option>
              </select>
              <label htmlFor="backup-confirm-id">Client id</label>
              <input
                id="backup-confirm-id"
                value={confirmId}
                onChange={(event) => setConfirmId(event.target.value)}
                placeholder={companyId}
                dir="ltr"
              />
              <div className="row" style={{ marginTop: 8 }}>
                <button
                  className="danger"
                  disabled={busy || confirmId.trim() !== companyId}
                  onClick={handleRestore}
                >
                  {busy ? 'Restoring…' : 'Restore this client'}
                </button>
                <button className="ghost" onClick={() => setRestoreOpen(false)}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

function PosLimitsCard({ client, onSaved }: { client: ClientView; onSaved: (message: string) => void }) {
  const [allowed, setAllowed] = useState(String(client.posTerminals.allowedPosTerminals));
  const [multiple, setMultiple] = useState(client.posTerminals.allowMultiplePos);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setAllowed(String(client.posTerminals.allowedPosTerminals));
    setMultiple(client.posTerminals.allowMultiplePos);
  }, [client.posTerminals.allowedPosTerminals, client.posTerminals.allowMultiplePos]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await setPosLimits(client.companyId, {
        allowedPosTerminals: Number(allowed),
        allowMultiplePos: multiple,
        reason,
      });
      setReason('');
      onSaved(
        result.changed
          ? `Point-of-sale limit saved: ${result.posTerminals.effectivePosTerminals} terminal(s).`
          : 'No change.',
      );
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="card" onSubmit={save}>
      <h3>Points of sale</h3>
      <p className="muted small">
        {client.posTerminals.registered} registered · {client.posTerminals.effectivePosTerminals}{' '}
        permitted · source: {client.posTerminals.source}
      </p>
      <label htmlFor="allowed">Allowed terminals</label>
      <input
        id="allowed"
        type="number"
        min={1}
        value={allowed}
        onChange={(event) => setAllowed(event.target.value)}
      />
      <label className="checkbox">
        <input type="checkbox" checked={multiple} onChange={(event) => setMultiple(event.target.checked)} />
        May run more than one point of sale
      </label>
      <label htmlFor="reason">Reason (required, audited)</label>
      <input id="reason" value={reason} onChange={(event) => setReason(event.target.value)} />
      {error && (
        <p className="error">
          {error.message} <code>{error.code}</code>
        </p>
      )}
      <button type="submit" disabled={busy || reason.trim().length === 0 || Number(allowed) < 1}>
        {busy ? 'Saving…' : 'Save limit'}
      </button>
    </form>
  );
}

/**
 * Features and settings for one client.
 *
 * A gated feature is a permission the platform grants per client. Granting it
 * does not switch it on for them — the owner does that — so the switch here
 * says "allowed", and the client's own value is shown separately. That
 * separation is the whole point: the commercial decision stays with the
 * vendor and the shop's decision stays with the shop.
 */
function SettingsCard({
  companyId,
  onSaved,
}: {
  companyId: string;
  onSaved: (message: string) => void;
}) {
  const [settings, setSettings] = useState<ClientSetting[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setSettings(await getClientSettings(companyId));
      setError(null);
    } catch (caught) {
      setError(toApiError(caught));
    }
  }, [companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const change = async (setting: ClientSetting, next: boolean) => {
    const reason = window.prompt(
      setting.platformGate
        ? `Why is "${setting.label}" being ${next ? 'allowed' : 'withdrawn'} for this client?`
        : `Why is "${setting.label}" being changed?`,
    );
    if (!reason) return;

    setBusyKey(setting.key);
    try {
      await setClientSetting(companyId, { key: setting.key, value: next, reason });
      await reload();
      onSaved(
        setting.platformGate
          ? `${setting.label}: ${next ? 'allowed' : 'withdrawn'} for this client.`
          : `${setting.label} set to ${next ? 'on' : 'off'}.`,
      );
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="card settings">
      <h3>Features and settings</h3>
      {error && <p className="error">{error.message}</p>}
      {settings.length === 0 && <p className="muted">Loading…</p>}
      {settings.map((setting) => {
        const granted = setting.platformGate ? !setting.blockedByPlatform : true;
        const switchValue = setting.platformGate ? granted : setting.value === true;
        return (
          <div key={setting.key} className="setting-row">
            <div>
              <strong>{setting.label}</strong>
              <p className="muted small">{setting.description}</p>
              <p className="muted small">
                {setting.platformGate ? (
                  granted ? (
                    <span className="ok">allowed for this client</span>
                  ) : (
                    <span className="warn">not allowed — the client cannot turn it on</span>
                  )
                ) : (
                  <>
                    value: {String(setting.value)} · from {setting.source}
                  </>
                )}
              </p>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={switchValue}
                disabled={busyKey === setting.key}
                onChange={(event) => void change(setting, event.target.checked)}
              />
              <span>{setting.platformGate ? 'Allowed' : 'On'}</span>
            </label>
          </div>
        );
      })}
    </div>
  );
}

/**
 * What the product calls its roles.
 *
 * The catalogue is the client's own, read from the tenant; nothing here invents
 * a role. `Company Administrator` is the product's name for what the owner calls
 * an admin or a head cashier — one role, one set of permissions — so it is shown
 * with both names rather than given a second row.
 */
function roleLabel(name: string): string {
  if (name === 'Company Administrator') return 'Admin (head cashier)';
  if (name === 'Owner') return 'Owner';
  if (name === 'Cashier') return 'Cashier';
  return name;
}

const ROLE_ORDER = ['Owner', 'Company Administrator', 'Cashier'];

function sortRoles(roles: ClientRole[]): ClientRole[] {
  return [...roles].sort((a, b) => {
    const ai = ROLE_ORDER.indexOf(a.name);
    const bi = ROLE_ORDER.indexOf(b.name);
    if (ai === -1 && bi === -1) return a.name.localeCompare(b.name);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });
}

/**
 * The client's users, and what each of them is.
 *
 * A user always has a role: it is chosen when the user is created and can be
 * changed afterwards without recreating the person. Changing it replaces the
 * assignment, so a demotion demotes.
 */
function UsersCard({ companyId }: { companyId: string }) {
  const [users, setUsers] = useState<ClientUser[]>([]);
  const [roles, setRoles] = useState<ClientRole[]>([]);
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', roleId: '' });

  const reload = useCallback(async () => {
    try {
      const loaded = await listClientUsers(companyId);
      setUsers(loaded.users);
      setRoles(sortRoles(loaded.roles));
      setError(null);
    } catch (caught) {
      setError(toApiError(caught));
    }
  }, [companyId]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const changeRole = async (user: ClientUser, roleId: string) => {
    const role = roles.find((candidate) => candidate.id === roleId);
    const reason = window.prompt(
      `Why is ${user.name} becoming ${role ? roleLabel(role.name) : 'this role'}?`,
    );
    if (!reason) return;

    setBusy(true);
    try {
      await changeClientUserRole(companyId, user.id, { roleId, reason });
      await reload();
      setNotice(`${user.name} is now ${role ? roleLabel(role.name) : 'updated'}.`);
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const role = roles.find((candidate) => candidate.id === form.roleId);
    const reason = window.prompt(
      `Why is ${form.name || 'this user'} being added as ${role ? roleLabel(role.name) : 'a user'}?`,
    );
    if (!reason) return;

    setBusy(true);
    try {
      await createClientUser(companyId, { ...form, reason });
      setForm({ name: '', email: '', phone: '', password: '', roleId: '' });
      setAdding(false);
      await reload();
      setNotice('User added.');
    } catch (caught) {
      setError(toApiError(caught));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card settings">
      <div className="row">
        <h3>Users</h3>
        <button className="ghost" onClick={() => setAdding((value) => !value)}>
          {adding ? 'Cancel' : 'Add user'}
        </button>
      </div>

      {error && (
        <p className="error">
          {error.message} <code>{error.code}</code>
        </p>
      )}
      {notice && <p className="ok">{notice}</p>}

      {users.length === 0 && <p className="muted">No users yet.</p>}

      {users.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>User</th>
              <th>Role</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td>
                  <strong>{user.name}</strong>
                  <div className="muted small">{user.email}</div>
                </td>
                <td>
                  <select
                    value={user.roleIds[0] ?? ''}
                    disabled={busy}
                    onChange={(event) => void changeRole(user, event.target.value)}
                  >
                    {roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {roleLabel(role.name)}
                      </option>
                    ))}
                  </select>
                </td>
                <td>{user.isActive ? <span className="ok">active</span> : <span className="warn">inactive</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {adding && (
        <form onSubmit={submit} style={{ marginBlockStart: '12px' }}>
          <div className="user-form">
            <div>
              <label htmlFor="user-name">Name</label>
              <input
                id="user-name"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
              />
            </div>
            <div>
              <label htmlFor="user-email">Email</label>
              <input
                id="user-email"
                type="email"
                value={form.email}
                onChange={(event) => setForm({ ...form, email: event.target.value })}
              />
            </div>
            <div>
              <label htmlFor="user-phone">Phone (optional)</label>
              <input
                id="user-phone"
                value={form.phone}
                onChange={(event) => setForm({ ...form, phone: event.target.value })}
              />
            </div>
            <div>
              <label htmlFor="user-password">Initial password</label>
              <input
                id="user-password"
                type="password"
                value={form.password}
                onChange={(event) => setForm({ ...form, password: event.target.value })}
              />
            </div>
            <div>
              <label htmlFor="user-role">What is this user?</label>
              <select
                id="user-role"
                value={form.roleId}
                onChange={(event) => setForm({ ...form, roleId: event.target.value })}
              >
                <option value="">Choose a role…</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {roleLabel(role.name)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <button
            type="submit"
            disabled={
              busy ||
              !form.name.trim() ||
              !form.email.trim() ||
              form.password.length < 8 ||
              !form.roleId
            }
          >
            Add user
          </button>
        </form>
      )}
    </div>
  );
}

function LicenceQueue({ onOpenClient }: { onOpenClient: (companyId: string) => void }) {
  const [licenses, setLicenses] = useState<LicenseView[]>([]);
  const [status, setStatus] = useState('pending');
  const [error, setError] = useState<ApiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setLicenses(await listLicenses(status || undefined));
      setError(null);
    } catch (caught) {
      setError(toApiError(caught));
    }
  }, [status]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const act = async (action: () => Promise<LicenseView>, message: string) => {
    try {
      await action();
      setNotice(message);
      await reload();
    } catch (caught) {
      setError(toApiError(caught));
    }
  };

  return (
    <section>
      <div className="row">
        <h2>Licences</h2>
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All</option>
          <option value="pending">Pending</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="expired">Expired</option>
          <option value="revoked">Revoked</option>
        </select>
      </div>

      {error && (
        <p className="error">
          {error.message} <code>{error.code}</code>
        </p>
      )}
      {notice && <p className="ok">{notice}</p>}

      <table>
        <thead>
          <tr>
            <th>Number</th>
            <th>Name</th>
            <th>Status</th>
            <th>POS</th>
            <th>Valid to</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {licenses.map((license) => (
            <tr key={license.id}>
              <td>
                <code>{license.licenseNumber}</code>
              </td>
              <td>
                {license.licenseName ?? '—'}
                <div className="muted small">
                  <a href="#" onClick={(event) => { event.preventDefault(); onOpenClient(license.companyId); }}>
                    open client
                  </a>
                </div>
              </td>
              <td>
                <span className={`badge ${license.status}`}>{license.status}</span>
              </td>
              <td>
                {license.pointsOfSaleLimit}
                {license.allowMultiplePos ? '+' : ''}
              </td>
              <td className="small">{license.validTo.slice(0, 10)}</td>
              <td className="actions">
                {license.status === 'pending' && (
                  <button
                    onClick={() =>
                      act(
                        () => approveLicense(license.id, { reason: 'approved in master panel' }),
                        `Licence ${license.licenseNumber} approved.`,
                      )
                    }
                  >
                    Approve
                  </button>
                )}
                {license.status === 'active' && (
                  <button
                    className="ghost"
                    onClick={() => {
                      const reason = window.prompt('Reason for suspending this licence?');
                      if (reason) {
                        void act(() => suspendLicense(license.id, reason), `Licence ${license.licenseNumber} suspended.`);
                      }
                    }}
                  >
                    Suspend
                  </button>
                )}
                {license.status !== 'revoked' && (
                  <button
                    className="danger"
                    onClick={() => {
                      const reason = window.prompt('Reason for revoking this licence? This is terminal.');
                      if (reason) {
                        void act(() => revokeLicense(license.id, reason), `Licence ${license.licenseNumber} revoked.`);
                      }
                    }}
                  >
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {licenses.length === 0 && <p className="muted">Nothing in this state.</p>}
    </section>
  );
}
