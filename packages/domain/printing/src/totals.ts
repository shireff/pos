/**
 * Totals checking (Printing.md §1.4).
 *
 * The print layer does not recompute the money: it prints the four figures the
 * sale states. That is only safe if the four agree, and nothing used to check
 * that, so an inconsistent sale printed a tax invoice whose own arithmetic was
 * wrong, silently, on every output.
 *
 * A check that only throws is not enough for the person at the counter. This
 * module answers a question instead of raising an alarm: `checkInvoiceTotals`
 * returns either a pass (with any rounding it absorbed) or a problem that says
 * which figure is wrong, what the right value would be, and what to do next, in
 * both languages. A caller can react to the code without reading the message.
 *
 * The order of operations, which is also the order the printed rows follow:
 *
 *   1. the discount comes off the items total,
 *   2. tax is charged on the discounted taxable amount, not on the subtotal,
 *   3. an exempt line is not in the taxable amount at all,
 *   4. the grand total is what is actually owed: taxable amount + tax.
 *
 * Rounding: a difference of up to one piaster is absorbed rather than reported.
 * Egyptian VAT at 14% lands on fractions of a piaster on most baskets, and the
 * line-level rounding that produces a one-piaster gap is correct behaviour, not a
 * defect. The absorbed amount is returned so it can be logged; anything larger
 * is a real disagreement and is reported.
 */

/** Money is in piasters (1/100 EGP); this is the deliberate rounding allowance. */
export const TOTALS_ROUNDING_TOLERANCE_PIASTERS = 1;

/** A user-facing string in the two languages the shops print in. */
export interface LocalizedText {
  readonly ar: string;
  readonly en: string;
}

/**
 * What is wrong, in a form a caller can branch on. Published from the package
 * index: the sale-completion lane uses these codes to refuse a sale before
 * anything is written, and the print lane uses them to keep the sale open.
 */
export type TotalsProblemCode =
  | 'discount-exceeds-subtotal'
  | 'negative-total'
  | 'exempt-line-in-taxed-invoice'
  | 'tax-rate-mismatch'
  | 'figures-do-not-reconcile';

/** The five figures the check works from, after the order above is applied. */
export interface TotalsFigures {
  readonly subtotalPiasters: number;
  readonly discountPiasters: number;
  /** Subtotal minus discount minus exempt lines: the amount the rate applies to. */
  readonly taxableBasePiasters: number;
  readonly taxPiasters: number;
  readonly grandTotalPiasters: number;
}

/** Everything a caller needs to react, explain and investigate. */
export interface TotalsProblem {
  readonly code: TotalsProblemCode;
  readonly figures: TotalsFigures;
  /** Grand total implied by the other figures. */
  readonly impliedGrandTotalPiasters: number;
  /** Stated grand total minus the implied one; the size of the disagreement. */
  readonly differencePiasters: number;
  /** What is wrong, in words a cashier understands. */
  readonly message: LocalizedText;
  /** What to do next, in the same words. */
  readonly action: LocalizedText;
}

export type TotalsCheck =
  | { readonly ok: true; readonly absorbedRoundingPiasters: number }
  | { readonly ok: false; readonly problem: TotalsProblem };

export interface TotalsInput {
  readonly subtotalPiasters: number;
  readonly discountPiasters?: number;
  readonly taxPiasters?: number;
  readonly grandTotalPiasters: number;
  /**
   * The tenant's configured VAT rate, when the caller knows it. With a rate the
   * check can name a wrong tax figure instead of reporting that the total does
   * not add up.
   */
  readonly vatRatePercent?: number;
  /** Sum of the line totals marked exempt from tax. */
  readonly exemptLineTotalPiasters?: number;
}

/**
 * Grand total implied by the other figures, in piasters.
 *
 * Exempt goods are still paid for: the exemption takes them out of the amount the
 * rate is applied to, not out of the bill. So the implied total is subtotal minus
 * discount plus tax, and the exempt total appears only in `taxableBasePiasters`.
 */
export function expectedGrandTotalPiasters(input: {
  subtotalPiasters: number;
  discountPiasters?: number;
  taxPiasters?: number;
}): number {
  const discount = input.discountPiasters ?? 0;
  const tax = input.taxPiasters ?? 0;
  return input.subtotalPiasters - discount + tax;
}

/** The amount the tax rate applies to. */
export function taxableBasePiasters(input: {
  subtotalPiasters: number;
  discountPiasters?: number;
  exemptLineTotalPiasters?: number;
}): number {
  return input.subtotalPiasters - (input.discountPiasters ?? 0) - (input.exemptLineTotalPiasters ?? 0);
}

const money = (piasters: number): string => (piasters / 100).toFixed(2);

function problemFor(
  code: TotalsProblemCode,
  figures: TotalsFigures,
  impliedGrandTotalPiasters: number,
  message: LocalizedText,
  action: LocalizedText,
): TotalsCheck {
  return {
    ok: false,
    problem: {
      code,
      figures,
      impliedGrandTotalPiasters,
      differencePiasters: figures.grandTotalPiasters - impliedGrandTotalPiasters,
      message,
      action,
    },
  };
}

/**
 * Checks the four figures against each other and against the configured rate.
 *
 * Never throws: a sale with a problem is an ordinary state that a caller has to
 * handle, not an exception.
 */
