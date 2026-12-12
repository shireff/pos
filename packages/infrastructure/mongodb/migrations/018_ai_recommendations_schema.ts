import { Db } from 'mongodb';

/**
 * Migration 018 — the ai_recommendations collection.
 *
 * The AIRecommendation aggregate has existed since Phase 14 with a full state
 * machine (generated -> presented -> accepted | rejected | expired) and an
 * advisory-only guard, but nothing ever stored one: migration 015 created
 * ai_predictions, ai_anomalies, ai_health_score_snapshots and
 * ai_insight_feedback and stopped there. That is why AcceptRecommendationHandler
 * used to fabricate the recommendation it validated instead of reading one.
 *
 * Fields mirror the aggregate exactly. presented_at and resolved_at are nullable
 * because the lifecycle moves through them, and state is an enum rather than free
 * text so an invalid transition cannot be introduced by a bad write.
 */
const AI_RECOMMENDATIONS_SCHEMA = {
  bsonType: 'object',
  required: [
    '_id',
    'company_id',
    'insight_type',
    'state',
    'payload',
    'narrative_text',
    'source',
    'generated_at',
    'expires_at',
    'created_at',
    'updated_at',
  ],
  properties: {
    _id: { bsonType: 'string' },
    company_id: { bsonType: 'string' },
    insight_type: { bsonType: 'string' },
    state: {
      enum: ['generated', 'presented', 'accepted', 'rejected', 'expired'],
    },
    payload: { bsonType: 'string' },
    narrative_text: { bsonType: 'string' },
    source: { bsonType: 'string' },
    generated_at: { bsonType: 'string' },
    presented_at: { bsonType: ['string', 'null'] },
    resolved_at: { bsonType: ['string', 'null'] },
    expires_at: { bsonType: 'string' },
    created_at: { bsonType: 'date' },
    updated_at: { bsonType: 'date' },
  },
};

export const up = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'ai_recommendations' }).toArray();
  if (existing.length === 0) {
    await db.createCollection('ai_recommendations', {
      validator: { $jsonSchema: AI_RECOMMENDATIONS_SCHEMA },
      validationLevel: 'moderate',
      validationAction: 'error',
    });
  }

  // The accept path and the expiry sweep both read by company + state; the
  // expiry sweep also needs expires_at to find what to expire.
  await db
    .collection('ai_recommendations')
    .createIndex({ company_id: 1, state: 1 }, { name: 'ai_recommendations_company_state' });
  await db
    .collection('ai_recommendations')
    .createIndex({ company_id: 1, expires_at: 1 }, { name: 'ai_recommendations_company_expiry' });
};

export const down = async (db: Db): Promise<void> => {
  const existing = await db.listCollections({ name: 'ai_recommendations' }).toArray();
  if (existing.length > 0) {
    await db.collection('ai_recommendations').drop();
  }
};
