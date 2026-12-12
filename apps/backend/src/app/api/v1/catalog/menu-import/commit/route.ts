import { NextRequest, NextResponse } from 'next/server';
import { CommitMenuImportUseCase } from '@packages/application-catalog';
import { assertCatalogPermission } from '../../../../../../lib/catalog-permissions';
import { ValidationError, handleApiError } from '../../../../../../lib/errors';
import { getAuthContext, getCompanyId } from '../../../../../../lib/auth';
import { recordAuditEntry } from '../../../../../../lib/audit-log';
import {
  MongoMenuCatalogReader,
  MongoMenuImportWriter,
  WorkbookMenuImportSourceReader,
} from '../../../../../../lib/menu-import';
import { MongoSettingReader } from '../../../../../../lib/settings-reader';

/**
 * Applies a previewed menu sheet.
 *
 * The file is uploaded again rather than a plan being posted back: the server
 * re-reads and re-plans it, then checks the hash the preview returned. What gets
 * written is therefore exactly the sheet the shop confirmed, and the whole change
 * set is applied in one transaction or not at all.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.create');

    const companyId = getCompanyId(request);
    const actor = getAuthContext(request);
    const form = await request.formData();
    const file = form.get('file');
    const confirmedSheetHash = form.get('sheetHash');

    if (!(file instanceof File)) throw new ValidationError('A menu sheet file is required.');
    if (typeof confirmedSheetHash !== 'string' || confirmedSheetHash === '') {
      throw new ValidationError('The preview hash is required; preview the sheet again.');
    }

    const locale = form.get('locale') === 'en' ? 'en' : 'ar';
    // Numbering is a setting, not a field on the upload: the shop chose automatic
    // or manual once, and an import cannot quietly disagree with that choice.
    const numberingSetting = await new MongoSettingReader().readSetting('catalog.numbering.mode', companyId);
    const numbering = numberingSetting.value === 'manual' ? 'manual' : 'automatic';
    const bytes = new Uint8Array(await file.arrayBuffer());

    const useCase = new CommitMenuImportUseCase(
      new WorkbookMenuImportSourceReader(),
      new MongoMenuCatalogReader(),
      new MongoMenuImportWriter(),
    );
    const result = await useCase.execute({
      companyId,
      bytes,
      fileName: file.name,
      locale,
      numbering,
      applyQuantityToStock: false,
      confirmedSheetHash,
      importedBy: actor.userId,
    });

    // The audit entry records who imported and how many rows, which is the
    // question asked weeks later when the prices look wrong.
    await recordAuditEntry(request, {
      actionCode: 'catalog.menu_imported',
      entityType: 'Catalog',
      entityId: result.sheetHash,
      after: {
        fileName: file.name,
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        failed: result.failed,
        numbering,
      },
    });

    return NextResponse.json({ success: true, data: result }, { status: 200 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
