import { NextRequest, NextResponse } from 'next/server';
import { DomainError, handleApiError } from '../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../lib/platform-admin-actor';
import { printSettingsSection } from '../../../../../../lib/platform-admin-printing';

/**
 * A client's printing settings.
 *
 * The section is built and gated; the shape of the settings belongs to the
 * print lane and has not been reported yet, so this endpoint returns the shell
 * with no fields rather than a guess. `PATCH` refuses with a distinct code
 * until there is a shape to validate against.
 */
class PrintSettingsShapePendingError extends DomainError {
  public constructor() {
    super(
      'PRINT_SETTINGS_SHAPE_PENDING',
      'Printing settings cannot be edited yet: their shape has not been reported by the print lane',
      409,
    );
    this.name = 'PrintSettingsShapePendingError';
  }
}

export async function GET(
  request: NextRequest,
  _context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdminActor(request);
    return NextResponse.json(
      { success: true, data: { printing: printSettingsSection() } },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PATCH(
  request: NextRequest,
  _context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdminActor(request);
    throw new PrintSettingsShapePendingError();
  } catch (error) {
    return handleApiError(error, request);
  }
}
