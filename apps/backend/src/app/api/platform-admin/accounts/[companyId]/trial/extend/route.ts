import { NextRequest, NextResponse } from 'next/server';
import { ExtendTrial } from '@packages/application-identity';
import { ValidationError, handleApiError } from '../../../../../../../lib/errors';
import { platformAdminActionRepository } from '../../../../../../../lib/platform-admin-audit';
import { ExtendTrialSchema } from '@packages/shared-kernel';
import { Subscription } from '@packages/domain-billing';
import { getMongoDb } from '../../../../../../../lib/cloud-db';
import { loadPlatformAdmin, requirePlatformAdminActor } from '../../../../../../../lib/platform-admin-actor';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>;

const getSubscriptionByCompanyId = async (companyId: string): Promise<Subscription | null> => {
  const db = await getMongoDb();
  const doc = await db.collection('subscriptions').findOne({ company_id: companyId });
  if (!doc) {
    return Subscription.reconstitute({
      id: `sub_${companyId}`,
      companyId,
      planId: null,
      status: 'trialing',
      trialStartedAt: new Date().toISOString(),
      trialEndsAt: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
      currentPeriodStart: null,
      currentPeriodEnd: null,
      lockedAt: null,
      lockReason: null,
      isFullAccessOverride: false,
      overrideExpiresAt: null,
      overrideReason: null,
      overrideGrantedByPlatformAdminId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }
  return Subscription.reconstitute({
    id: doc._id.toString(),
    companyId: doc.company_id.toString(),
    planId: doc.plan_id || null,
    status: (doc.status === 'trial' ? 'trialing' : doc.status) as any,
    trialStartedAt: doc.trial_started_at?.toISOString() || new Date().toISOString(),
    trialEndsAt:
      doc.trial_ends_at?.toISOString() ||
      new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString(),
    currentPeriodStart: doc.activated_at?.toISOString() || null,
    currentPeriodEnd: doc.trial_ends_at?.toISOString() || null,
    lockedAt: doc.status === 'suspended' ? new Date().toISOString() : null,
    lockReason: doc.status === 'suspended' ? 'platform_admin_manual' : null,
    isFullAccessOverride: false,
    overrideExpiresAt: null,
    overrideReason: null,
    overrideGrantedByPlatformAdminId: null,
    createdAt: doc.created_at?.toISOString() || new Date().toISOString(),
    updatedAt: doc.updated_at?.toISOString() || new Date().toISOString(),
  });
};

const subscriptionRepo = {
  findByCompany: getSubscriptionByCompanyId,
  save: async (subscription: Subscription) => {
    const db = await getMongoDb();
    const snap = subscription as any;
    await db.collection('subscriptions').updateOne(
      { company_id: snap.companyId },
      {
        $set: {
          _id: snap.id,
          plan_id: snap.planId,
          status: snap.status === 'trialing' ? 'trial' : snap.status,
          trial_started_at: snap.trialStartedAt ? new Date(snap.trialStartedAt) : null,
          trial_ends_at: snap.trialEndsAt ? new Date(snap.trialEndsAt) : null,
          activated_at: snap.currentPeriodStart ? new Date(snap.currentPeriodStart) : null,
          suspended_at: snap.status === 'suspended' ? new Date() : null,
          updated_at: new Date(),
        },
      },
      { upsert: true },
    );
  },
};

const useCase = new ExtendTrial(loadPlatformAdmin, subscriptionRepo, async (action) => {
    await platformAdminActionRepository.record(action);
  });

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ companyId: string }> },
): Promise<NextResponse> {
  const { companyId } = await context.params;
  try {
    const { adminId } = await requirePlatformAdminActor(request);
    const body = await request.json();
    const parsed = ExtendTrialSchema.safeParse(body);

    if (!parsed.success) {
      throw new ValidationError(`Invalid request: ${parsed.error.message}`);
    }


    const result = await useCase.execute({
      companyId,
      newTrialEndsAt: parsed.data.newTrialEndsAt,
      reason: parsed.data.reason,
      adminId,
    });

    return NextResponse.json(
      {
        success: true,
        data: {
          subscription: {
            id: result.subscription.id,
            status:
              result.subscription.status === 'trial' ? 'trialing' : result.subscription.status,
            planId: result.subscription.planId,
            trialEndsAt: result.subscription.trialEndsAt,
          },
        },
      },
      { status: 200 },
    );
  } catch (error) {
    return handleApiError(error, request);
  }
}
