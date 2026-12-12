import {
  ChartOfAccounts,
  DeliveryNotePosting,
  DeliveredGoodsInvoicePosting,
  type JournalLine,
  type JournalSourceType,
} from '@packages/domain-accounting';
import { DeliveryNote, DeliveryNoteError } from '@packages/domain-sales';

/**
 * Goods that leave the shop before the invoice is written.
 *
 * Two use cases and one rule between them: the movement and the posting happen
 * together or not at all. A delivery that moved stock and failed to post would
 * leave the shelf short and the books full, which is the failure the chart lane
 * closed for write-offs, and a delivery that posted and failed to move stock
 * would be the same lie the other way round. That is why the write goes through
 * a single `commit` and not through two repositories the caller has to remember
 * to call in the right order.
 */
export interface DeliveryNoteRepository {
  findById(id: string, companyId: string): Promise<DeliveryNote | null>;
  save(note: DeliveryNote): Promise<void>;
}

export interface DeliveryChartReader {
  /** The shop's own chart, by company and branch, with its roles resolved. */
  chartFor(companyId: string, branchId: string): Promise<ChartOfAccounts>;
}

export interface DeliveryStockMovement {
  productId: string;
  productVariantId: string;
  quantity: number;
  /** What this line cost, taken from the stock at the moment it left. */
  unitCostPiasters: number;
}

export interface DeliveryJournal {
  sourceType: JournalSourceType;
  sourceId: string;
  occurredAt: string;
  memo: string;
  lines: readonly JournalLine[];
}

export interface DeliveryNoteCommit {
  /** One transaction: the movements, the entry and the note, or none of them. */
  commit(input: {
    note: DeliveryNote;
    movements: readonly DeliveryStockMovement[];
    journal: DeliveryJournal;
  }): Promise<void>;
}

export interface IssueDeliveryNoteInput {
  companyId: string;
  deliveryNoteId: string;
  /** Cost of each line, by variant, as the stock holds it now. */
  costByVariant: Readonly<Record<string, number>>;
  issuedAt?: string;
}

export class IssueDeliveryNote {
  constructor(
    private readonly notes: DeliveryNoteRepository,
    private readonly chart: DeliveryChartReader,
    private readonly commit: DeliveryNoteCommit,
  ) {}

  async execute(input: IssueDeliveryNoteInput): Promise<DeliveryNote> {
    const note = await this.notes.findById(input.deliveryNoteId, input.companyId);
    if (!note) throw new DeliveryNoteError('DELIVERY_NOTE_EMPTY', `Delivery note ${input.deliveryNoteId} is not on file.`);

    const movements: DeliveryStockMovement[] = note.lines.map((line) => {
      const unitCostPiasters = input.costByVariant[line.productVariantId];
      if (!Number.isFinite(unitCostPiasters) || unitCostPiasters <= 0) {
        throw new DeliveryNoteError(
          'DELIVERY_NOTE_COST_MISSING',
          `No cost is known for ${line.productVariantId}, so the goods cannot leave: the delivery posts their cost out of stock.`,
        );
      }
      return {
        productId: line.productId,
        productVariantId: line.productVariantId,
        quantity: line.quantity,
        unitCostPiasters,
      };
    });

    const costPiasters = movements.reduce(
      (sum, movement) => sum + Math.round(movement.quantity * movement.unitCostPiasters),
      0,
    );

    const chart = await this.chart.chartFor(input.companyId, note.branchId);
    const lines = DeliveryNotePosting.lines({ costPiasters, reference: note.noteNumber }, chart);
    if (lines.length === 0) {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_COST_MISSING',
        'The delivery would post nothing, so it is refused rather than leaving stock the ledger cannot follow.',
      );
    }

    note.issue(costPiasters, input.issuedAt ?? new Date().toISOString());

    await this.commit.commit({
      note,
      movements,
      journal: {
        sourceType: 'delivery_note',
        sourceId: note.id,
        occurredAt: note.issuedAt ?? new Date().toISOString(),
        memo: `بضاعة مسلمة (${note.noteNumber})`,
        lines,
      },
    });

    return note;
  }
}

export interface InvoiceDeliveryNoteInput {
  companyId: string;
  deliveryNoteId: string;
  /** The sale that bills these goods. */
  orderId: string;
  netPiasters: number;
  taxPiasters: number;
  occurredAt?: string;
}

/**
 * The invoice catching up with goods that already left.
 *
 * The cost comes from the note, not from the caller: 118 carries exactly what
 * the delivery posted, and an invoice that charged a different number would
 * leave a residue on 118 that nobody could explain.
 */
export class InvoiceDeliveryNote {
  constructor(
    private readonly notes: DeliveryNoteRepository,
    private readonly chart: DeliveryChartReader,
    private readonly commit: DeliveryNoteCommit,
  ) {}

  async execute(input: InvoiceDeliveryNoteInput): Promise<DeliveryNote> {
    const note = await this.notes.findById(input.deliveryNoteId, input.companyId);
    if (!note) throw new DeliveryNoteError('DELIVERY_NOTE_EMPTY', `Delivery note ${input.deliveryNoteId} is not on file.`);
    if (note.costPiasters === null) {
      throw new DeliveryNoteError(
        'DELIVERY_NOTE_NOT_ISSUED',
        'This note has not posted its cost, so there is nothing on 118 to clear.',
      );
    }

    const chart = await this.chart.chartFor(input.companyId, note.branchId);
    const lines = DeliveredGoodsInvoicePosting.lines(
      {
        netPiasters: input.netPiasters,
        taxPiasters: input.taxPiasters,
        costPiasters: note.costPiasters,
        reference: note.noteNumber,
      },
      chart,
    );

    note.markInvoiced(input.orderId);

    await this.commit.commit({
      note,
      movements: [],
      journal: {
        sourceType: 'delivered_goods_invoice',
        sourceId: note.id,
        occurredAt: input.occurredAt ?? new Date().toISOString(),
        memo: `فاتورة بضاعة مسلمة (${note.noteNumber})`,
        lines,
      },
    });

    return note;
  }
}
