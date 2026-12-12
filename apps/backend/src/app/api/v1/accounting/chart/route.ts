import { NextRequest, NextResponse } from 'next/server';
import { getCompanyId } from '../../../../../lib/auth';
import {
  assertAccountingPermission,
  getAccountingActorId,
} from '../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../lib/accounting-deps';
import { handleAccountingError } from '../accounting-http';
import { ValidationError } from '../../../../../lib/errors';
import { CreateAccountSchema } from '../accounting.schemas';

/** شجرة الحسابات: the chart as a tree, with the owner's spending categories. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.view');
    const companyId = getCompanyId(request);
    const view = await getAccountingDeps().chart.execute({ companyId });
    return NextResponse.json({ success: true, data: view });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}

/** An account the owner adds. Refused if the code is taken or the parent is wrong. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.chart.manage');
    const body: unknown = await request.json();
    const parsed = CreateAccountSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const account = await getAccountingDeps().createAccount.execute({
      companyId: getCompanyId(request),
      code: parsed.data.code,
      name: parsed.data.name,
      nameEn: parsed.data.nameEn ?? null,
      type: parsed.data.type,
      parentId: parsed.data.parentId ?? null,
      role: (parsed.data.role ?? null) as never,
      actorUserId: getAccountingActorId(request),
    });
    return NextResponse.json({ success: true, data: account.toProps() }, { status: 201 });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
