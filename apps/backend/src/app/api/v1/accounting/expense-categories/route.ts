import { NextRequest, NextResponse } from 'next/server';
import { ExpenseCategory } from '@packages/domain-accounting';
import { getCompanyId } from '../../../../../lib/auth';
import {
  assertAccountingPermission,
  getAccountingActorId,
} from '../../../../../lib/accounting-permissions';
import { getAccountingDeps } from '../../../../../lib/accounting-deps';
import { handleAccountingError } from '../accounting-http';
import { ValidationError } from '../../../../../lib/errors';
import { CreateExpenseCategorySchema } from '../accounting.schemas';

/** What the shop spends on, as the owner names it. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.view');
    const categories = await getAccountingDeps().categories.findByCompany(getCompanyId(request));
    return NextResponse.json({
      success: true,
      data: categories.map((category) => category.toProps()),
    });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}

/** The owner adds a category, and a payment voucher can use it immediately. */
export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertAccountingPermission(request, 'accounting.chart.manage');
    const parsed = CreateExpenseCategorySchema.safeParse(await request.json());
    if (!parsed.success) {
      throw new ValidationError(parsed.error.issues.map((issue) => issue.message).join('; '));
    }
    const companyId = getCompanyId(request);
    const category = ExpenseCategory.create({
      companyId,
      name: parsed.data.name,
      nameEn: parsed.data.nameEn ?? null,
      accountId: parsed.data.accountId,
    });
    await getAccountingDeps().categories.save(category);
    void getAccountingActorId(request);
    return NextResponse.json({ success: true, data: category.toProps() }, { status: 201 });
  } catch (error) {
    return handleAccountingError(error, request);
  }
}
