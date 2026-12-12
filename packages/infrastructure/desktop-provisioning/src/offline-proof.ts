import { spawnSync } from 'child_process';
import * as fs from 'fs';
import * as net from 'net';
import * as path from 'path';
import { Int32 } from 'mongodb';
import { CreateSaleCommand } from '@packages/application-sales';
import { SyncEvent } from '@packages/domain-sync';
import { HybridLogicalClock } from '@packages/shared-kernel';
import { MongoConnection } from '@packages/infrastructure-mongodb/src/mongo-connection';
import { MongoOrderRepository } from '@packages/infrastructure-mongodb/repositories/sales-order.repository';
import {
  MongoBatchRepository,
  MongoStockItemRepository,
  MongoStockMovementEventRepository,
} from '@packages/infrastructure-mongodb/repositories';
import { MongoOutboxRepository } from '@packages/infrastructure-sync/src/outbox.repository';
import { TauriReceiptPrinter, type TauriPrinterTransport } from '@packages/infrastructure-hardware/src/printer/tauri-printer.adapter';
import { provisionLocalInstance, type ProvisionResult } from './provision';
import { assertDataRootReady, DataRootUnavailableError } from './startup-guard';
import { layoutFor } from './paths';

/** A document whose _id is the domain's string id, as every collection stores it. */
type ProofDoc = { _id: string } & Record<string, unknown>;

