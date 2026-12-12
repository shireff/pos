import { createSlice, createAsyncThunk, type PayloadAction } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../platform/api-client';
import { ApiEndpoints, buildEndpoint } from '../platform/endpoints';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface SupplierContact {
  name: string;
  phone: string;
  email?: string | null;
  role?: string | null;
}

export interface Supplier {
  id: string;
  companyId: string;
  name: { ar: string; en?: string };
  phone: string;
  email?: string | null;
  address?: string | null;
  taxId?: string | null;
  paymentTermsDays: number;
  currency: string;
  isActive: boolean;
  /** The company's cash supplier: never edited, never deleted. */
  isCash: boolean;
  /** Kept because a purchase names it; no longer offered. */
  isArchived: boolean;
  archivedAt: string | null;
  isSelectable: boolean;
  contacts: SupplierContact[];
  createdAt: string;
  updatedAt: string;
}

/** What a delete actually did: removed the record, or kept it and archived it. */
export interface SupplierRemoval {
  outcome: 'deleted' | 'archived';
  supplier: Supplier | null;
}

export interface SupplierInput {
  name: { ar: string; en?: string };
  phone: string;
  email?: string | null;
  address?: string | null;
  taxId?: string | null;
  paymentTermsDays?: number;
  currency?: string;
}

export interface SupplierDetail extends Supplier {
  recentLedgerEntries: LedgerEntry[];
  recentPriceHistory: PriceHistoryEntry[];
}

export interface LedgerEntry {
  id: string;
  eventType: string;
  amountPiasters: number;
  referenceType?: string | null;
  referenceId?: string | null;
  notes?: string | null;
  occurredAt: string;
  createdAt: string;
}

export interface PriceHistoryEntry {
  id: string;
  productId: string;
  variantId?: string | null;
  unitPricePiasters: number;
  effectiveDate: string;
  recordedAt: string;
  purchaseOrderId?: string | null;
  createdAt: string;
}

export interface SupplierPerformance {
  onTimeDeliveryRate: { onTimeCount: number; totalCount: number; rate: number };
  priceVariance: number;
  narrative: string;
}

export interface SuppliersState {
  suppliers: Supplier[];
  selectedSupplier: SupplierDetail | null;
  performance: SupplierPerformance | null;
  status: 'idle' | 'loading' | 'succeeded' | 'failed';
  detailStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
  error: string | null;
}

const initialState: SuppliersState = {
  suppliers: [],
  selectedSupplier: null,
  performance: null,
  status: 'idle',
  detailStatus: 'idle',
  error: null,
};

// ─── Thunks ───────────────────────────────────────────────────────────────────

export const fetchSuppliers = createAsyncThunk<
  Supplier[],
  { query?: string; isActive?: boolean; includeArchived?: boolean; companyId?: string } | void,
  { rejectValue: string }
>('suppliers/fetchSuppliers', async (params, thunkAPI) => {
  try {
    const query = new URLSearchParams();
    query.set('companyId', params?.companyId ?? 'company-1');
    if (params?.query) query.set('query', params.query);
    if (params?.isActive !== undefined) query.set('isActive', String(params.isActive));
    if (params?.includeArchived) query.set('includeArchived', 'true');
    const url = `${ApiEndpoints.Suppliers}?${query.toString()}`;
    const response = await client.get(url);
    return (response.data.data ?? []) as Supplier[];
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to fetch suppliers');
  }
});

export const fetchSupplierById = createAsyncThunk<
  SupplierDetail,
  { supplierId: string; companyId?: string },
  { rejectValue: string }
>('suppliers/fetchSupplierById', async ({ supplierId, companyId }, thunkAPI) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierById, { id: supplierId });
    const response = await client.get(endpoint, {
      params: { companyId: companyId ?? 'company-1' },
    });
    return response.data.data as SupplierDetail;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to fetch supplier');
  }
});

export const createSupplier = createAsyncThunk<
  Supplier,
  SupplierInput & { companyId: string },
  { rejectValue: string }
>('suppliers/createSupplier', async (input, thunkAPI) => {
  try {
    const response = await client.post(ApiEndpoints.Suppliers, {
      ...input,
      companyId: input.companyId ?? 'company-1',
    });
    return response.data.data as Supplier;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to create supplier');
  }
});

