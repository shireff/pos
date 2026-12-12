import { costState, summarizeValuation, type ValuationLine } from '@packages/domain-catalog';
import { MongoInventoryValuationSnapshotRepository } from '../ports';

export interface InventoryValuationInput {
  companyId: string;
  warehouseId?: string;
  date: string;
}

/** One valued line, with the state of the cost it was valued at. */
export interface InventoryValuationItem {
  productId: string;
  variantId: string | null;
  batchId: string | null;
  quantity: number;
  /** Stored unit cost in piasters. Zero means the cost is not recorded. */
  unitCost: number;
  /**
   * Whether `unitCost` is a real cost. A line whose cost is unknown is reported
   * with `knownCost: false` and its `totalValue` is 0 for arithmetic only; it is
   * excluded from `totalPortfolioValue` and counted in `unknownCostLineCount`,
   * so the total never silently claims to cover it.
   */
  knownCost: boolean;
  totalValue: number;
}

export interface InventoryValuationOutput {
  date: string;
  warehouseId: string;
  /** Sum of the lines whose cost is known. */
  totalPortfolioValue: number;
  valuedLineCount: number;
  /** Lines the valuation could not value because no purchase price is recorded. */
  unknownCostLineCount: number;
  unknownCostQuantity: number;
  items: InventoryValuationItem[];
}

export class InventoryValuationReport {
  constructor(private readonly valuationRepo: MongoInventoryValuationSnapshotRepository) {}

  async execute(input: InventoryValuationInput): Promise<InventoryValuationOutput> {
    const warehouseId = input.warehouseId ?? 'all';
    const snapshots = await this.valuationRepo.findByCompanyWarehouseDate(input.companyId, warehouseId, input.date);

    // Valuation goes through the catalog's cost rule rather than multiplying
    // here: a cost of zero means "not recorded", and a report that multiplies it
    // values the shop's stock at less than it is worth without saying so.
    const lines: ValuationLine[] = snapshots.map((snapshot) => ({
      quantity: snapshot.quantityOnHand,
      unitCostPiasters: snapshot.costPricePiasters,
    }));
    const summary = summarizeValuation(lines);

    const items: InventoryValuationItem[] = snapshots.map((snapshot) => ({
      productId: snapshot.productId,
      variantId: snapshot.variantId,
      batchId: snapshot.batchId,
      quantity: snapshot.quantityOnHand,
      unitCost: snapshot.costPricePiasters,
      knownCost: costState(snapshot.costPricePiasters).kind === 'known',
      totalValue: snapshot.totalValuePiasters,
    }));

    return {
      date: input.date,
      warehouseId,
      totalPortfolioValue: summary.valuePiasters,
      valuedLineCount: summary.valuedLineCount,
      unknownCostLineCount: summary.unknownCostLineCount,
      unknownCostQuantity: summary.unknownCostQuantity,
      items,
    };
  }
}
