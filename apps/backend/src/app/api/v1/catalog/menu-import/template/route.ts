import { NextRequest, NextResponse } from 'next/server';
import { GetMenuImportTemplateUseCase } from '@packages/application-catalog';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { handleApiError } from '../../../../../../lib/errors';
import { getCompanyId } from '../../../../../../lib/auth';
import { MongoMenuCatalogReader, XlsxMenuTemplateWriter } from '../../../../../../lib/menu-import';

/**
 * The menu import template, generated from the same column table the importer
 * parses with and from this shop's own units, categories and tax categories.
 *
 * Generated per request rather than served as a file: a static template would
 * list another shop's units, and a template that disagrees with the importer is
 * the failure this feature exists to avoid.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.view');

    const companyId = getCompanyId(request);
    const locale = (request.headers.get('accept-language') ?? '').toLowerCase().startsWith('en') ? 'en' : 'ar';

    const useCase = new GetMenuImportTemplateUseCase(new MongoMenuCatalogReader(), new XlsxMenuTemplateWriter());
    const file = await useCase.execute({ companyId, locale });

    return new NextResponse(Buffer.from(file.bytes), {
      status: 200,
      headers: {
        'Content-Type': file.contentType,
        'Content-Disposition': `attachment; filename="${file.fileName}"`,
        'Content-Length': String(file.bytes.length),
      },
    });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