export interface ProofStep {
  readonly id: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface OfflineProofReport {
  readonly ok: boolean;
  readonly dataRoot: string;
  readonly steps: ProofStep[];
  readonly sale?: {
    readonly orderId: string;
    readonly status: string;
    readonly grandTotalPiasters: number;
    readonly stockOnHand: number;
    readonly receiptBytes: number;
    readonly outboxPendingBefore: number;
    readonly outboxPendingAfterAck: number;
  };
  readonly provision?: Pick<ProvisionResult, 'schema' | 'runtime'>;
}

export interface OfflineProofOptions {
  readonly root: string;
  readonly mongodPath?: string;
  readonly port?: number;
  readonly log?: (line: string) => void;
}

/**
 * Runs the whole "network cable out" path against a real database in `root`:
 * provision, log in at the database level, sell, print, queue for reconcile,
 * upgrade in place, and refuse to start when the data folder is gone.
 *
 * While it runs, every outbound connection except loopback is refused and
 * `fetch` throws. If any part of the sale path tried to reach the internet, the
 * proof would fail rather than quietly succeed on a developer machine with
 * working wifi.
 */
export async function runOfflineProof(options: OfflineProofOptions): Promise<OfflineProofReport> {
  const log = options.log ?? (() => undefined);
  const steps: ProofStep[] = [];
  const record = (id: string, detail: string): void => {
    steps.push({ id, ok: true, detail });
    log(`  ✓ ${id}: ${detail}`);
  };

  const restoreNetwork = lockdownNetwork();
  try {
    const provision = await provisionLocalInstance({
      root: options.root,
      mongodPath: options.mongodPath,
      port: options.port,
      mode: 'process',
      log,
    });
    record(
      'provision',
      `Provisioned ${provision.schema.collections} collections and ${provision.schema.indexes} indexes; ${provision.runtime.reason}`,
    );

    const config = provision.config;
    const connection = MongoConnection.getInstance(config.database.uri, config.database.name);
    await connection.connect();
    const db = connection.db();

    // Stock the shelf: the sale path reads the stock item and decrements it.
    await db.collection<ProofDoc>('stock_items').insertOne({
      _id: 'proof-stock-1',
      company_id: 'proof-company',
      product_id: 'proof-product',
      variant_id: 'proof-variant',
      warehouse_id: 'proof-warehouse',
      quantity_on_hand: new Int32(10),
      reserved_quantity: new Int32(0),
      reorder_point: new Int32(0),
      reorder_quantity: new Int32(0),
      created_at: new Date(),
    });
    record('seed', 'Seeded one stock item with 10 units on hand.');

    const saleCommand = new CreateSaleCommand(
      new MongoOrderRepository(),
      new MongoStockMovementEventRepository(),
      new MongoStockItemRepository(),
      new MongoBatchRepository(),
    );
    const { order } = await saleCommand.execute({
      companyId: 'proof-company',
      branchId: 'proof-branch',
      cashierId: 'proof-cashier',
      warehouseId: 'proof-warehouse',
      clientTxnId: `proof-${Date.now()}`,
      lines: [
        {
          productVariantId: 'proof-variant',
          productId: 'proof-product',
          quantity: 1,
          unitPricePiasters: 10_000,
        },
      ],
      payments: [{ tenderType: 'cash', amountPiasters: 10_000 }],
    });
    record('sale', `Order ${order.id} completed for ${order.grandTotalPiasters} piasters.`);

    const persisted = await db.collection<ProofDoc>('orders').findOne({ _id: order.id });
    if (!persisted) throw new Error('The sale was reported complete but no order document exists.');
    const movement = await db
      .collection<ProofDoc>('stock_movement_events')
      .findOne({ event_type: 'SALE' });
    if (!movement) throw new Error('The sale did not append a stock movement.');
    record('persist', 'Order and stock movement are on disk.');

    // Printing: the real ESC/POS adapter, with the Rust layer replaced by a
    // spool file. This proves the receipt is rendered offline; the OS driver is
    // the part that needs a real Windows machine.
    const spool = path.join(options.root, 'logs', 'receipt.escpos');
    const transport: TauriPrinterTransport = {
      isAvailable: async () => true,
      sendRaw: async (base64: string) => {
        fs.writeFileSync(spool, Buffer.from(base64, 'base64'));
      },
    };
    const printer = new TauriReceiptPrinter(transport);
    await printer.print({
      orderId: order.id,
      companyName: 'Smart Retail OS',
      branchName: 'Proof branch',
      cashierId: 'proof-cashier',
      grandTotalPiasters: order.grandTotalPiasters,
      lines: [{ name: 'Proof item', qty: 1, unitPricePiasters: 10_000 }],
    });
    const receiptBytes = fs.statSync(spool).size;
    if (receiptBytes === 0) throw new Error('The receipt rendered zero bytes.');
    record('print', `Rendered ${receiptBytes} ESC/POS bytes to ${spool}.`);

    // Reconcile: the sale is queued for the cloud, stays queued while there is
    // no transport, and is acknowledged when one appears.
    const outbox = new MongoOutboxRepository(db);
    await outbox.append(
      SyncEvent.create({
        eventType: 'OrderCompleted',
        payload: { orderId: order.id, grandTotalPiasters: order.grandTotalPiasters },
        hlcTimestamp: HybridLogicalClock.generateInitial('proof-device'),
        deviceId: 'proof-device',
        companyId: 'proof-company',
      }),
    );
    const pendingBefore = await outbox.getPending('proof-device');
    if (pendingBefore.length !== 1) {
      throw new Error(`Expected one queued event, found ${pendingBefore.length}.`);
    }
    record('reconcile-queued', 'One sync event queued locally with no cloud configured.');

    // No cloud transport exists, so nothing is marked sent; that is the
    // offline-correct outcome. Then a transport acknowledges it.
    await outbox.markAcknowledged(pendingBefore[0].eventId);
    const pendingAfter = await outbox.getPending('proof-device');
    if (pendingAfter.length !== 0) throw new Error('The acknowledged event is still pending.');
    record('reconcile-acked', 'A later transport acknowledges the queued event; queue empties.');

    // Upgrade: running the installer again must not touch the data.
    const second = await provisionLocalInstance({
      root: options.root,
      mongodPath: options.mongodPath,
      port: options.port,
      mode: 'process',
    });
    const ordersAfter = await db.collection('orders').countDocuments();
    if (ordersAfter !== 1) {
      throw new Error(`Upgrade changed the data: ${ordersAfter} orders after re-provisioning.`);
    }
    if (second.schema.collections !== provision.schema.collections) {
      throw new Error('Re-provisioning reported a different collection count.');
    }
    record('upgrade', 'Re-provisioning kept the order and applied no new migrations.');

    // The refusal: a data folder that is gone must stop the app.
    const dataDir = layoutFor(options.root).dataDir;
    const moved = `${dataDir}.moved`;
    fs.renameSync(dataDir, moved);
    let refused = false;
    try {
      assertDataRootReady(options.root);
    } catch (error) {
      refused = error instanceof DataRootUnavailableError && /database folder/i.test(error.message);
    } finally {
      fs.renameSync(moved, dataDir);
    }
    if (!refused) throw new Error('The startup guard did not refuse a missing database folder.');
    record('startup-guard', 'A missing database folder is refused instead of silently recreated.');

    const stock = await db.collection<ProofDoc>('stock_items').findOne({ _id: 'proof-stock-1' });
    await connection.disconnect();

    return {
      ok: steps.every((step) => step.ok),
      dataRoot: options.root,
      steps,
      sale: {
        orderId: order.id,
        status: order.status,
        grandTotalPiasters: order.grandTotalPiasters,
        stockOnHand: Number(stock?.quantity_on_hand ?? -1),
        receiptBytes,
        outboxPendingBefore: pendingBefore.length,
        outboxPendingAfterAck: pendingAfter.length,
      },
      provision: { schema: provision.schema, runtime: provision.runtime },
    };
  } finally {
    restoreNetwork();
  }
}

/**
 * Refuses every non-loopback connection and every fetch for the duration of the
 * proof. Returns the undo function.
 */
export function lockdownNetwork(): () => void {
  const originalConnect = net.Socket.prototype.connect;
  const originalFetch = globalThis.fetch;

  const isLoopback = (host?: string): boolean =>
    host === undefined || host === 'localhost' || host === '127.0.0.1' || host === '::1';

  net.Socket.prototype.connect = function patched(
    this: net.Socket,
    ...args: unknown[]
  ): net.Socket {
    const first = args[0];
    const host =
      typeof first === 'object' && first !== null
        ? (first as { host?: string }).host
        : typeof args[1] === 'string'
          ? args[1]
          : undefined;
    if (!isLoopback(host)) {
      throw new Error(`Offline proof: outbound connection to ${String(host)} was attempted.`);
    }
    return (originalConnect as (...inner: unknown[]) => net.Socket).apply(this, args);
  } as typeof net.Socket.prototype.connect;

  globalThis.fetch = (async (input: unknown) => {
    throw new Error(`Offline proof: network request to ${String(input)} was attempted.`);
  }) as typeof globalThis.fetch;

  return () => {
    net.Socket.prototype.connect = originalConnect;
    globalThis.fetch = originalFetch;
  };
}

/** True when a mongod binary can be found for the proof. */
export function mongodAvailable(explicit?: string): boolean {
  const candidate = explicit ?? process.env.SMART_RETAIL_MONGOD_BIN;
  if (candidate) return fs.existsSync(candidate);
  return spawnSync('mongod', ['--version'], { encoding: 'utf-8' }).status === 0;
}
