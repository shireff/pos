import { NextRequest, NextResponse } from 'next/server';
import { PreviewMenuImportUseCase } from '@packages/application-catalog';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { ValidationError, handleApiError } from '../../../../../../lib/errors';
import { getCompanyId } from '../../../../../../lib/auth';
import {
  MongoMenuCatalogReader,
  WorkbookMenuImportSourceReader,
} from '../../../../../../lib/menu-import';
import { MongoSettingReader } from '../../../../../../lib/settings-reader';

/**
 * Reads an uploaded menu sheet and says what would happen to every row.
 *
 * Writes nothing. The response carries a hash of the uploaded bytes, which the
 * commit sends back: a shop that edits the file between preview and commit gets
 * refused instead of importing rows nobody looked at.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.create');

    const companyId = getCompanyId(request);
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) throw new ValidationError('A menu sheet file is required.');

    const locale = form.get('locale') === 'en' ? 'en' : 'ar';
    // Numbering is a setting, not a field on the upload: the shop chose automatic
    // or manual once, and an import cannot quietly disagree with that choice.
    const numberingSetting = await new MongoSettingReader().readSetting('catalog.numbering.mode', companyId);
    const numbering = numberingSetting.value === 'manual' ? 'manual' : 'automatic';
    const bytes = new Uint8Array(await file.arrayBuffer());

    const useCase = new PreviewMenuImportUseCase(
      new WorkbookMenuImportSourceReader(),
      new MongoMenuCatalogReader(),
    );
    const result = await useCase.execute({
      companyId,
      bytes,
      fileName: file.name,
      locale,
      numbering,
      applyQuantityToStock: false,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          fileName: result.fileName,
          sheetHash: result.sheetHash,
          singleSheet: result.singleSheet,
          importable: result.importable,
          counts: result.counts,
          issues: result.plan.issues,
          rows: result.plan.rows,
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
