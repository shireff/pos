'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  AuthShell,
  Paywall,
  getTrialCountdownState,
  useT,
  Icon,
  StatusBadge,
  TenantBrandProvider,
  TenantHeader,
  LicenseStatusPanel,
  PosScreen,
  usePlatformSession,
  useSessionPermissions,
  canOpenReports,
  ReturnsScreen,
  QuotesScreen,
  MenuImportScreen,
} from '@packages/ui-components';
import { CatalogScreen } from '@packages/ui-components/screens/catalog/CatalogScreen';
import { CapacitorHealthBridge } from '../bootstrap/capacitor-health.bridge';
import type { AppHealth } from '../bootstrap/capacitor-health.bridge';
import { useAppDispatch, useAppSelector } from '../lib/store/hooks';
import {
  login,
  logout,
  restoreSession,
} from '../lib/store/authSlice';
import {
  fetchSubscription,
  fetchHealth,
  registerDevice,
} from '@packages/ui-components/store/systemSlice';
import { CategoryTreePage } from '../features/categories/CategoryTreePage';
import { PurchaseOrderListPage } from '../features/purchasing/PurchaseOrderListPage';
import { CustomerListPage } from '../features/customers/CustomerListPage';
import { SupplierListPage } from '@packages/ui-components';
import { DiscountRulesPage } from '../features/promotions/DiscountRulesPage';
import { CouponsPage } from '../features/promotions/CouponsPage';
import { TaxRulesPage } from '../features/pricing/TaxRulesPage';
import { PriceChangesPage } from '../features/pricing/PriceChangesPage';
import { ReportsScreen } from '@packages/ui-components';
import { SyncScreen } from '@packages/ui-components';
import { NotificationsScreen } from '../features/notifications/NotificationsScreen';
import { BackupRestoreScreen } from '../features/backup/BackupRestoreScreen';
import { UsersScreen } from '@packages/ui-components/screens/users/UsersScreen';
import { SettingsScreen } from '@packages/ui-components/screens/settings/SettingsScreen';
import { notificationsApi } from '../lib/api/notifications';
import { AccountingPage, EInvoicingSettingsPage, NotificationBell } from '@packages/ui-components';
import { ApiEndpoints } from '../lib/api/endpoints';
import { fetchLicense, requestLicense } from '../lib/store/licenseSlice';
import { client } from '../lib/api/client';

const bridge = new CapacitorHealthBridge();

type ActiveTab = 'catalog' | 'categories' | 'purchasing' | 'pos' | 'returns' | 'quotes' | 'menu-import' | 'sync' | 'customers' | 'suppliers' | 'discounts' | 'pricing' | 'reports' | 'coupons' | 'tax-rules' | 'notifications' | 'backup' | 'license' | 'settings' | 'users' | 'e-invoicing' | 'accounting';


