import { useCallback, useMemo, useRef, useState } from 'react';
import { client } from '../../platform/api-client';
import { ApiEndpoints } from '../../platform/endpoints';
import { useSessionPermissions } from '../../permissions/session-permissions';
import { useT, useLocale } from '../../i18n';

/**
 * The menu import, in the one place both shells render.
 *
 * A shop moves its menu in from a sheet, and the sheet is the only thing that
 * decides what gets created. The screen therefore has one shape, and it is the
 * shape the server enforces:
 *
 *  1. download the template this shop's own units, categories and tax categories
 *     generated, so the columns match the importer;
 *  2. upload it and read the preview, which writes nothing;
 *  3. commit, sending back the hash of the bytes that were previewed.
 *
 * The hash is the point: a shop that edits the file between preview and commit
 * is refused rather than importing rows nobody looked at, so the screen carries
 * it and says so when the server refuses.
 */

export interface MenuImportCounts {
  create: number;
  update: number;
  skip: number;
  error: number;
}

export interface MenuImportIssue {
  code: string;
  rowNumber?: number;
  column?: string;
  message?: { ar?: string; en?: string } | string;
}

export interface MenuImportRow {
  rowNumber: number;
  action: 'create' | 'update' | 'skip' | 'error';
  productName?: string | null;
  issues?: MenuImportIssue[];
}

export interface MenuImportPreview {
  fileName: string;
  sheetHash: string;
  singleSheet: boolean;
  importable: boolean;
  counts: MenuImportCounts;
  issues: MenuImportIssue[];
  rows: MenuImportRow[];
}

/** One line that says what the sheet will do, from the counts the server sent. */
export function menuImportSummary(counts: MenuImportCounts): string {
  return `${counts.create} + ${counts.update} · ${counts.skip} = · ${counts.error} !`;
}

/**
 * Whether the commit may be offered: the server said the sheet is importable and
 * the screen still holds the hash of the exact bytes it previewed.
 */
export function canCommit(preview: MenuImportPreview | null, hash: string | null): boolean {
  if (!preview || !hash) return false;
  if (!preview.importable) return false;
  return preview.sheetHash === hash;
}

function issueText(issue: MenuImportIssue, locale: 'ar' | 'en'): string {
  const message = issue.message;
  if (typeof message === 'string') return message;
  const localized = message?.[locale] ?? message?.ar ?? message?.en;
  if (localized) return localized;
  return issue.column ? `${issue.code} (${issue.column})` : issue.code;
}

export function MenuImportScreen(): React.ReactElement {
  const t = useT();
  const { locale } = useLocale();
  const permissions = useSessionPermissions();
  const fileInput = useRef<HTMLInputElement>(null);

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<MenuImportPreview | null>(null);
  const [busy, setBusy] = useState<'idle' | 'previewing' | 'committing' | 'downloading'>('idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const mayImport = permissions.can('catalog.create');
  const mayRead = permissions.can('catalog.view');

  const downloadTemplate = useCallback(async () => {
    setBusy('downloading');
    setError(null);
    try {
      const response = await client.get(ApiEndpoints.MenuImportTemplate, { responseType: 'blob' });
      const url = URL.createObjectURL(response.data as Blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'menu-template.xlsx';
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError(t('menuImport.templateFailed'));
    } finally {
      setBusy('idle');
    }
  }, [t]);

  const runPreview = useCallback(async () => {
    if (!file) return;
    setBusy('previewing');
    setError(null);
    setNotice(null);
    setPreview(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('locale', locale);
      const response = await client.post(ApiEndpoints.MenuImportPreview, form);
      setPreview(response.data?.data as MenuImportPreview);
    } catch {
      setError(t('menuImport.previewFailed'));
    } finally {
      setBusy('idle');
    }
  }, [file, locale, t]);

  const commit = useCallback(async () => {
    if (!file || !preview) return;
    setBusy('committing');
    setError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('locale', locale);
      // The hash of the bytes that were previewed: the server refuses a different
      // file, which is what stops an import nobody reviewed.
      form.append('sheetHash', preview.sheetHash);
      await client.post(ApiEndpoints.MenuImportCommit, form);
      setNotice(t('menuImport.committed'));
      setPreview(null);
      setFile(null);
      if (fileInput.current) fileInput.current.value = '';
    } catch {
      setError(t('menuImport.commitFailed'));
    } finally {
      setBusy('idle');
    }
  }, [file, locale, preview, t]);

  const problems = useMemo(
    () => (preview?.rows ?? []).filter((row) => row.action === 'error'),
    [preview],
  );

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('menuImport.title')}</h1>
          <p className="page-subtitle">{t('menuImport.subtitle')}</p>
        </div>
        {mayRead && (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void downloadTemplate()}
            disabled={busy === 'downloading'}
          >
            {t('menuImport.downloadTemplate')}
          </button>
        )}
      </div>

      {!mayImport && <div className="error-banner">{t('menuImport.noPermission')}</div>}
      {notice && <div className="info-banner">{notice}</div>}
      {error && <div className="error-banner">{error}</div>}

      {mayImport && (
        <div className="card">
          <div className="card-body row" style={{ gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            <input
              ref={fileInput}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={(event) => {
                setFile(event.target.files?.[0] ?? null);
                setPreview(null);
                setNotice(null);
              }}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={!file || busy !== 'idle'}
              onClick={() => void runPreview()}
            >
              {busy === 'previewing' ? t('common.loading') : t('menuImport.preview')}
            </button>
          </div>
        </div>
      )}

      {preview && (
        <div className="card" style={{ marginBlockStart: 'var(--space-3)' }}>
          <div className="card-header">
            <h2 className="card-title">{preview.fileName}</h2>
            <span className="section-label">{menuImportSummary(preview.counts)}</span>
          </div>
          <div className="card-body">
            {!preview.singleSheet && (
              <div className="error-banner">{t('menuImport.multiSheet')}</div>
            )}
            <p className="page-subtitle">
              {t('menuImport.counts', {
                create: preview.counts.create,
                update: preview.counts.update,
                skip: preview.counts.skip,
                error: preview.counts.error,
              })}
            </p>

            {problems.length > 0 && (
              <ul className="list">
                {problems.slice(0, 50).map((row) => (
                  <li key={row.rowNumber}>
                    {t('menuImport.row')} {row.rowNumber}
                    {row.productName ? ` · ${row.productName}` : ''}
                    {': '}
                    {(row.issues ?? []).map((issue) => issueText(issue, locale as 'ar' | 'en')).join(' · ')}
                  </li>
                ))}
              </ul>
            )}

            <button
              type="button"
              className="btn btn-primary"
              style={{ marginBlockStart: 'var(--space-3)' }}
              disabled={!canCommit(preview, preview.sheetHash) || busy !== 'idle'}
              onClick={() => void commit()}
            >
              {busy === 'committing' ? t('common.loading') : t('menuImport.commit')}
            </button>
            {!preview.importable && <p className="section-label">{t('menuImport.notImportable')}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