export function checkInvoiceTotals(input: TotalsInput): TotalsCheck {
  const discount = input.discountPiasters ?? 0;
  const tax = input.taxPiasters ?? 0;
  const exempt = input.exemptLineTotalPiasters ?? 0;
  const base = input.subtotalPiasters - discount - exempt;
  const figures: TotalsFigures = {
    subtotalPiasters: input.subtotalPiasters,
    discountPiasters: discount,
    taxableBasePiasters: base,
    taxPiasters: tax,
    grandTotalPiasters: input.grandTotalPiasters,
  };
  const implied = expectedGrandTotalPiasters(input);
  const rate = input.vatRatePercent;

  if (discount > input.subtotalPiasters) {
    return problemFor(
      'discount-exceeds-subtotal',
      figures,
      implied,
      {
        ar: `الخصم ${money(discount)} أكبر من إجمالي الأصناف ${money(input.subtotalPiasters)}.`,
        en: `The discount ${money(discount)} is larger than the items total ${money(input.subtotalPiasters)}.`,
      },
      {
        ar: 'راجع قيمة الخصم ثم أعد المحاولة. لم يُطبع شيء ولم تُفقد الفاتورة.',
        en: 'Check the discount, then try again. Nothing was printed and the sale is still open.',
      },
    );
  }

  if (input.grandTotalPiasters < 0) {
    return problemFor(
      'negative-total',
      figures,
      implied,
      {
        ar: `إجمالي الفاتورة بالسالب (${money(input.grandTotalPiasters)}).`,
        en: `The invoice total is negative (${money(input.grandTotalPiasters)}).`,
      },
      {
        ar: 'راجع الخصم والضريبة ثم أعد المحاولة. لم يُطبع شيء.',
        en: 'Check the discount and the tax, then try again. Nothing was printed.',
      },
    );
  }

  // An exempt line inside a taxed invoice is legitimate, but the tax must be
  // worked out on the lines that are not exempt. This is the difference between a
  // correct mixed basket and a tax figure that silently includes the exemption.
  if (rate !== undefined && exempt > 0) {
    const correctTax = Math.round((base * rate) / 100);
    const taxOnEverything = Math.round(((input.subtotalPiasters - discount) * rate) / 100);
    if (Math.abs(tax - correctTax) > TOTALS_ROUNDING_TOLERANCE_PIASTERS && Math.abs(tax - taxOnEverything) <= TOTALS_ROUNDING_TOLERANCE_PIASTERS) {
      return problemFor(
        'exempt-line-in-taxed-invoice',
        figures,
        implied,
        {
          ar: `الضريبة محسوبة على إجمالي يشمل صنفًا معفيًا بقيمة ${money(exempt)}.`,
          en: `The tax was worked out on a total that includes an exempt line of ${money(exempt)}.`,
        },
        {
          ar: 'راجع تصنيف الأصناف أو نسبة الضريبة ثم أعد المحاولة. لم يُطبع شيء.',
          en: 'Check the tax category of the items or the tax rate, then try again. Nothing was printed.',
        },
      );
    }
  }

  if (rate !== undefined) {
    const expectedTax = Math.round((base * rate) / 100);
    if (Math.abs(tax - expectedTax) > TOTALS_ROUNDING_TOLERANCE_PIASTERS) {
      return problemFor(
        'tax-rate-mismatch',
        figures,
        implied,
        {
          ar: `الضريبة ${money(tax)} لا تطابق النسبة المعتمدة ${rate}% على المبلغ ${money(base)} (المتوقع ${money(expectedTax)}).`,
          en: `The tax ${money(tax)} does not match the configured rate of ${rate}% on ${money(base)} (expected ${money(expectedTax)}).`,
        },
        {
          ar: 'راجع إعدادات الضريبة أو تصنيف الصنف ثم أعد المحاولة. لم يُطبع شيء.',
          en: 'Check the tax settings or the item category, then try again. Nothing was printed.',
        },
      );
    }
  }

  const difference = input.grandTotalPiasters - implied;
  if (Math.abs(difference) > TOTALS_ROUNDING_TOLERANCE_PIASTERS) {
    return problemFor(
      'figures-do-not-reconcile',
      figures,
      implied,
      {
        ar: `أرقام الفاتورة لا تتطابق: ${money(input.subtotalPiasters)} ناقص ${money(discount)} يساوي ${money(base)}، وبعد إضافة الضريبة ${money(tax)} يجب أن يكون الإجمالي ${money(implied)}، والمكتوب ${money(input.grandTotalPiasters)}.`,
        en: `The invoice does not add up: ${money(input.subtotalPiasters)} minus ${money(discount)} is ${money(base)}, plus tax ${money(tax)} should be ${money(implied)}, but the total says ${money(input.grandTotalPiasters)}.`,
      },
      {
        ar: 'راجع الفاتورة في شاشة البيع ثم أعد الطباعة. لم يُطبع شيء ولم تُفقد الفاتورة.',
        en: 'Check the sale on the register, then print again. Nothing was printed and the sale is still open.',
      },
    );
  }

  // Within the allowance: absorbed on purpose, and reported so it can be logged.
  return { ok: true, absorbedRoundingPiasters: Math.abs(difference) };
}

/**
 * The fail-fast form, for callers that cannot continue without a document. It
 * carries the same structured problem as `checkInvoiceTotals`, so a caller that
 * catches it still gets a code, the figures and both languages.
 */
export class TotalsDoNotReconcileError extends Error {
  public readonly code: TotalsProblemCode;

  public constructor(public readonly problem: TotalsProblem) {
    super(problem.message.en);
    this.name = 'TotalsDoNotReconcileError';
    this.code = problem.code;
  }
}

/** Throws a structured `TotalsDoNotReconcileError` unless the figures agree. */
export function assertTotalsReconcile(input: TotalsInput): void {
  const check = checkInvoiceTotals(input);
  if (!check.ok) throw new TotalsDoNotReconcileError(check.problem);
}
