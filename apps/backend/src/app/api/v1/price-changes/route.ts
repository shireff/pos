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
  RequestPriceChangeSchema,
} from './price-changes.schemas';

const repo = new MongoPriceChangeRepository();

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
