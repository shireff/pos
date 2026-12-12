import type { TenantPrintTemplate, TemplateViolation } from '@packages/domain-printing';
import axios, { AxiosError } from 'axios';
import { clearSession, readSession } from './session';

const baseURL: string = import.meta.env.PLATFORM_ADMIN_API_BASE_URL ?? '';
const PREFIX = '/api/platform-admin';

export const http = axios.create({ baseURL, timeout: 20000 });

http.interceptors.request.use((config) => {
  const session = readSession();
  if (session) config.headers.Authorization = `Bearer ${session.accessToken}`;
  config.headers['Accept-Language'] = 'en';
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    // A rejected realm is not a logged-out tenant: clear the admin session and
    // let the login screen explain which realm refused.
    const code = (error.response?.data as { error?: { code?: string } })?.error?.code;
    if (
      error.response?.status === 401 &&
      (code === 'PLATFORM_ADMIN_TOKEN_INVALID' ||
        code === 'PLATFORM_ADMIN_TOKEN_MISSING' ||
        code === 'TENANT_TOKEN_ON_PLATFORM_ROUTE')
    ) {
      clearSession();
    }
    return Promise.reject(error);
  },
);

export interface ApiError {
  code: string;
  message: string;
  /** HTTP status, when the server answered: 409 means someone saved first. */
  status?: number;
}

export function toApiError(error: unknown): ApiError {
  if (axios.isAxiosError(error)) {
    const body = (error.response?.data as { error?: { code?: string; message?: string } })?.error;
    return {
      code: body?.code ?? 'NETWORK_ERROR',
      message: body?.message ?? error.message,
      status: error.response?.status,
    };
  }
  return { code: 'UNKNOWN', message: (error as Error)?.message ?? 'Unexpected error' };
}

// ─── Shapes the backend returns ───────────────────────────────────────────────

export interface ClientView {
  companyId: string;
  name: string;
  businessType: string;
  createdAt: string;
  tenant: { slug: string | null; hasOwnerUser: boolean; provisioningComplete: boolean };
  subscription: {
    status: string;
    planId: string | null;
    planName: string | null;
    trialEndsAt: string | null;
    trialDaysRemaining: number | null;
    trialExpired: boolean;
    entitlement: 'full' | 'plan' | 'locked';
    writeLocked: boolean;
  };
  licenseKey: { present: boolean; lastValidatedAt: string | null; gracePeriodEndsAt: string | null; withinGracePeriod: boolean };
  posTerminals: {
    registered: number;
    allowedPosTerminals: number;
    allowMultiplePos: boolean;
    effectivePosTerminals: number;
    isConfigured: boolean;
    source: 'license';
    remaining: number;
  };
}

export interface LicenseView {
  id: string;
  companyId: string;
  licenseNumber: string;
  status: 'pending' | 'active' | 'suspended' | 'expired' | 'revoked';
  licenseName: string | null;
  pointsOfSaleLimit: number;
  allowMultiplePos: boolean;
  validFrom: string;
  validTo: string;
  approvedBy: string | null;
}

export interface PrintSettingsSection {
  status: string;
  pendingSource: string;
  fields: Array<{ key: string; label: string; type: string; values?: string[]; readOnly?: boolean }>;
  values: Record<string, unknown> | null;
}

/** The client's invoice layout, as the panel's editor needs it. */
export interface PrintTemplateView {
  template: TenantPrintTemplate;
  revision: number;
  source: 'tenant' | 'default';
  shippedVersion: string;
  eInvoicingEnabled: boolean;
  /** The client's market, so the preview prints this client's page. */
  currencyCode: string;
  locale: 'ar' | 'en';
  protection: { eInvoicingEnabled: boolean };
  violations: readonly TemplateViolation[];
  fallbackReason?: { ar: string; en: string };
  upgrade?: { shippedVersion: string; basedOnVersion: string; message: { ar: string; en: string } };
  updatedAt?: string;
  updatedBy?: string;
}

