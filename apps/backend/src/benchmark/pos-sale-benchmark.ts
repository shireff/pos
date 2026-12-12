import { CreateSaleCommand, type CreateSaleInput } from '@packages/application-sales';
import { OrderCompleted } from '@packages/domain-sales';
import { TaxCalculationService, TaxRuleSet } from '@packages/domain-tax';
import {
  captureEnvironment,
  compareToReferenceProfile,
  INDICATIVE_ONLY_NOTICE,
  NFR1_REFERENCE_MACHINE,
  type BenchmarkEnvironment,
  type ReferenceProfileComparison,
} from './benchmark-environment';
import {
  BASKET_MAX_LINES,
  BASKET_MIN_LINES,
  buildBasket,
  buildCatalog,
  createRandom,
  type BasketLine,
} from './benchmark-dataset';
import {
  BENCHMARK_BRANCH_ID,
  BENCHMARK_COMPANY_ID,
  BENCHMARK_WAREHOUSE_ID,
  buildSaleStoreTemplate,
  instantiateSaleStore,
  type InMemorySaleStore,
  type OperationStat,
  type SaleStoreTemplate,
} from './in-memory-sale-ports';
import {
  countAboveThreshold,
  formatSummary,
  summarize,
  type LatencySummary,
} from './benchmark-stats';

/**
 * POS sale latency harness — Phase 19, NFR-1 (plan/phase-19-performance-optimization).
 *
 * What it measures: the wall-clock time from calling `CreateSaleCommand.execute()`
 * to the `OrderCompleted` event being returned to the caller, for a realistic
 * basket against a realistic catalog and stock state.
 *
 * What it does not measure: MongoDB round trips (the command runs against
 * in-memory adapters), the HTTP route, the cashier UI, and the receipt printer.
 * NFR-1 is defined as scan-to-receipt, so this harness covers the backend half
 * of that budget only.
 *
 * Every number this harness prints is INDICATIVE ONLY unless it was produced on
 * the reference machine described in `hardware-profile.md`.
 */

/** The NFR-1 gate: POS sale completion under 300ms (CHECKLIST.md asks for p99). */
export const NFR1_POS_SALE_THRESHOLD_MS = 300;

export const POS_SALE_HARNESS_SCOPE =
  'CreateSaleCommand.execute() until the OrderCompleted event is returned; in-memory adapters, ' +
  'no MongoDB, no HTTP, no cashier UI, no printer';

export interface PosSaleBenchmarkOptions {
  /** Measured iterations in the warm pass. */
  iterations?: number;
  /** Measured iterations in the cold pass. */
  coldIterations?: number;
  /** Unmeasured iterations before the warm pass. */
  warmupIterations?: number;
  catalogSize?: number;
  historicalOrders?: number;
  stockOnHand?: number;
  seed?: number;
}

export interface BenchmarkPass {
  label: 'cold' | 'warm';
  description: string;
  iterations: number;
  summary: LatencySummary;
  samplesMs: number[];
  iterationsAboveThreshold: number;
}

export interface PosSaleBenchmarkReport {
  /** Always true: this harness can never produce gate-grade evidence by itself. */
  indicativeOnly: true;
  notice: string;
  scope: string;
  environment: BenchmarkEnvironment;
  referenceProfile: ReferenceProfileComparison;
  dataset: {
    catalogSize: number;
    historicalOrders: number;
    stockOnHandPerSku: number;
    basketLines: string;
    warehouseId: string;
  };
  cold: BenchmarkPass;
  warm: BenchmarkPass;
  repositoryOperations: OperationStat[];
  repositoryTotalMs: number;
  nfr: {
    thresholdMs: number;
    p99ColdMs: number;
    p99WarmMs: number;
    gateEvaluable: boolean;
    meetsGate: boolean | null;
    reason: string;
  };
  notes: string[];
}

function createCommand(store: InMemorySaleStore): CreateSaleCommand {
  return new CreateSaleCommand(
    store.orderRepo,
    store.stockMovementRepo,
    store.stockItemRepo,
    store.batchRepo,
    null,
    store.loyaltyPort,
    null,
    null,
    store.taxRuleRepo,
  );
}

/**
 * Builds the sale input the POS would send. Line tax is computed with the same
 * domain service the command uses, so the cash tender equals the grand total the
 * command will derive (BR-SAL-003 requires an exact match).
 */
