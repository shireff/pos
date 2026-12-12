/**
 * The document around a report: whose report it is, what it covers, and what the
 * file is called.
 *
 * The tenant name is passed in from the single resolver rather than read from a
 * company record here, so a report exported after the license was approved
 * carries the licensed name without this module knowing licensing exists.
 */
export interface ReportDocumentInput {
  reportType: string;
  tenantName: string;
  generatedAt?: string;
  data: unknown;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** The printable report: tenant name first, then the report and its data. */
export function buildReportHtml(input: ReportDocumentInput): string {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  return [
    '<html><body>',
    `<h1>${escapeHtml(input.tenantName)}</h1>`,
    `<h2>${escapeHtml(input.reportType)} Report</h2>`,
    `<p>Generated ${escapeHtml(generatedAt)}</p>`,
    `<pre>${escapeHtml(JSON.stringify(input.data, null, 2))}</pre>`,
    '</body></html>',
  ].join('');
}

/**
 * The download name, which is another place the tenant is visible. Characters
 * that a file system or a Content-Disposition header would choke on are replaced
 * rather than dropped, so an Arabic name survives.
 */
export function reportFileName(tenantName: string, reportType: string, format: string): string {
  const tenant = tenantName
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const report = reportType.replace(/[^\p{L}\p{N}_-]+/gu, '-');
  return `${tenant ? `${tenant}-` : ''}${report}.${format}`;
}
