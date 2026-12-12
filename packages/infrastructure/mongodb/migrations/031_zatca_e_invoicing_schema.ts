import { Db } from 'mongodb';

type Schema = Record<string, unknown>;
type IndexDefinition = { key: Record<string, number>; options?: Record<string, unknown> };

/**
 * E-invoicing storage (docs/Zatca.md §1).
 *
 * Five collections: a branch's settings, its certificates, its invoices, its
 * stamping key, and the counter that hands out invoice counter values.
 *
 * The counter is a collection of its own rather than a field on the settings row
 * because it is incremented atomically on every sale, and a hot `$inc` on a
 * document the settings screen also edits is a write conflict waiting to happen.
 */
const COLLECTIONS: Array<{ name: string; schema: Schema; indexes?: IndexDefinition[] }> = [
  {
    name: 'zatca_settings',
    schema: {
      bsonType: 'object',
      required: [
        '_id',
        'company_id',
        'branch_id',
        'enabled',
        'environment',
        'invoice_kind',
        'egs_serial',
        'seller',
        'branch_name',
        'solution_name',
        'model_version',
        'onboarding',
        'last_invoice_counter',
        'updated_at',
      ],
      properties: {
        _id: { bsonType: 'string' },
        company_id: { bsonType: 'string' },
        branch_id: { bsonType: 'string' },
        enabled: { bsonType: 'bool' },
        environment: { bsonType: 'string', enum: ['simulation', 'production'] },
        invoice_kind: { bsonType: 'string', enum: ['standard', 'simplified'] },
        egs_serial: { bsonType: 'string' },
        seller: { bsonType: 'object' },
        branch_name: { bsonType: 'string' },
        solution_name: { bsonType: 'string' },
        model_version: { bsonType: 'string' },
        onboarding: {
          bsonType: 'string',
          enum: ['not-started', 'csr-generated', 'compliance-issued', 'compliance-checked', 'production-issued'],
        },
        last_invoice_counter: { bsonType: 'int', minimum: 0 },
        enabled_at: { bsonType: ['date', 'null'] },
        enabled_by: { bsonType: ['string', 'null'] },
        updated_at: { bsonType: 'date' },
      },
      additionalProperties: false,
    },
    indexes: [{ key: { company_id: 1, branch_id: 1 }, options: { unique: true } }],
  },
  {
    name: 'zatca_certificates',
    schema: {
      bsonType: 'object',
      required: ['branch_id', 'kind', 'binary_security_token', 'secret', 'request_id', 'certificate_der', 'issued_at'],
      properties: {
        branch_id: { bsonType: 'string' },
        kind: { bsonType: 'string', enum: ['compliance', 'production'] },
        binary_security_token: { bsonType: 'string' },
        secret: { bsonType: 'binData' },
        request_id: { bsonType: 'string' },
        certificate_der: { bsonType: 'string' },
        chain_der: { bsonType: 'array', items: { bsonType: 'string' } },
        issued_at: { bsonType: 'date' },
        expires_at: { bsonType: ['date', 'null'] },
      },
      additionalProperties: false,
    },
    indexes: [{ key: { branch_id: 1, kind: 1 }, options: { unique: true } }],
  },
  {
    name: 'zatca_invoices',
    schema: {
      bsonType: 'object',
      required: [
        '_id',
        'company_id',
        'branch_id',
        'order_id',
        'invoice_number',
        'uuid',
        'kind',
        'icv',
        'pih',
        'issued_at',
        'xml',
        'invoice_hash',
        'qr',
        'state',
        'attempts',
        'created_at',
      ],
      properties: {
        _id: { bsonType: 'string' },
        company_id: { bsonType: 'string' },
        branch_id: { bsonType: 'string' },
        order_id: { bsonType: 'string' },
        invoice_number: { bsonType: 'string' },
        uuid: { bsonType: 'string' },
        kind: { bsonType: 'string', enum: ['standard', 'simplified'] },
        icv: { bsonType: 'int', minimum: 1 },
        pih: { bsonType: 'string' },
        issued_at: { bsonType: 'date' },
        xml: { bsonType: 'string' },
        invoice_hash: { bsonType: 'string' },
        qr: { bsonType: 'string' },
        state: { bsonType: 'string', enum: ['queued', 'submitting', 'sent', 'rejected'] },
        attempts: { bsonType: 'int', minimum: 0 },
        next_attempt_at: { bsonType: ['date', 'null'] },
        last_attempt_at: { bsonType: ['date', 'null'] },
        last_error: { bsonType: ['string', 'null'] },
        rejection: { bsonType: ['array', 'null'] },
        zatca_response: { bsonType: ['object', 'null'] },
        created_at: { bsonType: 'date' },
      },
      additionalProperties: false,
    },
    indexes: [
      // One order, one invoice: a retried sale must not produce a second document.
      { key: { order_id: 1 }, options: { unique: true } },
      { key: { branch_id: 1, state: 1, next_attempt_at: 1 } },
      { key: { company_id: 1, issued_at: -1 } },
      { key: { branch_id: 1, icv: -1 } },
    ],
  },
  {
    name: 'zatca_signing_keys',
    schema: {
      bsonType: 'object',
      required: ['_id', 'private_key', 'public_key', 'created_at'],
      properties: {
        _id: { bsonType: 'string' },
        private_key: { bsonType: 'binData' },
        public_key: { bsonType: 'string' },
        csr: { bsonType: 'string' },
        created_at: { bsonType: 'date' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'zatca_invoice_counters',
    schema: {
      bsonType: 'object',
      required: ['_id', 'value'],
      properties: {
        _id: { bsonType: 'string' },
        value: { bsonType: 'int', minimum: 0 },
      },
      additionalProperties: false,
    },
  },
];

export const up = async (db: Db): Promise<void> => {
  for (const { name, schema, indexes } of COLLECTIONS) {
    const existing = await db.listCollections({ name }).toArray();
    if (existing.length === 0) {
      await db.createCollection(name, {
        validator: { $jsonSchema: schema },
        validationLevel: 'moderate',
        validationAction: 'error',
      });
    } else {
      try {
        await db.command({
          collMod: name,
          validator: { $jsonSchema: schema },
          validationLevel: 'moderate',
          validationAction: 'error',
        });
      } catch {
        /* the collection already carries this validator */
      }
    }
    for (const idx of indexes ?? []) {
      try {
        await db.collection(name).createIndex(idx.key, idx.options);
      } catch {
        /* the index already exists */
      }
    }
  }
};

export const down = async (db: Db): Promise<void> => {
  for (const { name } of COLLECTIONS) {
    try {
      await db.command({ collMod: name, validator: {}, validationLevel: 'off' });
    } catch {
      /* nothing to relax */
    }
  }
};
