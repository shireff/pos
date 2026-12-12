import { getCompanyId } from '../../../../lib/auth';
import { NextRequest, NextResponse } from 'next/server';
import { CreateUnitUseCase, ListUnitsUseCase } from '@packages/application-catalog';
import { assertCatalogPermission } from '../../../../lib/catalog-permissions';
import { handleApiError, ValidationError } from '../../../../lib/errors';
import { MongoUnitRepository } from '../../../../lib/mongo-catalog-repository';

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.view');
    const companyId = getCompanyId(request);

    const repo = new MongoUnitRepository();
    const useCase = new ListUnitsUseCase(repo);
    const result = await useCase.execute({ companyId });

    return NextResponse.json({ success: true, data: result.units });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    await assertCatalogPermission(request, 'catalog.create');

    const body = (await request.json()) as {
      companyId?: string;
      name?: { ar?: unknown; en?: unknown };
      abbreviation?: unknown;
      isBaseUnit?: unknown;
      conversionFactorToBase?: unknown;
    };

    // Every refusal below names its field and says what to do about it. The old
    // message listed three names in one sentence, so a person who had typed an
    // abbreviation and a factor and forgotten the name was told to check all three.
    const nameAr = typeof body.name?.ar === 'string' ? body.name.ar.trim() : '';
    if (!nameAr) {
      throw new ValidationError('name.ar: the unit needs a name in Arabic, e.g. قطعة');
    }
    const nameEn =
      typeof body.name?.en === 'string' && body.name.en.trim().length > 0
        ? body.name.en.trim()
        : undefined;

    const abbreviation = typeof body.abbreviation === 'string' ? body.abbreviation.trim() : '';
    if (!abbreviation) {
      throw new ValidationError(
        'abbreviation: the short code the till prints, e.g. pcs or kg',
      );
    }

    const { conversionFactorToBase } = body;
    if (
      typeof conversionFactorToBase !== 'number' ||
      !Number.isFinite(conversionFactorToBase) ||
      conversionFactorToBase <= 0
    ) {
      throw new ValidationError(
        'conversionFactorToBase: how many base units this unit holds, as a number greater than zero (1 for the base unit itself)',
      );
    }

    if (body.isBaseUnit !== undefined && typeof body.isBaseUnit !== 'boolean') {
      throw new ValidationError('isBaseUnit: true or false');
    }
    const isBaseUnit = body.isBaseUnit === true;
    if (isBaseUnit && conversionFactorToBase !== 1) {
      throw new ValidationError(
        'conversionFactorToBase: a base unit converts to itself, so its factor is 1',
      );
    }

    const repo = new MongoUnitRepository();
    const useCase = new CreateUnitUseCase(repo);
    const { unit } = await useCase.execute({
      companyId: getCompanyId(request),
      name: { ar: nameAr, ...(nameEn ? { en: nameEn } : {}) },
      abbreviation,
      isBaseUnit,
      conversionFactorToBase,
    });

    return NextResponse.json({ success: true, data: unit }, { status: 201 });
  } catch (error) {
    return handleApiError(error as unknown, request);
  }
}
