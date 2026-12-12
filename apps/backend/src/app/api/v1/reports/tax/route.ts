import { NextRequest, NextResponse } from 'next/server';
import { assertReportsPermission, getCompanyId } from '../../../../../lib/reports-permissions';
import { handleApiError } from '../../../../../lib/errors';
import {
  TaxEtaReport,
  TaxEtaInput,
  MongoReportTaxLineRepository,
} from '@packages/application-reports';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertReportsPermission(request, 'reports.view.financial');

    const url = new URL(request.url);
    const companyId = getCompanyId(request);
    const year = parseInt(url.searchParams.get('year') ?? new Date().getFullYear().toString(), 10);
    const month = parseInt(url.searchParams.get('month') ?? (new Date().getMonth() + 1).toString(), 10);

    // Built from sold lines rather than from tenders: the treatment each line
    // was sold under is what the report has to state.
    const report = new TaxEtaReport(new MongoReportTaxLineRepository());
    const result = await report.execute({ companyId, year, month } as TaxEtaInput);

    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
