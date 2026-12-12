import { NextRequest, NextResponse } from 'next/server';
import { getActorId, getCompanyId } from '../../../../lib/auth';
import { recordAuditEntry } from '../../../../lib/audit-log';
import {
  RequestPriceChangeCommand,
} from '@packages/application-tax';
import {
  MongoPriceChangeRepository,
} from '@packages/infrastructure-mongodb';
import { assertPricingPermission } from '../../../../lib/pricing-permissions';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import {
  ListPriceChangesQuerySchema,
  RequestPriceChangeSchema,
} from './price-changes.schemas';

const repo = new MongoPriceChangeRepository();

/**
 * GET /api/v1/price-changes — the change list (API.md §4.7).
 *
 * Both shells list requests and pending approvals from this endpoint; it only
 * served POST, so the pricing screen was empty forever. Gated on pricing.change,
 * the same authority that can request one: there is no separate read code in the
 * permission matrix, and inventing one here would put a code in the matrix that
 * the security lane never defined.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertPricingPermission(request, 'pricing.change');

    const url = new URL(request.url);
    const parsed = ListPriceChangesQuerySchema.safeParse({
      status: url.searchParams.get('status') ?? undefined,
      productId: url.searchParams.get('productId') ?? undefined,
      limit: url.searchParams.get('limit') ?? undefined,
      offset: url.searchParams.get('offset') ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }

    const companyId = getCompanyId(request);
    const { status, productId, limit, offset } = parsed.data;

    const changes = productId
      ? await repo.findByProduct(companyId, productId, status)
      : await repo.findByCompany(companyId, status);

    const page = changes.slice(offset, offset + limit);

    return NextResponse.json(
      { success: true, data: page, total: changes.length, limit, offset },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertPricingPermission(request, 'pricing.change');

    const body: unknown = await request.json();
    const parsed = RequestPriceChangeSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues.map((e: { message: string }) => e.message).join('; '),
      );
    }

    const command = new RequestPriceChangeCommand(repo);
    const priceChange = await command.execute({
      companyId: getCompanyId(request),
      productId: parsed.data.productId,
      variantId: parsed.data.variantId,
      oldPricePiasters: parsed.data.oldPricePiasters,
      newPricePiasters: parsed.data.newPricePiasters,
      requestedByUserId: getActorId(request),
      notes: parsed.data.notes,
      autoApproveThresholdPiasters: parsed.data.autoApproveThresholdPiasters,
    });

    await recordAuditEntry(request, {
      actionCode: 'product.price_changed',
      entityType: 'price_change',
      entityId: priceChange.id,
      before: { oldPricePiasters: parsed.data.oldPricePiasters },
      after: {
        newPricePiasters: parsed.data.newPricePiasters,
        status: priceChange.status,
        requestedByUserId: getActorId(request),
      },
    });

    return NextResponse.json({ success: true, data: priceChange }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
