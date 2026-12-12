/**
 * Server-side sales settings.
 *
 * These are company controls, not request parameters. The refund approval
 * threshold decides whether a refund needs a second pair of eyes, so it is read
 * from the server's configuration and never from the body of the request that
 * asks for the refund.
 *
 * Default is 0 piasters: with nothing configured, every refund needs approval.
 * A shop that wants cashiers to refund small amounts directly sets
 * SALES_REFUND_APPROVAL_THRESHOLD_PIASTERS to that ceiling in piasters.
 */
export function refundApprovalThresholdPiasters(): number {
  const raw = process.env.SALES_REFUND_APPROVAL_THRESHOLD_PIASTERS?.trim();
  if (!raw) return 0;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

/**
 * Whether a cashier may change a price or a quantity on the sale screen.
 *
 * Off unless the shop has switched it on. Every override is recorded
 * append-only with the user, the line, the old value, the new value and the
 * time, so enabling it never costs the shop the history.
 *
 * The master settings panel owns the switch; until that resolver lands, the
 * server reads SALES_ALLOW_LINE_OVERRIDES here.
 */
export function lineOverridesEnabled(): boolean {
  return process.env.SALES_ALLOW_LINE_OVERRIDES?.trim().toLowerCase() === 'true';
}

/**
 * What a credit sale does when it would take the customer past their limit.
 *
 * 'refuse' is the default and the safe answer. 'allow_with_approval' lets the
 * sale through only with a named approver, which is recorded on the charge.
 * Per client, as every option is.
 */
export function creditSalePolicy(): 'refuse' | 'allow_with_approval' {
  return process.env.SALES_CREDIT_POLICY?.trim().toLowerCase() === 'allow_with_approval'
    ? 'allow_with_approval'
    : 'refuse';
}
