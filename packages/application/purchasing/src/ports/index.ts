import { PurchaseOrder, GoodsReceipt, SupplierInvoice } from '@packages/domain-purchasing';
import {
  StockMovementEventRepository,
  StockItemRepository,
} from '@packages/application-inventory';

export type { StockMovementEventRepository, StockItemRepository };

export interface PurchaseOrderFilter {
  status?: string;
  supplierId?: string;
  dateFrom?: string;
  dateTo?: string;
}

export interface PurchaseOrderRepository {
  findById(id: string, companyId: string): Promise<PurchaseOrder | null>;
  findByCompany(
    companyId: string,
    filter?: PurchaseOrderFilter,
  ): Promise<PurchaseOrder[]>;
  save(po: PurchaseOrder): Promise<void>;
}

export interface GoodsReceiptRepository {
  findById(id: string): Promise<GoodsReceipt | null>;
  findByPurchaseOrder(purchaseOrderId: string): Promise<GoodsReceipt[]>;
  save(gr: GoodsReceipt): Promise<void>;
}

export interface SupplierInvoiceRepository {
  findById(id: string): Promise<SupplierInvoice | null>;
  findByPurchaseOrder(purchaseOrderId: string): Promise<SupplierInvoice[]>;
  save(invoice: SupplierInvoice): Promise<void>;
}

export type {
  SupplierFilter,
  SupplierRepository,
  SupplierUsage,
  SupplierUsagePort,
  SupplierLedgerEntryRepository,
  SupplierPriceHistoryRepository,
} from './suppliers';

/**
 * The one product flag a receipt has to know about.
 *
 * A batch-tracked item is a lot with an expiry: if the receipt does not record the
 * lot, the batch exists in the schema and nothing can ever trace the medicine that
 * left the shelf. The receipt asks the product rather than the caller, so a client
 * cannot opt out by leaving a field out.
 */
export interface BatchTrackingReaderPort {
  requiresBatchTracking(companyId: string, productId: string): Promise<boolean>;
}

/**
 * Records a received lot: its number, its expiry and how much of it arrived.
 *
 * The receipt names the lot; this port is what makes the lot exist, because the
 * batches collection, its entity and its repository all existed with nothing that
 * wrote to them.
 */
export interface BatchReceiptRecorderPort {
  recordReceipt(input: {
    companyId: string;
    productId: string;
    variantId: string | null;
    warehouseId: string;
    batchNumber: string;
    expiryDate: string;
    manufacturingDate?: string | null;
    quantity: number;
    costPricePiasters: number;
  }): Promise<{ batchId: string }>;
}