export interface ClientHealth {
  reachable: boolean;
  reachableWindowMinutes: number;
  lastSeenAt: string | null;
  lastSyncedAt: string | null;
  version: string | null;
  versionSource: string;
  activeTerminals: number;
  readOnly: true;
}

export interface ClientUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  isActive: boolean;
  roleIds: string[];
  roleNames: string[];
}

export interface ClientRole {
  id: string;
  name: string;
  isSystemRole: boolean;
}

export interface ClientSetting {
  key: string;
  value: boolean | string | number;
  source: 'platform' | 'company' | 'branch' | 'default';
  blockedByPlatform: boolean;
  label: string;
  description: string;
  type: 'boolean' | 'string' | 'number';
  platformGate: boolean;
}

// ─── Calls ───────────────────────────────────────────────────────────────────

export async function login(email: string, password: string) {
  const { data } = await http.post(`${PREFIX}/auth/login`, { email, password });
  return data.data as { challengeToken: string; admin: { id: string; name: string; email: string; role: string } };
}

export async function verifyMfa(mfaChallengeToken: string, code: string) {
  const { data } = await http.post(`${PREFIX}/auth/mfa-verify`, { mfaChallengeToken, code });
  return data.data as { accessToken: string; admin: { id: string; name: string; email: string; role: string } };
}

export async function listClients(search = ''): Promise<ClientView[]> {
  const { data } = await http.get(`${PREFIX}/clients`, { params: search ? { search } : {} });
  return data.data.clients as ClientView[];
}

export async function getClient(companyId: string): Promise<ClientView> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}`);
  return data.data.client as ClientView;
}

export async function setPosLimits(
  companyId: string,
  body: { allowedPosTerminals: number; allowMultiplePos: boolean; reason: string },
) {
  const { data } = await http.patch(`${PREFIX}/clients/${companyId}/pos-limits`, body);
  return data.data as { posTerminals: ClientView['posTerminals']; changed: boolean };
}

export interface TenderTypesView {
  tenderTypes: string[];
  catalogue: string[];
}

export async function getTenderTypes(companyId: string): Promise<TenderTypesView> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/tender-types`);
  return data.data as TenderTypesView;
}

export async function setTenderTypes(companyId: string, body: { tenderTypes: string[]; reason: string }) {
  const { data } = await http.patch(`${PREFIX}/clients/${companyId}/tender-types`, body);
  return data.data as { tenderTypes: string[]; changed: boolean };
}

export async function getPrinting(companyId: string): Promise<PrintSettingsSection> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/printing`);
  return data.data.printing as PrintSettingsSection;
}

export async function getPrintTemplate(companyId: string): Promise<PrintTemplateView> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/printing/template`);
  return data.data.template as PrintTemplateView;
}

export async function savePrintTemplate(
  companyId: string,
  template: TenantPrintTemplate,
  expectedRevision: number,
): Promise<PrintTemplateView> {
  const { data } = await http.put(`${PREFIX}/clients/${companyId}/printing/template`, {
    template,
    expectedRevision,
  });
  return data.data.template as PrintTemplateView;
}

export async function resetPrintTemplate(
  companyId: string,
  expectedRevision: number,
): Promise<PrintTemplateView> {
  const { data } = await http.delete(`${PREFIX}/clients/${companyId}/printing/template`, {
    params: { expectedRevision },
  });
  return data.data.template as PrintTemplateView;
}

export async function getHealth(companyId: string): Promise<ClientHealth> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/health`);
  return data.data.health as ClientHealth;
}

export async function getClientSettings(companyId: string): Promise<ClientSetting[]> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/settings`);
  return data.data.settings as ClientSetting[];
}

export async function setClientSetting(
  companyId: string,
  body: { key: string; value: boolean | string | number; reason: string },
) {
  const { data } = await http.patch(`${PREFIX}/clients/${companyId}/settings`, body);
  return data.data.setting as ClientSetting;
}

