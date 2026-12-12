import { recordAuditEntry } from '../../../../../../lib/audit-log';
import { NextRequest, NextResponse } from 'next/server';
import { ArchiveProductUseCase } from '@packages/application-catalog';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { handleApiError } from '../../../../../../lib/errors';
import { MongoProductRepository } from '../../../../../../lib/mongo-catalog-repository';
import { getCompanyId } from '../../../../../../lib/auth';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.delete');

    const { id } = await context.params;

    const companyId = getCompanyId(request);

    const useCase = new ArchiveProductUseCase(new MongoProductRepository());
    const product = await useCase.execute({ companyId, productId: id });

    await recordAuditEntry(request, {
      actionCode: 'product.archived',
      entityType: 'product',
      entityId: product.id,
      before: { archived: false },
      after: { archived: true },
    });

    return NextResponse.json(
      { success: true, data: { isDeleted: product.isDeleted } },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
