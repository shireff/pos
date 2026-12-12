import { describe, expect, it } from 'vitest';
import { TaxEtaReport } from './reports/tax-eta.report';
import type { MongoReportTaxLineRepository, TaxReportLine } from './ports';

function repo(lines: TaxReportLine[]): MongoReportTaxLineRepository {
  return { findLines: async () => lines } as unknown as MongoReportTaxLineRepository;
}

const line = (over: Partial<TaxReportLine>): TaxReportLine => ({
  orderId: 'o1',
  lineId: 'l1',
  treatment: 'standard',
  exemptionCode: null,
  netPiasters: 10000,
  taxPiasters: 1400,
  soldAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('the tax report', () => {
  it('reports standard tax, and keeps exempt and zero-rated turnover out of it', async () => {
    const report = new TaxEtaReport(
      repo([
        line({ lineId: 'l1', netPiasters: 10000, taxPiasters: 1400 }),
        line({
          lineId: 'l2',
          treatment: 'exempt',
          exemptionCode: 'eg-exempt-19',
          netPiasters: 5000,
          taxPiasters: 0,
        }),
        line({
          lineId: 'l3',
          treatment: 'zero_rated',
          exemptionCode: 'sa-zero-medicines',
          netPiasters: 3000,
          taxPiasters: 0,
        }),
      ]),
    );

    const result = await report.execute({ companyId: 'c1', year: 2026, month: 12 });

    expect(result.totalTaxCollected).toBe(1400);
    const byTreatment = Object.fromEntries(result.buckets.map((b) => [b.treatment, b]));
    expect(byTreatment.standard.netPiasters).toBe(10000);
    expect(byTreatment.exempt.netPiasters).toBe(5000);
    expect(byTreatment.zero_rated.netPiasters).toBe(3000);
    expect(byTreatment.exempt.taxPiasters).toBe(0);
  });

  it('never reports the payment total as tax, which is what it used to do', async () => {
    // A 10,000 sale at 14%: the customer paid 11,400 and the tax is 1,400. The
    // old report returned 11,400 as "tax collected" because it summed tenders.
    const report = new TaxEtaReport(
      repo([line({ lineId: 'l1', netPiasters: 10000, taxPiasters: 1400 })]),
    );
    const result = await report.execute({ companyId: 'c1', year: 2026, month: 12 });

    expect(result.totalTaxCollected).toBe(1400);
    expect(result.totalTaxCollected).not.toBe(11400);
    // And the base it was charged on is reported beside it.
    expect(result.buckets.find((b) => b.treatment === 'standard')?.netPiasters).toBe(10000);
  });

  it('says which exemption entries the shop relied on', async () => {
    const report = new TaxEtaReport(
      repo([
        line({ lineId: 'l1', treatment: 'exempt', exemptionCode: 'eg-exempt-19', netPiasters: 4000, taxPiasters: 0 }),
        line({ lineId: 'l2', treatment: 'exempt', exemptionCode: 'eg-exempt-19', netPiasters: 1000, taxPiasters: 0 }),
        line({ lineId: 'l3', treatment: 'exempt', exemptionCode: 'eg-exempt-32-blood', netPiasters: 2000, taxPiasters: 0 }),
      ]),
    );

    const result = await report.execute({ companyId: 'c1', year: 2026, month: 12 });

    expect(result.byExemptionCode).toEqual([
      { code: 'eg-exempt-19', treatment: 'exempt', netPiasters: 5000, lineCount: 2 },
      { code: 'eg-exempt-32-blood', treatment: 'exempt', netPiasters: 2000, lineCount: 1 },
    ]);
  });

  it('always reports all three buckets, so a missing one is not read as an error', async () => {
    const report = new TaxEtaReport(repo([]));
    const result = await report.execute({ companyId: 'c1', year: 2026, month: 12 });

    expect(result.buckets.map((b) => b.treatment)).toEqual(['standard', 'exempt', 'zero_rated']);
    expect(result.totalTaxCollected).toBe(0);
    expect(result.byExemptionCode).toEqual([]);
  });
});