function buildSaleInput(
  basket: readonly BasketLine[],
  template: SaleStoreTemplate,
  clientTxnId: string,
): CreateSaleInput {
  const taxService = new TaxCalculationService(new TaxRuleSet(template.taxRules), 'additive');
  const lineTaxes = basket.map((line) =>
    taxService.calculateTotal([
      {
        productVariantId: line.variantId,
        categoryId: null,
        subtotalPiasters: line.unitPricePiasters * line.quantity,
      },
    ]),
  );
  const subtotal = basket.reduce((sum, line) => sum + line.unitPricePiasters * line.quantity, 0);
  const grandTotal = subtotal + lineTaxes.reduce((sum, tax) => sum + tax, 0);

  return {
    companyId: BENCHMARK_COMPANY_ID,
    branchId: BENCHMARK_BRANCH_ID,
    cashierId: 'cashier-bench-0001',
    warehouseId: BENCHMARK_WAREHOUSE_ID,
    clientTxnId,
    customerId: null,
    shiftSessionId: null,
    lines: basket.map((line, index) => ({
      productVariantId: line.variantId,
      productId: line.productId,
      batchId: null,
      quantity: line.quantity,
      unitPricePiasters: line.unitPricePiasters,
      discountAmountPiasters: 0,
      taxAmountPiasters: lineTaxes[index],
    })),
    payments: [{ tenderType: 'cash', amountPiasters: grandTotal, providerReference: null }],
    discountRuleIds: [],
    couponCode: null,
  };
}

async function measureSale(command: CreateSaleCommand, input: CreateSaleInput): Promise<number> {
  const startedAt = performance.now();
  const result = await command.execute(input);
  const elapsedMs = performance.now() - startedAt;

  const emitted = result.events.some((event) => event instanceof OrderCompleted);
  if (!emitted) {
    throw new Error('CreateSaleCommand completed without emitting OrderCompleted');
  }
  return elapsedMs;
}

export async function runPosSaleBenchmark(
  options: PosSaleBenchmarkOptions = {},
): Promise<PosSaleBenchmarkReport> {
  const iterations = options.iterations ?? 100;
  const coldIterations = options.coldIterations ?? 100;
  const warmupIterations = options.warmupIterations ?? 20;
  const catalogSize = options.catalogSize ?? 5000;
  const historicalOrders = options.historicalOrders ?? 12000;
  const stockOnHand = options.stockOnHand ?? 500;
  const seed = options.seed ?? 19;

  if (iterations < 1 || coldIterations < 1) {
    throw new Error('POS sale benchmark needs at least one measured iteration per pass');
  }

  const random = createRandom(seed);
  const catalog = buildCatalog(catalogSize, random);
  const template = buildSaleStoreTemplate({ catalog, historicalOrders, stockOnHand, random });

  const environment = captureEnvironment();
  const referenceProfile = compareToReferenceProfile(environment);

  // Cold pass: a fresh store per sale, run first so the JIT and the caches are
  // as cold as a process can offer. Store construction is outside the clock.
  const coldSamples: number[] = [];
  for (let index = 0; index < coldIterations; index += 1) {
    const store = instantiateSaleStore(template);
    const command = createCommand(store);
    const basket = buildBasket(catalog, random);
    coldSamples.push(await measureSale(command, buildSaleInput(basket, template, `cold-txn-${index}`)));
  }

  // Warm pass: one long-lived store, warm-up iterations first, then measurement.
  const warmStore = instantiateSaleStore(template);
  const warmCommand = createCommand(warmStore);
  for (let index = 0; index < warmupIterations; index += 1) {
    const basket = buildBasket(catalog, random);
    await measureSale(warmCommand, buildSaleInput(basket, template, `warmup-txn-${index}`));
  }
  warmStore.recorder.reset();
  const warmSamples: number[] = [];
  for (let index = 0; index < iterations; index += 1) {
    const basket = buildBasket(catalog, random);
    warmSamples.push(await measureSale(warmCommand, buildSaleInput(basket, template, `warm-txn-${index}`)));
  }

  const coldSummary = summarize(coldSamples);
  const warmSummary = summarize(warmSamples);
  const repositoryOperations = warmStore.recorder.snapshot();
  const repositoryTotalMs =
    Math.round(repositoryOperations.reduce((sum, stat) => sum + stat.totalMs, 0) * 1000) / 1000;

  const gateEvaluable = referenceProfile.isReferenceMachine;
  const meetsGate = gateEvaluable
    ? coldSummary.p99Ms < NFR1_POS_SALE_THRESHOLD_MS && warmSummary.p99Ms < NFR1_POS_SALE_THRESHOLD_MS
    : null;

  return {
    indicativeOnly: true,
    notice: INDICATIVE_ONLY_NOTICE,
    scope: POS_SALE_HARNESS_SCOPE,
    environment,
    referenceProfile,
    dataset: {
      catalogSize,
      historicalOrders,
      stockOnHandPerSku: stockOnHand,
      basketLines: `${BASKET_MIN_LINES}-${BASKET_MAX_LINES} distinct products, 1-3 units each`,
      warehouseId: BENCHMARK_WAREHOUSE_ID,
    },
    cold: {
      label: 'cold',
      description:
        'fresh store per sale (empty in-memory caches, cold JIT), measured from process start',
      iterations: coldIterations,
      summary: coldSummary,
      samplesMs: coldSamples,
      iterationsAboveThreshold: countAboveThreshold(coldSamples, NFR1_POS_SALE_THRESHOLD_MS),
    },
    warm: {
      label: 'warm',
      description: `one long-lived store after ${warmupIterations} unmeasured warm-up sales`,
      iterations,
      summary: warmSummary,
      samplesMs: warmSamples,
      iterationsAboveThreshold: countAboveThreshold(warmSamples, NFR1_POS_SALE_THRESHOLD_MS),
    },
    repositoryOperations,
    repositoryTotalMs,
    nfr: {
      thresholdMs: NFR1_POS_SALE_THRESHOLD_MS,
      p99ColdMs: coldSummary.p99Ms,
      p99WarmMs: warmSummary.p99Ms,
      gateEvaluable,
      meetsGate,
      reason: gateEvaluable
        ? 'measured on the reference hardware profile'
        : `not evaluable here: ${referenceProfile.deviations.join('; ')}`,
    },
    notes: [
      'NFR-1 is defined as scan-to-receipt; this harness covers the backend sale command only.',
      'MongoDB round trips are excluded (in-memory adapters), so these numbers are a floor for the real path.',
      `Reference machine for a gate-grade run: ${NFR1_REFERENCE_MACHINE.cpuClass}, ` +
        `${NFR1_REFERENCE_MACHINE.memoryGiB} GB RAM, ${NFR1_REFERENCE_MACHINE.storage}.`,
      'Discount-engine and coupon evaluation are not exercised: the POS sends pre-priced lines here.',
    ],
  };
}

