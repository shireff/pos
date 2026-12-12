/* eslint-disable @typescript-eslint/no-explicit-any */
export const subscriptionPlans = [
  {
    code: 'basic',
    name: 'Basic',
    monthlyPricePiasters: 500,
    annualPricePiasters: 5000,
    maxUsers: 5,
    featureFlags: {
      aiAssistant: false,
      ocr: false,
      fraudDetection: false,
      customRoles: false,
      branchLimit: 1,
      userLimit: 5,
    },
  },
  {
    code: 'pro',
    name: 'Pro',
    monthlyPricePiasters: 1500,
    annualPricePiasters: 15000,
    maxUsers: 20,
    featureFlags: {
      aiAssistant: true,
      ocr: true,
      fraudDetection: true,
      customRoles: true,
      branchLimit: 5,
      userLimit: 20,
    },
  },
  {
    code: 'enterprise',
    name: 'Enterprise',
    monthlyPricePiasters: 5000,
    annualPricePiasters: 50000,
    maxUsers: 100,
    featureFlags: {
      aiAssistant: true,
      ocr: true,
      fraudDetection: true,
      customRoles: true,
      branchLimit: null,
      userLimit: null,
    },
  },
];

/**
 * The plans the platform sells.
 *
 * Written in the shape the subscription_plans validator declares (002b): string
 * ids, snake_case columns, piasters as ints and a real date. The seed used to
 * write camelCase keys and an ISO string, so on a freshly migrated database it
 * threw "Document failed validation" and a new installation had no plans at all.
 */
export async function seedSubscriptionPlans(db: any) {
  const col = db.collection('subscription_plans');
  for (const p of subscriptionPlans) {
    await col.updateOne(
      { code: p.code },
      {
        $setOnInsert: {
          _id: `plan-${p.code}`,
          code: p.code,
          name: p.name,
          monthly_price_piasters: p.monthlyPricePiasters,
          annual_price_piasters: p.annualPricePiasters,
          max_users: p.maxUsers ?? null,
          feature_flags: p.featureFlags,
          is_active: true,
          created_at: new Date(),
          updated_at: new Date(),
        },
      },
      { upsert: true },
    );
  }
}
