import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../lib/auth';
import { handleApiError } from '../../../../lib/errors';
import { getMongoDb } from '../../../../lib/cloud-db';
import { enabledTendersFrom } from '@packages/domain-sales';
import { settingsService } from '../../../../lib/settings';

/**
 * GET /api/v1/company-profile — the company's own settings, for the screens.
 *
 * Currency, language and timezone live on the company document, and the invoice
 * already prints from them. Screens must read the same document instead of
 * naming a symbol, so the shell asks for this once and hands it to the platform
 * context. No default is applied here: a company row without a currency returns
 * null, and the screen shows a gap rather than a guessed price.
 */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    const companyId = getCompanyId(request);
    const db = await getMongoDb();
    const row = await db.collection('companies').findOne({ _id: companyId as never });

    if (!row) return NextResponse.json({ data: null });

    const currencyCode = typeof row.default_currency === 'string' ? row.default_currency.trim() : '';
    if (!currencyCode) return NextResponse.json({ data: null });

    return NextResponse.json({
      data: {
        companyId,
        currencyCode,
        locale: row.default_language === 'en' ? 'en' : 'ar',
        timezone: typeof row.timezone === 'string' ? row.timezone : null,
        // The methods this shop may offer. A row without the field reads as cash
        // and card, the same default the till applies offline.
        enabledTenderTypes: enabledTendersFrom(row),
        // The platform's grant and the owner's switch, resolved together. The
        // shells read this so a print button is not offered for a shop that has
        // not been given printing.
        printingEnabled: await settingsService.isEnabled(companyId, null, 'printing.enabled'),
      },
    });
  } catch (error) {
    return handleApiError(error, request);
  }
}
