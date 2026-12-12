import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../../lib/auth';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { getEInvoicingDeps } from '../../../../../../lib/e-invoicing-deps';
import { toApiError } from '../../../../../../lib/e-invoicing-http';
import { requireBranchId } from '../../../../../../lib/e-invoicing-requests';

const STEPS = ['csr', 'compliance-csid', 'compliance-check', 'production-csid'] as const;

/**
 * One onboarding step per call (docs/Zatca.md §7).
 *
 * Steps are separate calls rather than one transaction because onboarding is
 * interrupted in real life: the OTP comes from a portal the owner has to log into
 * and expires in an hour. Each step stores the branch's new state, so a branch
 * that stopped after the CSR continues from there.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ step: string }> },
): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const step = (await context.params).step;
    if (!STEPS.includes(step as (typeof STEPS)[number])) {
      throw new ValidationError(`Unknown onboarding step "${step}".`);
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const branchId = requireBranchId(body.branchId);
    const deps = getEInvoicingDeps();

    switch (step) {
      case 'csr': {
        const result = await deps.generateCsr.execute({ companyId, branchId });
        return NextResponse.json({ success: true, data: result });
      }
      case 'compliance-csid': {
        const otp = typeof body.otp === 'string' ? body.otp : '';
        const certificate = await deps.requestComplianceCsid.execute({ companyId, branchId, otp });
        // The secret never leaves the server: only the fact of the certificate.
        return NextResponse.json({
          success: true,
          data: { kind: certificate.kind, requestId: certificate.requestId, issuedAt: certificate.issuedAt },
        });
      }
      case 'compliance-check': {
        const result = await deps.runComplianceCheck.execute({ companyId, branchId });
        return NextResponse.json({ success: true, data: result });
      }
      default: {
        const certificate = await deps.requestProductionCsid.execute({ companyId, branchId });
        return NextResponse.json({
          success: true,
          data: { kind: certificate.kind, requestId: certificate.requestId, issuedAt: certificate.issuedAt },
        });
      }
    }
  } catch (error) {
    return handleApiError(toApiError(error) as never, request);
  }
}