export function formatPosSaleBenchmarkReport(report: PosSaleBenchmarkReport): string {
  const lines: string[] = [];
  lines.push('POS sale benchmark — Phase 19 / NFR-1 (POS sale completion < 300 ms)');
  lines.push('='.repeat(78));
  lines.push(report.notice);
  lines.push('');
  lines.push(`Scope:        ${report.scope}`);
  lines.push(
    `Environment:  ${report.environment.cpuCores} core(s), ${report.environment.totalMemoryGiB} GiB RAM, ` +
      `${report.environment.cpuModel}, ${report.environment.platform}, node ${report.environment.nodeVersion}`,
  );
  lines.push(
    `Reference:    ${report.referenceProfile.isReferenceMachine ? 'MATCHES the NFR-1 reference profile' : 'DOES NOT match the NFR-1 reference profile'}`,
  );
  for (const deviation of report.referenceProfile.deviations) {
    lines.push(`              - ${deviation}`);
  }
  lines.push(
    `              not detectable from a process: ${report.referenceProfile.undetectable.join(', ')}`,
  );
  lines.push('');
  lines.push(
    `Dataset:      ${report.dataset.catalogSize} SKUs, ${report.dataset.historicalOrders} prior orders, ` +
      `${report.dataset.stockOnHandPerSku} units per SKU, baskets of ${report.dataset.basketLines}`,
  );
  lines.push('');
  lines.push(`Cold pass — ${report.cold.description}`);
  lines.push(`  ${formatSummary(report.cold.summary)}`);
  lines.push(`  iterations above ${report.nfr.thresholdMs}ms: ${report.cold.iterationsAboveThreshold}`);
  lines.push(`Warm pass — ${report.warm.description}`);
  lines.push(`  ${formatSummary(report.warm.summary)}`);
  lines.push(`  iterations above ${report.nfr.thresholdMs}ms: ${report.warm.iterationsAboveThreshold}`);
  lines.push('');
  lines.push('Repository calls recorded during the warm pass (in-memory adapters):');
  if (report.repositoryOperations.length === 0) {
    lines.push('  (none)');
  }
  for (const stat of report.repositoryOperations) {
    lines.push(
      `  ${stat.operation.padEnd(34)} calls=${String(stat.calls).padStart(5)} ` +
        `total=${stat.totalMs.toFixed(3)}ms mean=${stat.meanMs.toFixed(4)}ms`,
    );
  }
  lines.push(`  adapter total: ${report.repositoryTotalMs.toFixed(3)}ms`);
  lines.push('');
  lines.push(
    `NFR-1 gate (p99 < ${report.nfr.thresholdMs}ms): ` +
      (report.nfr.meetsGate === null
        ? `NOT EVALUABLE — ${report.nfr.reason}`
        : report.nfr.meetsGate
          ? 'MET on the reference profile'
          : 'NOT MET on the reference profile'),
  );
  lines.push(`  p99 cold ${report.nfr.p99ColdMs.toFixed(3)}ms, p99 warm ${report.nfr.p99WarmMs.toFixed(3)}ms`);
  lines.push('');
  lines.push('Notes:');
  for (const note of report.notes) {
    lines.push(`  - ${note}`);
  }
  return lines.join('\n');
}