export async function listClientUsers(
  companyId: string,
): Promise<{ users: ClientUser[]; roles: ClientRole[] }> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/users`);
  return { users: data.data.users as ClientUser[], roles: data.data.roles as ClientRole[] };
}

export async function createClientUser(
  companyId: string,
  body: {
    name: string;
    email: string;
    phone?: string;
    password: string;
    roleId: string;
    reason: string;
  },
): Promise<ClientUser> {
  const { data } = await http.post(`${PREFIX}/clients/${companyId}/users`, body);
  return data.data.user as ClientUser;
}

export async function changeClientUserRole(
  companyId: string,
  userId: string,
  body: { roleId: string; reason: string },
): Promise<ClientUser> {
  const { data } = await http.patch(`${PREFIX}/clients/${companyId}/users/${userId}`, body);
  return data.data.user as ClientUser;
}

export async function listLicenses(status?: string): Promise<LicenseView[]> {
  const { data } = await http.get(`${PREFIX}/licenses`, { params: status ? { status } : {} });
  return data.data.licenses as LicenseView[];
}

export async function approveLicense(id: string, body: { licenseName?: string; reason?: string }) {
  const { data } = await http.post(`${PREFIX}/licenses/${id}/approve`, body);
  return data.data.license as LicenseView;
}

export async function suspendLicense(id: string, reason: string) {
  const { data } = await http.post(`${PREFIX}/licenses/${id}/suspend`, { reason });
  return data.data.license as LicenseView;
}

export async function revokeLicense(id: string, reason: string) {
  const { data } = await http.post(`${PREFIX}/licenses/${id}/revoke`, { reason });
  return data.data.license as LicenseView;
}

// ─── A client's backup ───────────────────────────────────────────────────────

export interface ClientBackupRun {
  id: string;
  trigger: string;
  startedAt: string;
  finishedAt: string;
  ok: boolean;
  rowCount?: number;
  sizeBytes?: number;
  error?: string;
}

export interface ClientBackupFile {
  exists: boolean;
  sizeBytes: number;
  modifiedAt: string | null;
  damaged: boolean;
  problemMessage?: string;
  header: { createdAt: string; trigger: string; rowCount: number; checksum: string } | null;
}

export interface ClientBackup {
  previous: ClientBackupFile;
  file: {
    exists: boolean;
    sizeBytes: number;
    modifiedAt: string | null;
    damaged: boolean;
    problemMessage?: string;
    header: { createdAt: string; trigger: string; rowCount: number; checksum: string } | null;
  };
  filePath: string;
  lastRun: ClientBackupRun | null;
  lastSuccessfulRun: ClientBackupRun | null;
  recentRuns: ClientBackupRun[];
  settings: { dailyAt: string; onSettingsChange: boolean; onAppClose: boolean };
  /** What this copy covers: the data that reached the server, not the shop's disk. */
  scope: 'server-synced-data';
}

export async function getClientBackup(companyId: string): Promise<ClientBackup> {
  const { data } = await http.get(`${PREFIX}/clients/${companyId}/backup`);
  return data.data.backup as ClientBackup;
}

export async function triggerClientBackup(companyId: string, reason: string) {
  const { data } = await http.post(`${PREFIX}/clients/${companyId}/backup`, { reason });
  return data.data.run as ClientBackupRun;
}

export async function restoreClientBackup(
  companyId: string,
  body: { reason: string; confirmCompanyId: string; generation?: 'current' | 'previous' },
) {
  const { data } = await http.post(`${PREFIX}/clients/${companyId}/backup/restore`, body);
  return data.data as {
    createdAt: string;
    generation: 'current' | 'previous';
    restoredCollections: number;
    restoredRows: number;
  };
}

export async function downloadClientBackup(companyId: string, filename: string): Promise<void> {
  const response = await http.get(`${PREFIX}/clients/${companyId}/backup/download`, {
    responseType: 'blob',
  });
  const url = URL.createObjectURL(response.data as Blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
