import { NextRequest, NextResponse } from 'next/server';
import { DomainError, ValidationError, handleApiError } from '../../../../../../../lib/errors';
import { requirePlatformAdminActor } from '../../../../../../../lib/platform-admin-actor';
import {
  MongoPrintTemplateStore,
  PrintTemplateRevisionConflictError,
} from '../../../../../../../lib/print-template-store';

/**
 * A client's invoice layout, edited from the master panel.
 *
 * GET returns the layout the client prints with, resolved and repaired, together
 * with what the panel needs to draw the editor: the protection rules in force for
 * this tenant, anything the model had to put back, and whether this version ships
 * a newer standard layout to offer.
 *
 * PUT saves the layout the owner approved. It carries the revision the editor
 * read, so two people editing the same client cannot silently overwrite each
 * other; a stale save is refused with the current revision.
 *
 * DELETE drops the client's own layout, so the standard one applies again.
 */
const store = new MongoPrintTemplateStore();

function companyIdOf(context: { params: Promise<{ companyId: string }> }): Promise<string> {
  return context.params.then((params) => params.companyId);
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    await requirePlatformAdminActor(request);
    const companyId = await companyIdOf(context);
    if (!companyId?.trim()) throw new ValidationError('companyId is required');
    const template = await store.load(companyId);
    return NextResponse.json({ success: true, data: { template } }, { status: 200 });
  } catch (error) {
    return handleApiError(error, request);
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requirePlatformAdminActor(request);
    const companyId = await companyIdOf(context);
    if (!companyId?.trim()) throw new ValidationError('companyId is required');

    const body = (await request.json()) as {
      template?: unknown;
      expectedRevision?: number;
      reason?: string;
    };
    if (!body || typeof body !== 'object') throw new ValidationError('A layout is required');
    if (typeof body.expectedRevision !== 'number' || !Number.isInteger(body.expectedRevision)) {
      throw new ValidationError('expectedRevision is required, so a stale screen cannot overwrite a newer layout');
    }
    if (!body.template || typeof body.template !== 'object') {
      throw new ValidationError('template is required');
    }

    const saved = await store.save({
      companyId,
      template: body.template,
      expectedRevision: body.expectedRevision,
      updatedBy: (actor as { id?: string })?.id,
    });
    return NextResponse.json({ success: true, data: { template: saved } }, { status: 200 });
  } catch (error) {
    if (error instanceof PrintTemplateRevisionConflictError) {
      return NextResponse.json(
        {
          success: false,
          error: {
            code: error.code,
            message: error.message,
            currentRevision: error.currentRevision,
          },
        },
        { status: 409 },
      );
    }
    return handleApiError(error, request);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  try {
    const actor = await requirePlatformAdminActor(request);
    const companyId = await companyIdOf(context);
    if (!companyId?.trim()) throw new ValidationError('companyId is required');
    const expectedRevision = Number(request.nextUrl.searchParams.get('expectedRevision') ?? '0');
    if (!Number.isInteger(expectedRevision)) {
      throw new ValidationError('expectedRevision is required, so a stale screen cannot reset a newer layout');
    }
    const template = await store.reset({
      companyId,
      expectedRevision,
      updatedBy: (actor as { id?: string })?.id,
    });
    return NextResponse.json({ success: true, data: { template } }, { status: 200 });
  } catch (error) {
    if (error instanceof PrintTemplateRevisionConflictError) {
      return NextResponse.json(
        { success: false, error: { code: error.code, message: error.message, currentRevision: error.currentRevision } },
        { status: 409 },
      );
    }
    return handleApiError(error, request);
  }
}

/** Re-exported so the conflict code is discoverable from the route's own module. */
export { DomainError };
