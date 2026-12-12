import { Db } from 'mongodb';

/**
 * One open bill per table, enforced by the database rather than by a check.
 *
 * The use case already refuses a second ticket on a table, but two waiters on two
 * tablets can both read "free" in the same instant and both write: the check is a
 * read followed by a write, and a read cannot hold anything. This index is what
 * makes the rule true under a race — the second insert is refused by the server,
 * which is the only place that can refuse it.
 *
 * Partial on `status: 'open'`, so a table's history of closed bills is unlimited
 * and only the live one is unique.
 */
const TICKETS = 'restaurant_tickets';

export const up = async (db: Db): Promise<void> => {
  await db
    .collection(TICKETS)
    .createIndex(
      { company_id: 1, table_id: 1 },
      { unique: true, partialFilterExpression: { status: 'open' }, name: 'one_open_ticket_per_table' },
    );
};

export const down = async (db: Db): Promise<void> => {
  await db
    .collection(TICKETS)
    .dropIndex('one_open_ticket_per_table')
    .catch(() => undefined);
};
