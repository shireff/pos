/** A single line rendered on the receipt. */
export interface ReceiptLine {
  name: string;
  qty: number;
  unitPricePiasters: number;
}

/** How the tenant wants its receipts printed. Mirrors ReceiptFormat in application/sales. */
export interface ReceiptFormat {
  fontFamily: 'A' | 'B';
  fontSize: 1 | 2 | 3;
}

/** Language-agnostic payload produced by the application/UI layer. */
export interface ReceiptPayload {
  orderId: string;
  lines: ReceiptLine[];
  grandTotalPiasters: number;
  taxPiasters?: number;
  discountPiasters?: number;
  companyName: string;
  branchName: string;
  cashierId: string;
  createdAt?: string;
  /** The tenant's receipt font and size; omitted means the printer's defaults. */
  format?: ReceiptFormat;
}

/** Result of a print attempt. */
export interface PrintResult {
  /** True when the physical (or simulated) print succeeded. */
  success: boolean;
  /** True when the caller should show a digital receipt instead. */
  fallbackRequired: boolean;
}
