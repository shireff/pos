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