export const updateSupplier = createAsyncThunk<
  Supplier,
  { supplierId: string; updates: Partial<SupplierInput>; companyId?: string },
  { rejectValue: string }
>('suppliers/updateSupplier', async ({ supplierId, updates, companyId }, thunkAPI) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierById, { id: supplierId });
    const response = await client.patch(endpoint, updates, {
      params: { companyId: companyId ?? 'company-1' },
    });
    return response.data.data as Supplier;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to update supplier');
  }
});

/**
 * Deleting a supplier, which is an archive when a purchase already names it.
 *
 * The server decides which of the two happened and says so, because they are not
 * the same thing to the person who pressed the button: one removes the vendor,
 * the other takes it out of the list and keeps every purchase that names it
 * readable.
 */
export const deleteSupplier = createAsyncThunk<
  SupplierRemoval,
  { supplierId: string; companyId?: string },
  { rejectValue: string }
>('suppliers/deleteSupplier', async ({ supplierId, companyId }, thunkAPI) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierById, { id: supplierId });
    const response = await client.delete(endpoint, {
      params: { companyId: companyId ?? 'company-1' },
    });
    return response.data.data as SupplierRemoval;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to delete supplier');
  }
});

/** Puts an archived supplier back in the list. */
export const restoreSupplier = createAsyncThunk<
  Supplier,
  { supplierId: string; companyId?: string },
  { rejectValue: string }
>('suppliers/restoreSupplier', async ({ supplierId, companyId }, thunkAPI) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierRestore, { id: supplierId });
    const response = await client.post(endpoint, {
      companyId: companyId ?? 'company-1',
    });
    return response.data.data as Supplier;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to restore supplier');
  }
});

export const recordSupplierPayment = createAsyncThunk<
  { ledgerEntry: LedgerEntry },
  {
    supplierId: string;
    amountPiasters: number;
    paymentMethod: string;
    /**
     * The gross the payment settles. Defaults to what was paid: a plain payment
     * settles exactly what left the drawer, and a payment that withholds tax or
     * takes a discount states the gross and the parts.
     */
    grossSettledPiasters?: number;
    withheldTaxPiasters?: number;
    discountPiasters?: number;
    companyId?: string;
  },
  { rejectValue: string }
>('suppliers/recordPayment', async (
  {
    supplierId,
    amountPiasters,
    paymentMethod,
    grossSettledPiasters,
    withheldTaxPiasters,
    discountPiasters,
    companyId,
  },
  thunkAPI,
) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierPayments, { id: supplierId });
    const response = await client.post(endpoint, {
      grossSettledPiasters:
        grossSettledPiasters ??
        amountPiasters + (withheldTaxPiasters ?? 0) + (discountPiasters ?? 0),
      amountPiasters,
      withheldTaxPiasters: withheldTaxPiasters ?? 0,
      discountPiasters: discountPiasters ?? 0,
      paymentMethod,
      companyId: companyId ?? 'company-1',
    });
    return response.data.data as { ledgerEntry: LedgerEntry };
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to record payment');
  }
});

export const applySupplierCreditNote = createAsyncThunk<
  { ledgerEntry: LedgerEntry },
  { supplierId: string; amountPiasters: number; reason: string; companyId?: string },
  { rejectValue: string }
>('suppliers/applyCreditNote', async ({ supplierId, amountPiasters, reason, companyId }, thunkAPI) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierCreditNotes, { id: supplierId });
    const response = await client.post(endpoint, {
      amountPiasters,
      reason,
      companyId: companyId ?? 'company-1',
    });
    return response.data.data as { ledgerEntry: LedgerEntry };
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to apply credit note');
  }
});

export const fetchSupplierPerformance = createAsyncThunk<
  SupplierPerformance,
  { supplierId: string; companyId?: string },
  { rejectValue: string }
