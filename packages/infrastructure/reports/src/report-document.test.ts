import { describe, it, expect } from 'vitest';
import { buildReportHtml, reportFileName } from './report-document';

describe('report document', () => {
  it('heads the report with the tenant name it is given', () => {
    const html = buildReportHtml({
      reportType: 'daily-sales',
      tenantName: 'Nady Market',
      generatedAt: '2026-12-12T09:00:00.000Z',
      data: [{ total: 100 }],
    });

    expect(html).toContain('<h1>Nady Market</h1>');
    expect(html).not.toContain('Smart Retail OS');
  });

  it('names the downloaded file after the tenant', () => {
    expect(reportFileName('Nady Market', 'daily-sales', 'csv')).toBe('Nady-Market-daily-sales.csv');
    expect(reportFileName('متجر نادي', 'tax', 'pdf')).toBe('متجر-نادي-tax.pdf');
  });

  it('escapes markup in a tenant name rather than injecting it', () => {
    const html = buildReportHtml({ reportType: 'tax', tenantName: '<b>Nady</b>', data: {} });
    expect(html).toContain('&lt;b&gt;Nady&lt;/b&gt;');
  });
});
