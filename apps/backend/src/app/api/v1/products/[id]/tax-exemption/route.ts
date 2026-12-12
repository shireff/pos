import { NextRequest, NextResponse } from 'next/server';
import {
  ClearProductTaxExemptionUseCase,
  SetProductTaxExemptionUseCase,
} from '@packages/application-catalog';
import { TAX_MARKETS, type TaxMarket } from '@packages/domain-tax';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../../../lib/errors';
import { MongoProductRepository } from '../../../../../../lib/mongo-catalog-repository';
import { MongoSettingsRepository } from '../../../../../../lib/settings-repository';
import { recordAuditEntry } from '../../../../../../lib/audit-log';
import { getAuthContext, getCompanyId } from '../../../../../../lib/auth';

/** The audit port the catalog use cases call, backed by the tenant's audit log. */
function auditPort(request: NextRequest) {
  return {
    record: async (entry: {
      companyId: string;
      productId: string;
      action: 'tax_exemption_set' | 'tax_exemption_cleared';
      actorUserId: string;
      market: TaxMarket | null;
      entryCode: string | null;
      treatment: 'exempt' | 'zero_rated' | null;
      effectiveFrom: string | null;
      at: string;
    }): Promise<void> => {
      await recordAuditEntry(request, {
        actionCode:
          entry.action === 'tax_exemption_set' ? 'tax.product_exempted' : 'tax.product_exemption_cleared',
        entityType: 'product',
        entityId: entry.productId,
        before:
          entry.action === 'tax_exemption_cleared'
            ? { exempt: true, entryCode: entry.entryCode, treatment: entry.treatment }
            : { exempt: false },
        after:
          entry.action === 'tax_exemption_set'
            ? {
                exempt: true,
                market: entry.market,
                entryCode: entry.entryCode,
                treatment: entry.treatment,
                effectiveFrom: entry.effectiveFrom,
              }
            : { exempt: false },
      });
    },
  };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.view');
    const { id } = await context.params;
    const product = await new MongoProductRepository().findById(id, getCompanyId(request));
    if (!product) return NextResponse.json({ success: false, error: 'Not found' }, { status: 404 });
    return NextResponse.json({ success: true, data: { taxExemption: product.taxExemption } });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.edit');
    const { id } = await context.params;
    const body = (await request.json()) as { market?: string; entryCode?: string };
    if (!body.market || !(body.market in TAX_MARKETS))
      throw new ValidationError('market must be one of EG or SA');
    if (!body.entryCode) throw new ValidationError('entryCode is required');

    const companyId = getCompanyId(request);
    const { userId } = getAuthContext(request);
    const useCase = new SetProductTaxExemptionUseCase(
      new MongoProductRepository(),
      new MongoSettingsRepository(),
      auditPort(request),
    );

    const product = await useCase.execute({
      companyId,
      productId: id,
      market: body.market as TaxMarket,
      entryCode: body.entryCode,
      actorUserId: userId,
    });

    return NextResponse.json(
      { success: true, data: { taxExemption: product.taxExemption } },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.edit');
    const { id } = await context.params;
    const { userId } = getAuthContext(request);

    const useCase = new ClearProductTaxExemptionUseCase(
      new MongoProductRepository(),
      auditPort(request),
    );
    await useCase.execute({
      companyId: getCompanyId(request),
      productId: id,
      actorUserId: userId,
    });

    return NextResponse.json({ success: true, data: { taxExemption: null } }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
