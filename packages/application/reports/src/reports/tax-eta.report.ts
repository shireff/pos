import type { MongoReportTaxLineRepository, TaxReportLine } from '../ports';

export interface TaxEtaInput {
  companyId: string;
  year: number;
  month: number;
}

/** One row of the report: a treatment, what it was worth, and what it carried. */
export interface TaxTreatmentBucket {
  treatment: 'standard' | 'exempt' | 'zero_rated';
  /** Line value before tax, after line discounts. */
  netPiasters: number;
  taxPiasters: number;
  lineCount: number;
}

export interface TaxEtaOutput {
  year: number;
  month: number;
  /** Standard-rated tax due. Exempt and zero-rated lines contribute nothing. */
  totalTaxCollected: number;
  byRate: Record<string, number>;
  /** The three buckets, always all three, even when one is empty. */
  buckets: TaxTreatmentBucket[];
  /**
   * What was sold under each exemption, so a shop can show which categories it
   * relied on rather than only a total.
   */
  byExemptionCode: Array<{
    code: string;
    treatment: 'exempt' | 'zero_rated';
    netPiasters: number;
    lineCount: number;
  }>;
}

/**
 * The tax report.
 *
 * Built from sold lines, not from tenders: the previous version summed payment
 * amounts and called that tax collected, which reported turnover as tax and
 * would have overstated a shop's liability by roughly seven times. Tax is a
 * property of what was sold, and the treatment of each line was recorded when
 * the sale happened, so that is what this reads.
 *
 * Exempt and zero-rated turnover are reported apart from the standard-rated
 * base, because they are different lines on a return: the first has no tax and
 * no input-tax recovery, the second is taxable at 0% and keeps recovery.
 */
export class TaxEtaReport {
  constructor(private readonly lineRepo: MongoReportTaxLineRepository) {}

  async execute(input: TaxEtaInput): Promise<TaxEtaOutput> {
    const from = new Date(Date.UTC(input.year, input.month - 1, 1)).toISOString();
    const to = new Date(Date.UTC(input.year, input.month, 1)).toISOString();
    const lines: TaxReportLine[] = await this.lineRepo.findLines(input.companyId, from, to);

    const buckets: TaxTreatmentBucket[] = [
      { treatment: 'standard', netPiasters: 0, taxPiasters: 0, lineCount: 0 },
      { treatment: 'exempt', netPiasters: 0, taxPiasters: 0, lineCount: 0 },
      { treatment: 'zero_rated', netPiasters: 0, taxPiasters: 0, lineCount: 0 },
    ];
    const bucketByTreatment = new Map(buckets.map((bucket) => [bucket.treatment, bucket]));
    const byCode = new Map<string, TaxEtaOutput['byExemptionCode'][number]>();

    for (const line of lines) {
      const bucket = bucketByTreatment.get(line.treatment) ?? bucketByTreatment.get('standard')!;
      bucket.netPiasters += line.netPiasters;
      bucket.taxPiasters += line.taxPiasters;
      bucket.lineCount += 1;

      if (line.treatment !== 'standard' && line.exemptionCode) {
        const row = byCode.get(line.exemptionCode) ?? {
          code: line.exemptionCode,
          treatment: line.treatment,
          netPiasters: 0,
          lineCount: 0,
        };
        row.netPiasters += line.netPiasters;
        row.lineCount += 1;
        byCode.set(line.exemptionCode, row);
      }
    }

    const standard = bucketByTreatment.get('standard')!;
    return {
      year: input.year,
      month: input.month,
      totalTaxCollected: standard.taxPiasters,
      byRate: { standard: standard.taxPiasters },
      buckets,
      byExemptionCode: [...byCode.values()].sort((a, b) => b.netPiasters - a.netPiasters),
    };
  }
}