>('suppliers/fetchPerformance', async ({ supplierId, companyId }, thunkAPI) => {
  try {
    const endpoint = buildEndpoint(ApiEndpoints.SupplierPerformance, { id: supplierId });
    const response = await client.get(endpoint, {
      params: { companyId: companyId ?? 'company-1' },
    });
    return response.data.data as SupplierPerformance;
  } catch (error) {
    if (axios.isAxiosError(error)) {
      return thunkAPI.rejectWithValue(
        (error.response as any)?.data?.error?.message || error.message,
      );
    }
    return thunkAPI.rejectWithValue('Failed to fetch supplier performance');
  }
});

// ─── Slice ────────────────────────────────────────────────────────────────────

const suppliersSlice = createSlice({
  name: 'suppliers',
  initialState,
  reducers: {
    selectSupplier(state, action: PayloadAction<Supplier | null>) {
      state.selectedSupplier = action.payload as any;
    },
    clearSupplierDetail(state) {
      state.selectedSupplier = null;
      state.detailStatus = 'idle';
      state.performance = null;
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(fetchSuppliers.pending, (state) => {
        state.status = 'loading';
        state.error = null;
      })
      .addCase(fetchSuppliers.fulfilled, (state, action) => {
        state.status = 'succeeded';
        state.suppliers = action.payload;
      })
      .addCase(fetchSuppliers.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.payload ?? 'Failed to fetch suppliers';
      })
      .addCase(fetchSupplierById.pending, (state) => {
        state.detailStatus = 'loading';
      })
      .addCase(fetchSupplierById.fulfilled, (state, action) => {
        state.detailStatus = 'succeeded';
        state.selectedSupplier = action.payload as any;
      })
      .addCase(fetchSupplierById.rejected, (state) => {
        state.detailStatus = 'failed';
      })
      .addCase(createSupplier.fulfilled, (state, action) => {
        state.suppliers.unshift(action.payload as any);
        state.selectedSupplier = action.payload as any;
      })
      .addCase(updateSupplier.fulfilled, (state, action) => {
        const idx = state.suppliers.findIndex((s) => s.id === action.payload.id);
        if (idx !== -1) state.suppliers[idx] = action.payload as any;
        if (state.selectedSupplier?.id === action.payload.id) {
          state.selectedSupplier = { ...state.selectedSupplier, ...action.payload } as any;
        }
      })
      .addCase(deleteSupplier.fulfilled, (state, action) => {
        if (action.payload.outcome === 'deleted') {
          // The record is gone, so it leaves the list by the id the screen sent.
          state.suppliers = state.suppliers.filter((s) => s.id !== action.meta.arg.supplierId);
          if (state.selectedSupplier?.id === action.meta.arg.supplierId) {
            state.selectedSupplier = null;
          }
          return;
        }
        const archived = action.payload.supplier;
        if (!archived) return;
        const idx = state.suppliers.findIndex((s) => s.id === archived.id);
        if (idx !== -1) state.suppliers[idx] = archived as any;
        if (state.selectedSupplier?.id === archived.id) {
          state.selectedSupplier = { ...state.selectedSupplier, ...archived } as any;
        }
      })
      .addCase(restoreSupplier.fulfilled, (state, action) => {
        const idx = state.suppliers.findIndex((s) => s.id === action.payload.id);
        if (idx !== -1) state.suppliers[idx] = action.payload as any;
        if (state.selectedSupplier?.id === action.payload.id) {
          state.selectedSupplier = { ...state.selectedSupplier, ...action.payload } as any;
        }
      })
      .addCase(recordSupplierPayment.fulfilled, (state, action) => {
        if (state.selectedSupplier) {
          state.selectedSupplier = {
            ...state.selectedSupplier,
            recentLedgerEntries: [action.payload.ledgerEntry, ...state.selectedSupplier.recentLedgerEntries],
          } as any;
        }
      })
      .addCase(applySupplierCreditNote.fulfilled, (state, action) => {
        if (state.selectedSupplier) {
          state.selectedSupplier = {
            ...state.selectedSupplier,
            recentLedgerEntries: [action.payload.ledgerEntry, ...state.selectedSupplier.recentLedgerEntries],
          } as any;
        }
      })
      .addCase(fetchSupplierPerformance.fulfilled, (state, action) => {
        state.performance = action.payload;
      });
  },
});

export const { selectSupplier, clearSupplierDetail } = suppliersSlice.actions;
export default suppliersSlice.reducer;
