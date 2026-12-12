import { TaxRuleSet, type LineExemption, type LineTaxResolution } from '../aggregates';

/**
 * TaxCalculationService provides order-level tax computation.
 * Tax amounts are computed and stored at time of sale — a later rate change
 * never retroactively alters a historical order's recorded tax (BR-TAX-005).
 */
export class TaxCalculationService {
  private readonly ruleSet: TaxRuleSet;
  private readonly mode: 'additive' | 'compound';

  public constructor(ruleSet: TaxRuleSet, mode: 'additive' | 'compound' = 'additive') {
    this.ruleSet = ruleSet;
    this.mode = mode;
  }

  /**
   * Resolves every line, exemption included, keeping the treatment with the
   * amount. This is what the sale path uses: the treatment is written onto the
   * order line, so a reprint or a return never has to re-derive it.
   */
  public resolveLines(
    lines: Array<{
      productVariantId: string;
      categoryId: string | null;
      subtotalPiasters: number;
      exemption?: LineExemption | null;
    }>,
  ): LineTaxResolution[] {
    return lines.map((line) =>
      this.ruleSet.resolveLineTax(
        line.subtotalPiasters,
        line.productVariantId,
        line.categoryId,
        this.mode,
        line.exemption ?? null,
      ),
    );
  }

  /**
   * Calculates the tax amount for each line and returns the per-line tax map.
   */
  public calculateOrderTax(
    lines: Array<{
      productVariantId: string;
      categoryId: string | null;
      subtotalPiasters: number;
    }>,
  ): Map<string, number> {
    const result = new Map<string, number>();
    for (const line of lines) {
      const tax = this.ruleSet.resolveLineTax(
        line.subtotalPiasters,
        line.productVariantId,
        line.categoryId,
        this.mode,
        'exemption' in line ? ((line as { exemption?: LineExemption | null }).exemption ?? null) : null,
      ).taxPiasters;
      result.set(line.productVariantId, tax);
    }
    return result;
  }

  /**
   * Calculates total tax for all lines.
   */
  public calculateTotal(
    lines: Array<{
      productVariantId: string;
      categoryId: string | null;
      subtotalPiasters: number;
    }>,
  ): number {
    let total = 0;
    for (const line of lines) {
      total += this.ruleSet.calculateLineTax(
        line.subtotalPiasters,
        line.productVariantId,
        line.categoryId,
        this.mode,
      );
    }
    return total;
  }
}