export default function AndroidPage() {
  // Same shared holder as the desktop: without it every request after sign-in
  // went out unauthenticated and the 401 handler dropped the session.
  usePlatformSession();
  const t = useT();
  const dispatch = useAppDispatch();
  // The same list the desktop reads and the API enforces. Empty until it arrives,
  // so a tab that needs a permission is simply not offered while it waits.
  const permissions = useSessionPermissions();
  const auth = useAppSelector((s) => s.auth);
  const system = useAppSelector((s) => s.system);
  const license = useAppSelector((s) => s.license);

  const [health, setHealth] = useState<AppHealth | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [companyCode, setCompanyCode] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pinDigits, setPinDigits] = useState('');
  const [showPinPad, setShowPinPad] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>('catalog');

  const isAuthenticated = Boolean(auth.token && auth.user);
  const isLoading = auth.status === 'loading';

  useEffect(() => {
    void dispatch(restoreSession());
    bridge.check()
      .then((r: AppHealth) => setHealth(r))
      .catch((err: unknown) => setHealthError(err instanceof Error ? err.message : 'Health check failed'));
  }, [dispatch]);

  useEffect(() => {
    if (isAuthenticated) {
      void dispatch(fetchSubscription());
      void dispatch(fetchHealth());
      // The license carries the tenant's display name for the header.
      void dispatch(fetchLicense());
    }
  }, [dispatch, isAuthenticated]);

  // Pending approval completes without anyone touching the device.
  useEffect(() => {
    if (license.license?.status !== 'pending') return;
    const timer = setInterval(() => void dispatch(fetchLicense()), 60_000);
    const onOnline = () => void dispatch(fetchLicense());
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [dispatch, license.license?.status]);

  const activeTrialEndsAt = useMemo(() => {
    if (system.subscription?.trialEndsAt) return new Date(system.subscription.trialEndsAt);
    return new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  }, [system.subscription?.trialEndsAt]);

  const countdownState = useMemo(
    () => getTrialCountdownState(activeTrialEndsAt),
    [activeTrialEndsAt],
  );

  const isLocked =
    system.subscription?.status === 'trial_expired' ||
    system.subscription?.status === 'suspended';

  const lockMode: 'trial_expired' | 'suspended' | null = isLocked
    ? system.subscription?.status === 'suspended' ? 'suspended' : 'trial_expired'
    : null;

  const handleLogin = async () => {
    await dispatch(login({ email, password, companyId: companyCode })).unwrap();
  };

  const handlePinKey = (key: string) => {
    if (key === '⌫') { setPinDigits((p) => p.slice(0, -1)); return; }
    if (key === '✓') {
      void (async () => {
        if (!auth.user) return;
        setPinError(null);
        try {
          await client.post(ApiEndpoints.AuthPin, {
            userId: auth.user.id,
            companyId: auth.user.companyId,
            pin: pinDigits,
            deviceFingerprint: `android-${Date.now()}`,
            deviceType: 'android',
          });
          setPinDigits('');
          setShowPinPad(false);
        } catch { setPinError(t('auth.invalidPin')); }
      })();
      return;
    }
    if (pinDigits.length < 6) setPinDigits((p) => p + key);
  };

  const handleRegisterDevice = async () => {
    if (!auth.user?.companyId) return;
    await dispatch(registerDevice({ companyId: auth.user.companyId, deviceType: 'android', deviceFingerprint: `android-${auth.user.companyId}-${Date.now()}` })).unwrap();
  };

  if (!isAuthenticated) {
    return (
      <main className="page" style={{ minHeight: '100dvh', justifyContent: 'center' }}>
        <AuthShell
          title={t('auth.signIn')}
          subtitle={t('app.name')}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
            <>
                <div className="form-field">
                  <label className="form-label" htmlFor="company-code">{t('auth.companyCode')}</label>
                  <input id="company-code" className="form-input" value={companyCode} onChange={(e) => setCompanyCode(e.target.value)} placeholder="ACME" />
                </div>
                <div className="form-field">
                  <label className="form-label" htmlFor="email">{t('auth.email')}</label>
                  <input id="email" className="form-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="user@example.com" />
                </div>
                <div className="form-field">
                  <label className="form-label" htmlFor="password">{t('auth.password')}</label>
                  <input id="password" className="form-input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
                </div>
                <button className="btn btn-primary btn-block" disabled={isLoading || !email.trim() || !password.trim() || !companyCode.trim()} onClick={handleLogin}>
                  {isLoading ? t('common.loading') : t('auth.continue')}
                </button>
            </>

            {auth.error && <div className="error-banner">{auth.error}</div>}

            {countdownState.isVisible && (
              <div className={`trial-banner${countdownState.isCritical ? ' critical' : ' warning'}`}>
                {t('system.trialEnds', { days: countdownState.daysRemaining, hours: countdownState.hoursRemaining })}
              </div>
            )}
          </div>
        </AuthShell>

        <div className="status-card" style={{ width: '100%', maxWidth: 360, marginTop: 'var(--space-4)' }}>
          <p className="section-label">{t('health.status')}</p>
          {healthError && <div className="status-row"><span className="status-label">{t('common.error')}</span><span className="status-value" style={{ color: 'var(--color-danger)' }}>✕ {healthError}</span></div>}
          {!health && !healthError && <div className="status-row"><span className="status-label">…</span><span className="status-value" style={{ color: 'var(--color-warning)' }}>⏳</span></div>}
          {health && (
            <>
              <div className="status-row"><span className="status-label">{t('health.localDb')}</span><span className="status-value" style={{ color: health.status === 'ok' ? 'var(--color-success)' : 'var(--color-warning)' }}>{health.status === 'ok' ? `✓ ${t('health.ok')}` : `⚠ ${health.status}`}</span></div>
              <div className="status-row"><span className="status-label">{t('health.platform')}</span><span className="status-value" style={{ color: 'var(--color-text-tertiary)' }}>📱 {health.platform}</span></div>
              <div className="status-row"><span className="status-label">{t('health.version')}</span><span className="status-value num" style={{ color: 'var(--color-text-tertiary)' }}>v{health.version}</span></div>
            </>
          )}
        </div>
      </main>
    );
  }

  if (lockMode) {
    return (
      <main className="page" style={{ minHeight: '100dvh', justifyContent: 'center' }}>
        <AuthShell
          title={lockMode === 'suspended' ? t('lock.accountSuspended') : t('lock.trialExpired')}
          subtitle={t('lock.contactAdmin')}
          isPlatformAdmin={false}
        >
          <Paywall mode={lockMode} />
          <button className="btn btn-secondary btn-block" style={{ marginTop: 'var(--space-4)' }} onClick={() => void dispatch(logout())}>
            {t('common.logout')}
          </button>
        </AuthShell>
      </main>
    );
  }

  const tabs: { id: ActiveTab; label: string; icon: Parameters<typeof Icon>[0]['name'] }[] = ([
    { id: 'catalog', label: t('catalog.products'), icon: 'package' },
    { id: 'categories', label: t('categories.title'), icon: 'tag' },
    { id: 'purchasing', label: t('purchasing.title'), icon: 'shopping-cart' },
    { id: 'pos', label: t('pos.title'), icon: 'credit-card' },
    { id: 'returns', label: t('returns.title'), icon: 'refresh' },
    { id: 'quotes', label: t('quotes.title'), icon: 'receipt' },
    { id: 'menu-import', label: t('menuImport.title'), icon: 'layers' },
    { id: 'sync', label: t('sync.title'), icon: 'refresh' },
    { id: 'customers', label: t('nav.customers'), icon: 'users' },
    { id: 'suppliers', label: t('suppliers.title'), icon: 'box' },
    { id: 'discounts', label: t('discounts.title'), icon: 'tag' },
    { id: 'pricing', label: t('nav.pricing'), icon: 'percent' },
    { id: 'reports', label: t('reports.title'), icon: 'bar-chart' },
    { id: 'coupons', label: t('coupons.title'), icon: 'qr' },
    { id: 'tax-rules', label: t('taxRules.title'), icon: 'receipt' },
    { id: 'notifications', label: t('notifications.title'), icon: 'bell' },
    { id: 'backup', label: t('backup.title'), icon: 'archive' },
    // A tablet-only shop has to be able to ask for a license too.
    { id: 'license', label: t('license.title'), icon: 'shield' },
    // The same screens the desktop has. A person without the right does not
    // see the tab at all, and the API refuses the call behind it either way.
    { id: 'users', label: t('nav.users'), icon: 'users' },
    { id: 'settings', label: t('nav.settings'), icon: 'settings' },
    { id: 'e-invoicing', label: t('nav.eInvoice'), icon: 'receipt' },
    { id: 'accounting', label: t('nav.accounting'), icon: 'receipt' },
  ] as { id: ActiveTab; label: string; icon: Parameters<typeof Icon>[0]['name'] }[]).filter(
    // Reports are not everybody's, and "may see reports" is several codes, not
    // one. The desktop asks the same question, so the two shells offer the same
    // tabs rather than one hiding a screen the other shows.
    (tab) => tab.id !== 'reports' || canOpenReports(permissions),
  ).filter(
    // A return needs one of the two return rights; without either the tab would
    // only lead to a screen the API refuses.
    (tab) => tab.id !== 'users' || permissions.can('users.view'),
  ).filter(
    (tab) => tab.id !== 'settings' || permissions.can('company.settings.manage'),
  ).filter(
    (tab) =>
      tab.id !== 'returns' ||
      permissions.can('sales.return.create') ||
      permissions.can('sales.refund.approve'),
  )
    .filter((tab) => tab.id !== 'quotes' || permissions.can('sales.view'))
    .filter((tab) => tab.id !== 'menu-import' || permissions.can('catalog.create'))
    .filter(
      (tab) =>
        tab.id !== 'sync' ||
        permissions.can('sync.conflicts.view') ||
        permissions.can('sync.conflicts.resolve'),
    );

  return (
    <TenantBrandProvider brand={{ companyName: license.companyName, license: license.license }}>
    <div style={{ minHeight: '100dvh', background: 'var(--color-bg-base)', display: 'flex', flexDirection: 'column' }}>
      <header className="app-header" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-3)', padding: 'var(--space-3) var(--space-4)', borderBottom: '1px solid var(--color-border)', position: 'sticky', top: 0, zIndex: 10, background: 'var(--color-bg-base)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
          <TenantHeader
            icon={<Icon name="smartphone" size={20} />}
            badge={system.subscription?.status ? <StatusBadge status={system.subscription.status} /> : null}
          />
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
          <NotificationBell
            onSelect={(n) => { if (n.actionUrl) window.location.href = n.actionUrl; void notificationsApi.load(); }}
            onMarkAllRead={() => void notificationsApi.markAllRead()}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setShowPinPad(true)}>
            <Icon name="lock" size={16} />
            {t('auth.offlinePin')}
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={isLoading} onClick={() => void handleRegisterDevice()}>
            <Icon name="smartphone" size={16} />
            {t('system.registerDevice')}
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void dispatch(logout())}>
            <Icon name="log-out" size={16} />
            {t('common.logout')}
          </button>
        </div>
      </header>

      <div style={{ flex: 1, overflowY: 'auto', paddingBottom: 'calc(var(--space-16) + env(safe-area-inset-bottom, 0px))' }}>
         {activeTab === 'catalog' && <CatalogScreen />}
         {activeTab === 'categories' && <CategoryTreePage />}
          {activeTab === 'purchasing' && <PurchaseOrderListPage />}
          {activeTab === 'pos' && <PosScreen />}
          {activeTab === 'returns' && <ReturnsScreen />}
          {activeTab === 'quotes' && <QuotesScreen />}
          {activeTab === 'menu-import' && <MenuImportScreen />}
          {/* No loop on this shell: the phone keeps no local replica, and the
              screen says that instead of showing a status for something that
              never runs. */}
          {activeTab === 'sync' && <SyncScreen />}
          {activeTab === 'customers' && <CustomerListPage />}
          {activeTab === 'suppliers' && <SupplierListPage />}
         {activeTab === 'discounts' && <DiscountRulesPage />}
         {activeTab === 'pricing' && <PriceChangesPage />}
         {activeTab === 'reports' && <ReportsScreen />}
         {activeTab === 'coupons' && <CouponsPage />}
         {activeTab === 'tax-rules' && <TaxRulesPage />}
          {activeTab === 'notifications' && <NotificationsScreen />}
          {activeTab === 'backup' && <BackupRestoreScreen />}
          {activeTab === 'users' && <UsersScreen />}
          {activeTab === 'settings' && <SettingsScreen />}
          {activeTab === 'e-invoicing' && <EInvoicingSettingsPage />}
          {activeTab === 'accounting' && <AccountingPage />}
          {activeTab === 'license' && (
            <div style={{ padding: 'var(--space-4)' }}>
              <LicenseStatusPanel
                licenseNumber={license.license?.licenseNumber}
                validFrom={license.license?.validFrom}
                validTo={license.license?.validTo}
                busy={license.status === 'loading'}
                onRequest={() => void dispatch(requestLicense())}
                error={license.error}
              />
            </div>
          )}
       </div>


      <nav className="tab-bar-bottom" aria-label={t('nav.main')}>
        {tabs.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={`tab-item${activeTab === tab.id ? ' active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
            aria-current={activeTab === tab.id ? 'page' : undefined}
          >
            <span className="nav-item__icon"><Icon name={tab.icon} size={22} /></span>
            <span>{tab.label}</span>
          </button>
        ))}
      </nav>

      {showPinPad && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('auth.offlinePin')}
          style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 'var(--space-4)' }}
          onClick={() => setShowPinPad(false)}
        >
          <div
            style={{ background: 'var(--color-bg-base)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-5)', width: '100%', maxWidth: 320, display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <p className="section-label" style={{ textAlign: 'center' }}>{t('auth.offlinePin')}</p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8 }}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <span
                  key={i}
                  style={{ width: 12, height: 12, borderRadius: '50%', background: i < pinDigits.length ? 'var(--color-text-primary)' : 'var(--color-border)' }}
                />
              ))}
            </div>
            {pinError && <div className="error-banner">{pinError}</div>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--space-2)' }}>
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'].map((k) => (
                <button key={k} type="button" className="btn btn-secondary" style={{ fontSize: 18, padding: 'var(--space-3)' }} onClick={() => handlePinKey(k)}>
                  {k}
                </button>
              ))}
            </div>
            <button className="btn btn-ghost btn-sm" onClick={() => setShowPinPad(false)}>
              {t('common.close')}
            </button>
          </div>
        </div>
      )}
    </div>
    </TenantBrandProvider>
  );
}
