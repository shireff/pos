import { MongoClient } from 'mongodb';
import { readDesktopConfig } from './config';
import { assertDataRootReady, DataRootUnavailableError } from './startup-guard';
import { layoutFor, resolveDataRoot } from './paths';
import { hasInstalledLicense, readInstalledLicense } from './license-file';

export interface DoctorCheck {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly ok: boolean;
}

export interface DoctorReport {
  readonly ok: boolean;
  readonly dataRoot: string;
  readonly checks: DoctorCheck[];
  readonly company: {
    readonly id: string;
    readonly name: string;
    readonly currency: string;
    readonly language: string;
    readonly timezone: string;
  } | null;
  /** What the shop should see on its screens, taken from the local row. */
  readonly expected: { readonly currency: string; readonly language: string; readonly timezone: string } | null;
  readonly failure: string | null;
}

export interface DoctorOptions {
  readonly root?: string;
  readonly uri?: string;
  readonly dbName?: string;
  readonly timeoutMs?: number;
}

/**
 * The installation check a tester runs on a real machine.
 *
 * It answers the question the owner actually cares about: does this install, with
 * no network, hold its own shop's currency and language locally? It uses the same
 * startup guard the app uses and reads the company row with the same query the
 * Tauri command runs, so a PASS means the data the screens need is on the disk and
 * readable — not that an HTTP call succeeded.
 */
export async function runDoctor(options: DoctorOptions = {}): Promise<DoctorReport> {
  const root = options.root ?? resolveDataRoot();
  const checks: DoctorCheck[] = [];
  const fail = (failure: string): DoctorReport => ({
    ok: false,
    dataRoot: root,
    checks,
    company: null,
    expected: null,
    failure,
  });

  try {
    assertDataRootReady(root);
    checks.push({ id: 'data-root', label: 'Data folder', value: root, ok: true });
  } catch (error) {
    const message = error instanceof DataRootUnavailableError ? error.userMessage : String(error);
    checks.push({ id: 'data-root', label: 'Data folder', value: root, ok: false });
    return fail(message);
  }

  const layout = layoutFor(root);
  const config = readDesktopConfig(layout);
  if (!config) return fail('The desktop configuration is missing from the data folder.');
  checks.push({
    id: 'config',
    label: 'Configuration',
    value: `${config.database.uri}/${config.database.name}`,
    ok: true,
  });

  const uri = options.uri ?? config.database.uri;
  const dbName = options.dbName ?? config.database.name;
  const client = new MongoClient(uri, {
    serverSelectionTimeoutMS: options.timeoutMs ?? 3_000,
    connectTimeoutMS: options.timeoutMs ?? 3_000,
  });

  try {
    await client.connect();
    await client.db(dbName).command({ ping: 1 });
    checks.push({ id: 'database', label: 'Local database', value: `${uri} reachable`, ok: true });

    const row = await client.db(dbName).collection('companies').findOne({
      is_deleted: { $ne: true },
    });
    if (!row) {
      checks.push({ id: 'company', label: 'Company row', value: 'none yet', ok: false });
      return fail(
        'The local database has no company row yet. It arrives with the first sync; a shop that has never synced shows defaults instead of its own currency and language.',
      );
    }

    const company = {
      id: String(row._id),
      name: String(row.name ?? ''),
      currency: String(row.default_currency ?? ''),
      language: String(row.default_language ?? ''),
      timezone: String(row.timezone ?? ''),
    };
    checks.push({ id: 'company', label: 'Company', value: `${company.name} (${company.id})`, ok: true });
    checks.push({ id: 'currency', label: 'Currency', value: `${company.currency} (from the local row)`, ok: company.currency.length > 0 });
    checks.push({ id: 'language', label: 'Language', value: `${company.language} (from the local row)`, ok: company.language.length > 0 });
    checks.push({ id: 'timezone', label: 'Timezone', value: `${company.timezone} (from the local row)`, ok: company.timezone.length > 0 });

    // The licence is reported, not enforced here: the app enforces it at
    // registration and at sale time, and this check only says what is on disk.
    if (hasInstalledLicense({ layout })) {
      const publicKey = process.env.SMART_RETAIL_LICENSE_PUBLIC_KEY ?? '';
      const keyId = process.env.SMART_RETAIL_LICENSE_KEY_ID ?? 'platform-license-key-1';
      if (publicKey) {
        const licence = await readInstalledLicense({ layout, publicKey, keyId });
        checks.push({
          id: 'licence',
          label: 'Licence',
          value: `${licence.status}${licence.validTo ? `, valid to ${licence.validTo}` : ''}`,
          ok: licence.canSell,
        });
      } else {
        checks.push({
          id: 'licence',
          label: 'Licence',
          value: 'file installed, not verified (no public key given)',
          ok: true,
        });
      }
    } else {
      checks.push({ id: 'licence', label: 'Licence', value: 'no licence file installed', ok: true });
    }

    const cloudConfigured = Boolean(config.cloud.atlasUri || config.cloud.supabaseUrl);
    checks.push({
      id: 'cloud',
      label: 'Cloud',
      value: cloudConfigured ? 'configured (optional)' : 'not configured, app runs offline',
      ok: true,
    });

    const ok = checks.every((check) => check.ok);
    return {
      ok,
      dataRoot: root,
      checks,
      company,
      expected: { currency: company.currency, language: company.language, timezone: company.timezone },
      failure: ok ? null : 'One or more checks failed.',
    };
  } catch (error) {
    checks.push({ id: 'database', label: 'Local database', value: `${uri} unreachable`, ok: false });
    return fail(
      `The local database could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    await client.close().catch(() => undefined);
  }
}

/** The report as the tester reads it, ending in one pass/fail line. */
export function formatDoctorReport(report: DoctorReport): string {
  const lines = [
    'Smart Retail OS — installation check',
    `Data folder: ${report.dataRoot}`,
    '',
    ...report.checks.map(
      (check) => `${check.ok ? 'ok  ' : 'FAIL'}  ${check.label.padEnd(16)} ${check.value}`,
    ),
  ];
  if (report.expected) {
    lines.push(
      '',
      `The screens should show: ${report.expected.currency}, ${report.expected.language}, ${report.expected.timezone}`,
    );
  }
  if (!report.ok && report.failure) lines.push('', report.failure);
  lines.push('', report.ok ? 'RESULT: PASS' : 'RESULT: FAIL');
  return lines.join('\n');
}
