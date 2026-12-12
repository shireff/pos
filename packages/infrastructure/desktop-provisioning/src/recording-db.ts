import type { Db } from 'mongodb';

export interface RecordedIndex {
  readonly key: Record<string, number>;
  readonly options: Record<string, unknown>;
}

export interface RecordedCollection {
  readonly name: string;
  readonly fields: string[];
  /** Fields the validator requires. */
  readonly required: string[];
  /** Whether the validator forbids undeclared fields. */
  readonly additionalPropertiesForbidden: boolean;
  readonly indexes: RecordedIndex[];
}

export interface RecordedSchema {
  readonly collections: RecordedCollection[];
}

interface CollectionState {
  name: string;
  validator?: unknown;
  fields: string[];
  required: string[];
  additionalPropertiesForbidden: boolean;
  indexes: RecordedIndex[];
}

interface JsonSchemaShape {
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

function schemaOf(validator: unknown): JsonSchemaShape {
  return (validator as { $jsonSchema?: JsonSchemaShape })?.$jsonSchema ?? {};
}

/**
 * A stand-in for `Db` that records what a migration asks for instead of touching
 * a server.
 *
 * It exists so the expected schema can be derived from the migrations
 * themselves: the install-time footprint estimate and the post-install
 * verification both compare against what the migration code actually declares,
 * never against a hand-maintained second copy of it.
 */
export function createRecordingDb(): { db: Db; recorded: () => RecordedSchema } {
  const collections = new Map<string, CollectionState>();

  const state = (name: string): CollectionState => {
    const existing = collections.get(name);
    if (existing) return existing;
    const created: CollectionState = {
      name,
      fields: [],
      required: [],
      additionalPropertiesForbidden: false,
      indexes: [],
    };
    collections.set(name, created);
    return created;
  };

  const collectionHandle = (name: string) => ({
    createIndex: async (key: Record<string, number>, options?: Record<string, unknown>) => {
      state(name).indexes.push({ key, options: options ?? {} });
      return `${name}_recorded`;
    },
    createIndexes: async (specs: Array<{ key: Record<string, number>; name?: string }>) => {
      for (const spec of specs) {
        state(name).indexes.push({ key: spec.key, options: spec.name ? { name: spec.name } : {} });
      }
      return specs.map((_, index) => `${name}_recorded_${index}`);
    },
    dropIndex: async () => undefined,
    find: () => ({
      toArray: async () => [],
      hasNext: async () => false,
      next: async () => null,
      forEach: async () => undefined,
      [Symbol.asyncIterator]: async function* empty() {
        // Recorded run: no documents exist, so the cursor is empty.
      },
    }),
    findOne: async () => null,
    drop: async () => {
      collections.delete(name);
    },
    updateMany: async () => ({ acknowledged: true, modifiedCount: 0 }),
    insertOne: async () => ({ acknowledged: true, insertedId: 'recorded' }),
    initializeUnorderedBulkOp: () => ({
      find: () => ({ update: () => undefined }),
      execute: async () => ({ nModified: 0, modifiedCount: 0 }),
    }),
  });

  const db = {
    listCollections: (filter?: { name?: string }) => ({
      toArray: async () => {
        if (filter?.name) {
          const entry = collections.get(filter.name);
          return entry ? [{ name: entry.name, options: { validator: entry.validator } }] : [];
        }
        return [...collections.values()].map((entry) => ({
          name: entry.name,
          options: { validator: entry.validator },
        }));
      },
    }),
    createCollection: async (name: string, options?: { validator?: unknown }) => {
      const entry = state(name);
      entry.validator = options?.validator;
      const schema = schemaOf(options?.validator);
      entry.fields = Object.keys(schema.properties ?? {});
      entry.required = schema.required ?? [];
      entry.additionalPropertiesForbidden = schema.additionalProperties === false;
      return { collectionName: name };
    },
    collection: (name: string) => collectionHandle(name),
    dropCollection: async (name: string) => {
      collections.delete(name);
      return true;
    },
    // collMod is how a later migration repairs a validator; merge it the way the
    // server would so the recorded schema reflects the end state.
    command: async (command?: { collMod?: string; validator?: unknown }) => {
      if (command?.collMod) {
        const entry = state(command.collMod);
        entry.validator = command.validator;
        const schema = schemaOf(command.validator);
        entry.fields = Object.keys(schema.properties ?? {});
        entry.required = schema.required ?? [];
        entry.additionalPropertiesForbidden = schema.additionalProperties === false;
      }
      return { ok: 1 };
    },
  } as unknown as Db;

  return {
    db,
    recorded: () => ({
      collections: [...collections.values()].sort((a, b) => a.name.localeCompare(b.name)),
    }),
  };
}
