/**
 * The name an invoice prints beside "الكاشير".
 *
 * A sale is rung up by a person, and the paper says so by name; a customer
 * reading a tax invoice should not be handed an account id. The name is read
 * once, when the sale completes, and snapshotted onto the order — a reprint
 * after the user is renamed still shows who rang it up.
 */
import { getMongoDb } from '@packages/infrastructure-mongodb';

export async function resolveCashierName(userId: string): Promise<string | null> {
  if (!userId) return null;
  const db = await getMongoDb();
  const user = await db
    .collection<{ name?: string; full_name?: string }>('users')
    .findOne({ _id: userId as unknown as never }, { projection: { name: 1, full_name: 1 } });
  const name = (user?.name ?? user?.full_name ?? '').trim();
  return name === '' ? null : name;
}
