import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { AccountingPage, EInvoicingSettingsPage } from '@packages/ui-components';
import {
  AuthShell,
  HealthScreen,
  type HealthStatus,
  Paywall,
  getTrialCountdownState,
  useT,
  Icon,
  Field,
  NotificationBell,
  TenantBrandProvider,
  TenantHeader,
  PosScreen,
  usePlatformSession,
  useSessionPermissions,
  canOpenReports,
  LicenseStatusPanel,
  ReturnsScreen,
  QuotesScreen,
  MenuImportScreen,
  ReportsScreen,
  SyncScreen,
  RestaurantFloorScreen,
} from '@packages/ui-components';
import { RouteSkeleton } from './route-skeleton';
import { rollingBackup } from '../lib/backup/rolling-backup-controller';
import { desktopSyncStatus } from '../lib/sync';
import type { SyncLoopView } from '@packages/ui-components';
// The POS register is the cashier's whole job: it stays in the initial bundle so a
// sale never waits on a chunk fetch. Every other route is split and loaded on
// first visit (plan/phase-19-performance-optimization, "Lazy Loading").

// Catalog is shared now: the lazy boundary stays, only the module moved.
const CatalogPage = lazy(() =>
  import('@packages/ui-components/screens/catalog/CatalogScreen').then((m) => ({
    default: m.CatalogScreen,
  })),
);
const PurchasingPage = lazy(() =>
  import('../features/purchasing/PurchasingPage').then((m) => ({ default: m.PurchasingPage })),
);
const CustomerListPage = lazy(() =>
  import('../features/customers/CustomerListPage').then((m) => ({ default: m.CustomerListPage })),
);
const SupplierListPage = lazy(() =>
  import('@packages/ui-components').then((m) => ({ default: m.SupplierListPage })),
);
const DiscountsPage = lazy(() =>
  import('../features/discounts').then((m) => ({ default: m.DiscountsPage })),
);
const DiscountRuleBuilderPage = lazy(() =>
  import('../features/discounts').then((m) => ({ default: m.DiscountRuleBuilderPage })),
);
const CouponManagementPage = lazy(() =>
  import('../features/discounts').then((m) => ({ default: m.CouponManagementPage })),
);
const PricingPage = lazy(() =>
  import('../features/pricing').then((m) => ({ default: m.PricingPage })),
);
const TaxRuleEditorPage = lazy(() =>
  import('../features/pricing').then((m) => ({ default: m.TaxRuleEditorPage })),
);
const PriceChangePage = lazy(() =>
  import('../features/pricing').then((m) => ({ default: m.PriceChangePage })),
);
const NotificationsPage = lazy(() =>
  import('../features/notifications/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const NotificationPreferencesPage = lazy(() =>
  import('../features/notifications/NotificationPreferencesPage').then((m) => ({
    default: m.NotificationPreferencesPage,
  })),
);
const SettingsPage = lazy(() =>
  import('@packages/ui-components/screens/settings/SettingsScreen').then((m) => ({
    default: m.SettingsScreen,
  })),
);
const UsersPage = lazy(() =>
  import('@packages/ui-components/screens/users/UsersScreen').then((m) => ({
    default: m.UsersScreen,
  })),
);


const BackupRestorePage = lazy(() =>
  import('../features/backup/BackupRestorePage').then((m) => ({
    default: m.BackupRestorePage,
  })),
);
import { notificationsApi } from '../lib/api/notifications';
import { client } from '../lib/api/client';
import { canSubmitPin } from './pin';
import { ApiEndpoints } from '../lib/api/endpoints';
import { bootstrapDesktop } from '../bootstrap/desktop-bridge';
import { checkSelfLock, logger, getApiErrorMessage } from '@packages/shared-kernel';
import { useAppDispatch, useAppSelector } from '../lib/store/hooks';
import type { RootState } from '../lib/store';
import {
  login,
  restoreSession,
  logout,
} from '../lib/store/authSlice';
import { fetchSubscription } from '@packages/ui-components/store/systemSlice';
import { fetchLicense, requestLicense } from '../lib/store/licenseSlice';

const APP_VERSION = __APP_VERSION__;

/**
 * What the desktop's own sync loop is doing, for the status screen.
 *
 * The loop is a module singleton that runs over this machine's database, so its
 * status is read at render rather than subscribed to. A loop nobody started is
 * reported as not started, which is the truth and is different from "no local
 * replica", the phone's answer.
 */
function desktopLoopView(): SyncLoopView {
  const status = desktopSyncStatus();
  if (!status) return { running: false, reasonKey: 'not-started' };
  return {
    running: status.running,
    transport: status.transport,
    reasonKey: status.reason,
  };
}

export default function App() {
  // The token the API client sends comes from here: one shared holder, kept in
  // step with the signed-in person, so no shell wires it by hand.
  usePlatformSession();
  const t = useT();
  const [status, setStatus] = useState<HealthStatus>({
    dbConnected: false,
    encryptionActive: false,
    appVersion: APP_VERSION,
  });
  const [companyCode, setCompanyCode] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  // The PIN unlocks a signed-in till; it is not a second sign-in form.
  const [showPinPad, setShowPinPad] = useState(false);
  const [pinDigits, setPinDigits] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(false);
  const [activeView, setActiveView] =     useState<'catalog' | 'purchasing' | 'customers' | 'suppliers' | 'pos' | 'discounts' | 'pricing' | 'reports' | 'discount-rules' | 'coupons' | 'tax-rules' | 'price-changes' | 'notifications' | 'notification-preferences' | 'backup' | 'license' | 'settings' | 'users' | 'returns' | 'quotes' | 'menu-import' | 'sync' | 'e-invoicing' | 'accounting' | 'restaurant'>('catalog');
  const [lockMode, setLockMode] = useState<'trial_expired' | 'suspended' | null>(null);

  const dispatch = useAppDispatch();
  // What this person may do, from the same list the API enforces. Every gate on
  // this screen reads it, and it is empty until the list has arrived.
  const permissions = useSessionPermissions();
  const auth = useAppSelector((state: RootState) => state.auth);
  const system = useAppSelector((state: RootState) => state.system);
  const subscription = system.subscription;
  const license = useAppSelector((state: RootState) => state.license);

  const isAuthenticated = Boolean(auth.token && auth.user);
  const isLoading = auth.status === 'loading';
  const errorMessage = getApiErrorMessage(auth.errorCode ?? undefined, 'ar', auth.error ?? undefined);

  useEffect(() => {
    const init = async () => {
      try {
        const container = await bootstrapDesktop();
        setStatus({
          dbConnected: container.dbConnected,
          encryptionActive: container.encryptionActive,
          appVersion: APP_VERSION,
        });
        container.backupScheduler.start();
      } catch (err) {
        logger.error('[App] Bootstrap failed', { error: String(err) });
      }
    };
    void init();
  }, []);

  useEffect(() => {
    void dispatch(restoreSession());
  }, [dispatch]);

  useEffect(() => {
    if (isAuthenticated) {
      // Opening the app is one of the three moments the shop is backed up: the
      // API takes the backup that was missed while it was closed.
      void rollingBackup.start();
      void dispatch(fetchSubscription());
      // The license carries the tenant's display name, so it is loaded with the
      // session rather than per screen.
      void dispatch(fetchLicense());
    }
  }, [dispatch, isAuthenticated]);

  const activeTrialEndsAt = useMemo(() => {
    if (subscription?.trialEndsAt) return new Date(subscription.trialEndsAt);
    return new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  }, [subscription?.trialEndsAt]);

  const countdownState = useMemo(
    () => getTrialCountdownState(activeTrialEndsAt),
    [activeTrialEndsAt],
  );

  const selfLockState = useMemo(
    () =>
      checkSelfLock(
        {
          status: (subscription?.status === 'active'
            ? 'active'
            : subscription?.status === 'suspended'
              ? 'suspended'
              : 'trialing') as 'suspended' | 'active' | 'trialing' | 'locked',
          trialEndsAt: activeTrialEndsAt.toISOString(),
          planId: subscription?.planId ?? null,
        },
        new Date(),
      ),
    [subscription, activeTrialEndsAt],
  );

  useEffect(() => {
    if (subscription?.status === 'suspended') setLockMode('suspended');
    else if (selfLockState.isLocked) setLockMode('trial_expired');
    else setLockMode(null);
  }, [subscription, selfLockState.isLocked]);

  const handleLogin = async () => {
    await dispatch(
      login({
        email: username,
        password,
        companyId: companyCode,
      }),
    ).unwrap();
  };

  const title = t('auth.signInTitle');
  const subtitle = t('auth.companyHint');

  return (
    <div dir="rtl">
      {!isAuthenticated ? (
        <AuthShell title={title} subtitle={subtitle}>
            <div className="auth-form">
              <div className="auth-toggles">
                <button
                  type="button"
                  className={`btn btn-sm${isOffline ? ' btn-secondary' : ' btn-ghost'}`}
                  onClick={() => setIsOffline((v) => !v)}
                  aria-pressed={isOffline}
                >
                  <Icon name={isOffline ? 'wifi-off' : 'wifi'} size={16} />
                  {isOffline ? t('auth.offline') : t('auth.online')}
                </button>
              </div>

              <Field label={t('auth.companyCode')} htmlFor="company-code">
                  <input
                    id="company-code"
                    className="form-input"
                    value={companyCode}
                    onChange={(e) => setCompanyCode(e.target.value)}
                    placeholder="company-demo"
                  />
                </Field>

              <Field label={t('auth.email')} htmlFor="email">
                <input
                  id="email"
                  className="form-input"
                  type="email"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="user@example.com"
                />
              </Field>

              <Field label={t('auth.password')} htmlFor="password">
                <input
                  id="password"
                  className="form-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </Field>


              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  isLoading ||
                  !username.trim() ||
                  !password.trim() ||
                  !companyCode.trim()
                }
                onClick={handleLogin}
              >
                {isLoading ? t('common.loading') : t('auth.continue')}
              </button>

              {errorMessage && <div className="error-banner">{errorMessage}</div>}

              {countdownState.isVisible && (
                <div className={`trial-banner${countdownState.isCritical ? ' critical' : ' warning'}`}>
                  {t('system.trialEnds', { days: countdownState.daysRemaining, hours: countdownState.hoursRemaining })}
                </div>
              )}
            </div>
        </AuthShell>
      ) : lockMode ? (
        <AuthShell
          title={lockMode === 'suspended' ? t('lock.accountSuspended') : t('lock.trialExpired')}
          subtitle={t('lock.contactAdmin')}
          isPlatformAdmin={false}
        >
          <Paywall mode={lockMode} />
          <button
            type="button"
            className="btn btn-secondary auth-logout-btn"
            onClick={() => dispatch(logout())}
          >
            {t('common.logout')}
          </button>
        </AuthShell>
      ) : (
        <TenantBrandProvider brand={{ companyName: license.companyName, license: license.license }}>
          <nav className="top-nav" aria-label="Main">
            <TenantHeader icon={<Icon name="store" size={16} />} />
            <button
              type="button"
              className={`top-nav__item${activeView === 'catalog' ? ' active' : ''}`}
              onClick={() => setActiveView('catalog')}
            >
              <Icon name="package" size={16} /> {t('nav.catalog')}
            </button>
            <button
              type="button"
              className={`top-nav__item${activeView === 'purchasing' ? ' active' : ''}`}
              onClick={() => setActiveView('purchasing')}
            >
              <Icon name="shopping-cart" size={16} /> {t('nav.purchasing')}
            </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'customers' ? ' active' : ''}`}
                onClick={() => setActiveView('customers')}
              >
                <Icon name="users" size={16} /> {t('nav.customers')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'suppliers' ? ' active' : ''}`}
                onClick={() => setActiveView('suppliers')}
              >
                <Icon name="box" size={16} /> {t('nav.suppliers')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'pos' ? ' active' : ''}`}
                onClick={() => setActiveView('pos')}
              >
                <Icon name="credit-card" size={16} /> {t('nav.pos')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'restaurant' ? ' active' : ''}`}
                onClick={() => setActiveView('restaurant')}
              >
                <Icon name="grid" size={16} /> {t('restaurant.title')}
              </button>
              {(permissions.can('sync.conflicts.view') || permissions.can('sync.conflicts.resolve')) && (
                <button
                  type="button"
                  className={`top-nav__item${activeView === 'sync' ? ' active' : ''}`}
                  onClick={() => setActiveView('sync')}
                >
                  <Icon name="refresh" size={16} /> {t('nav.sync')}
                </button>
              )}
              {permissions.can('catalog.create') && (
                <button
                  type="button"
                  className={`top-nav__item${activeView === 'menu-import' ? ' active' : ''}`}
                  onClick={() => setActiveView('menu-import')}
                >
                  <Icon name="layers" size={16} /> {t('nav.menuImport')}
                </button>
              )}
              {permissions.can('sales.view') && (
                <button
                  type="button"
                  className={`top-nav__item${activeView === 'quotes' ? ' active' : ''}`}
                  onClick={() => setActiveView('quotes')}
                >
                  <Icon name="receipt" size={16} /> {t('nav.quotes')}
                </button>
              )}
              {(permissions.can('sales.return.create') || permissions.can('sales.refund.approve')) && (
                <button
                  type="button"
                  className={`top-nav__item${activeView === 'returns' ? ' active' : ''}`}
                  onClick={() => setActiveView('returns')}
                >
                  <Icon name="refresh" size={16} /> {t('nav.returns')}
                </button>
              )}
              <button
                type="button"
                className={`top-nav__item${activeView === 'discounts' ? ' active' : ''}`}
                onClick={() => setActiveView('discounts')}
              >
                <Icon name="tag" size={16} /> {t('nav.discounts')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'pricing' ? ' active' : ''}`}
                onClick={() => setActiveView('pricing')}
              >
                <Icon name="percent" size={16} /> {t('nav.pricing')}
              </button>
              {canOpenReports(permissions) && (
                <button
                  type="button"
                  className={`top-nav__item${activeView === 'reports' ? ' active' : ''}`}
                  onClick={() => setActiveView('reports')}
                >
                  <Icon name="bar-chart" size={16} /> {t('nav.reports')}
                </button>
              )}
              <button
                type="button"
                className={`top-nav__item${activeView === 'discount-rules' ? ' active' : ''}`}
                onClick={() => setActiveView('discount-rules')}
              >
                <Icon name="tag" size={16} /> {t('nav.discountRules')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'coupons' ? ' active' : ''}`}
                onClick={() => setActiveView('coupons')}
              >
                <Icon name="qr" size={16} /> {t('nav.coupons')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'tax-rules' ? ' active' : ''}`}
                onClick={() => setActiveView('tax-rules')}
              >
                <Icon name="receipt" size={16} /> {t('nav.taxRules')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'price-changes' ? ' active' : ''}`}
                onClick={() => setActiveView('price-changes')}
              >
                <Icon name="wallet" size={16} /> {t('nav.priceChanges')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'notifications' || activeView === 'notification-preferences' ? ' active' : ''}`}
                onClick={() => setActiveView('notifications')}
              >
                  <Icon name="bell" size={16} /> {t('nav.notifications')}
              </button>
              <button
                type="button"
                className={`top-nav__item${activeView === 'backup' ? ' active' : ''}`}
                onClick={() => setActiveView('backup')}
              >
                <Icon name="archive" size={16} /> {t('nav.backup')}
              </button>
              {permissions.can('users.view') && (
                <button
                  type="button"
                  className={`top-nav__item${activeView === 'users' ? ' active' : ''}`}
                  onClick={() => setActiveView('users')}
                >
                  <Icon name="users" size={16} /> {t('nav.users')}
                </button>
              )}
            <button
              type="button"
              className={`top-nav__item${activeView === 'settings' ? ' active' : ''}`}
              onClick={() => setActiveView('settings')}
            >
              <Icon name="settings" size={16} /> {t('nav.settings')}
            </button>
            <button
              type="button"
              className={`top-nav__item${activeView === 'e-invoicing' ? ' active' : ''}`}
              onClick={() => setActiveView('e-invoicing')}
            >
              <Icon name="receipt" size={16} /> {t('nav.eInvoice')}
            </button>
            <button
              type="button"
              className={`top-nav__item${activeView === 'accounting' ? ' active' : ''}`}
              onClick={() => setActiveView('accounting')}
            >
              <Icon name="receipt" size={16} /> {t('nav.accounting')}
            </button>
            <button
              type="button"
              className={`top-nav__item${activeView === 'license' ? ' active' : ''}`}
                onClick={() => setActiveView('license')}
              >
                <Icon name="shield" size={16} /> {t('nav.license')}
              </button>
              <button
                type="button"
                className="top-nav__item"
                onClick={() => {
                  setPinDigits('');
                  setPinError(null);
                  setShowPinPad(true);
                }}
              >
                <Icon name="lock" size={16} /> {t('auth.offlinePin')}
              </button>
              <div className="top-nav__bell">
                <NotificationBell
                  onSelect={(n) => {
                    if (n.actionUrl) window.location.href = n.actionUrl;
                    void notificationsApi.load();
                  }}
                  onMarkAllRead={() => void notificationsApi.markAllRead()}
                />
              </div>
          </nav>
          <Suspense fallback={<RouteSkeleton />}>
          {activeView === 'sync' ? <SyncScreen loop={desktopLoopView()} /> : activeView === 'menu-import' ? <MenuImportScreen /> : activeView === 'quotes' ? <QuotesScreen /> : activeView === 'returns' ? <ReturnsScreen /> : activeView === 'catalog' ? <CatalogPage /> : activeView === 'purchasing' ? <PurchasingPage /> : activeView === 'customers' ? <CustomerListPage /> : activeView === 'suppliers' ? <SupplierListPage /> : activeView === 'discounts' ? <DiscountsPage /> : activeView === 'discount-rules' ? <DiscountRuleBuilderPage /> : activeView === 'coupons' ? <CouponManagementPage /> : activeView === 'pricing' ? <PricingPage /> : activeView === 'tax-rules' ? <TaxRuleEditorPage /> : activeView === 'price-changes' ? <PriceChangePage /> : activeView === 'notifications' || activeView === 'notification-preferences' ? (
            <div className="page">
              <div className="row" style={{ gap: 'var(--space-2)', padding: 'var(--space-3) var(--space-4) 0' }}>
                <button
                  type="button"
                  className={`btn btn-sm${activeView === 'notifications' ? ' btn-primary' : ' btn-secondary'}`}
                  onClick={() => setActiveView('notifications')}
                >
                  {t('notifications.title')}
                </button>
                <button
                  type="button"
                  className={`btn btn-sm${activeView === 'notification-preferences' ? ' btn-primary' : ' btn-secondary'}`}
                  onClick={() => setActiveView('notification-preferences')}
                >
                  {t('notifications.preferences')}
                </button>
              </div>
              {activeView === 'notifications' ? <NotificationsPage /> : <NotificationPreferencesPage />}
            </div>
          ) : activeView === 'backup' ? <BackupRestorePage /> : activeView === 'license' ? (
            <div className="page">
              <div className="page-header">
                <div>
                  <h1 className="page-title">{license.displayName}</h1>
                </div>
              </div>
              <LicenseStatusPanel
                licenseNumber={license.license?.licenseNumber}
                validFrom={license.license?.validFrom}
                validTo={license.license?.validTo}
                busy={license.status === 'loading'}
                onRequest={() => void dispatch(requestLicense())}
                error={license.error}
              />
            </div>
          ) : activeView === 'e-invoicing' ? <EInvoicingSettingsPage /> : activeView === 'accounting' ? <AccountingPage /> : activeView === 'settings' ? <SettingsPage /> : activeView === 'users' ? <UsersPage /> : activeView === 'reports' ? <ReportsScreen isOffline={isOffline} /> : activeView === 'restaurant' ? <RestaurantFloorScreen /> : <PosScreen />}

          </Suspense>

          {showPinPad && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t('auth.offlinePin')}
              className="modal-backdrop"
              onClick={() => setShowPinPad(false)}
            >
              <div className="card" style={{ maxWidth: 320, margin: 'auto', padding: 'var(--space-4)' }} onClick={(e) => e.stopPropagation()}>
                <p className="section-label" style={{ textAlign: 'center' }}>{t('auth.offlinePin')}</p>
                <div className="row" style={{ justifyContent: 'center', gap: 'var(--space-2)' }}>
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <span
                      key={i}
                      style={{
                        width: 12,
                        height: 12,
                        borderRadius: '50%',
                        background: i < pinDigits.length ? 'var(--color-text-primary)' : 'var(--color-border)',
                      }}
                    />
                  ))}
                </div>
                {pinError && <div className="error-banner">{pinError}</div>}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 'var(--space-2)', marginBlockStart: 'var(--space-3)' }}>
                  {['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', '✓'].map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="btn btn-secondary"
                      onClick={() => {
                        if (key === '⌫') return setPinDigits((value) => value.slice(0, -1));
                        if (key === '✓') {
                          void (async () => {
                            if (!auth.user || !canSubmitPin(pinDigits)) return;
                            setPinError(null);
                            try {
                              await client.post(ApiEndpoints.AuthPin, {
                                userId: auth.user.id,
                                companyId: auth.user.companyId,
                                pin: pinDigits,
                                deviceFingerprint: 'desktop-client',
                                deviceType: 'desktop',
                              });
                              setPinDigits('');
                              setShowPinPad(false);
                            } catch {
                              setPinError(t('auth.invalidPin'));
                            }
                          })();
                          return;
                        }
                        setPinDigits((value) => (value.length < 6 ? value + key : value));
                      }}
                    >
                      {key}
                    </button>
                  ))}
                </div>
                <button type="button" className="btn btn-ghost btn-sm" style={{ marginBlockStart: 'var(--space-3)' }} onClick={() => setShowPinPad(false)}>
                  {t('common.close')}
                </button>
              </div>
            </div>
          )}

          <HealthScreen {...status} />
        </TenantBrandProvider>
      )}

    </div>
  );
}
