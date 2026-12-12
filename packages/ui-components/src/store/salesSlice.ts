import { createSlice, createAsyncThunk, type PayloadAction } from '@reduxjs/toolkit';
import axios from 'axios';
import { client } from '../platform/api-client';
import { ApiEndpoints, buildEndpoint } from '../platform/endpoints';

// ─── Types ────────────────────────────────────────────────────────────────────

export type TenderType =
    | 'cash'
    | 'card'
    | 'vodafone_cash'
    | 'orange_cash'
    | 'etisalat_cash'
    | 'we_pay'
    | 'instapay'
    | 'bank_transfer'
    | 'customer_credit'
    | 'store_credit';

export interface OrderLine {
    id: string;
    productVariantId: string;
    productId: string;
    /** The name the sale recorded; a receipt prints this, never the variant id. */
    productName?: string;
    batchId: string | null;
    quantity: number;
    unitPricePiasters: number;
    discountAmountPiasters: number;
    taxAmountPiasters: number;
    lineTotalPiasters: number;
    /** The treatment the sale recorded on this line; absent on older orders. */
    taxTreatment?: 'standard' | 'exempt' | 'zero_rated';
    /** The schedule entry the line was exempted under, when it was. */
    taxExemptionCode?: string | null;
}

export interface OrderPayment {
    id: string;
    tenderType: TenderType;
    amountPiasters: number;
    providerReference: string | null;
}

/** How the money goes back. A store credit is not a tender, it is a refund. */
export type RefundMethod = TenderType | 'store_credit';

export interface OrderReturnLine {
    id: string;
    originalOrderLineId: string;
    productVariantId: string;
    /** The name the sale recorded, so a return notice can print something real. */
    productName?: string;
    batchId: string | null;
    quantity: number;
    refundAmountPiasters: number;
}

export interface OrderReturn {
    id: string;
    originalOrderId: string;
    returnedByUserId: string;
    approvedByUserId: string | null;
    reason: string;
    refundMethod: RefundMethod;
    status: 'pending_approval' | 'approved' | 'rejected';
    refundAmountPiasters: number;
    createdAt: string;
    updatedAt: string;
    lines: OrderReturnLine[];
}

export interface Order {
    id: string;
    companyId: string;
    branchId: string;
    cashierId: string;
    customerId: string | null;
    clientTxnId: string;
    shiftSessionId: string | null;
    status: 'pending' | 'completed' | 'partially_returned' | 'fully_returned' | 'voided';
    /** The number the customer reads on the printed invoice, from the shop series. */
    invoiceNumber?: string | null;
    /**
     * Standard tax invoice or simplified. Absent on sales written before the
     * distinction existed, which are treated as simplified: a simplified receipt
     * is what the till printed for them.
     */
    invoiceKind?: 'standard' | 'simplified';
    /**
     * The buyer identity the sale recorded, when it recorded one. A standard tax
     * invoice names the buyer, and the A4 sheet prints this block or is not
     * offered at all.
     */
    buyer?: {
        name?: string | null;
        taxRegistrationNumber?: string | null;
        commercialRegisterNumber?: string | null;
        nationalId?: string | null;
        address?: unknown;
    } | null;
    /** The table a restaurant's bill was for, copied from the ticket at the close. */
    tableId?: string | null;
    tableName?: string | null;
    subtotalPiasters: number;
    discountTotalPiasters: number;
    taxTotalPiasters: number;
    grandTotalPiasters: number;
    lines: OrderLine[];
    payments: OrderPayment[];
    returns: OrderReturn[];
    createdAt: string;
    updatedAt: string;
}

/** A price offered, before any money changes hands. */
export type QuoteStatus = 'draft' | 'sent' | 'converted' | 'expired' | 'cancelled';

export interface QuoteLine {
    id: string;
    productVariantId: string;
    productId: string;
    description: string;
    quantity: number;
    unitPricePiasters: number;
    discountAmountPiasters: number;
}

export interface Quote {
    id: string;
    companyId: string;
    branchId: string;
    /** The quote's own series, never the invoice series. */
    quoteNumber: string;
    customerId: string | null;
    customerName: string | null;
    createdByUserId: string;
    status: QuoteStatus;
    validUntil: string;
    subtotalPiasters: number;
    discountTotalPiasters: number;
    totalPiasters: number;
    convertedOrderId: string | null;
    notes: string | null;
    createdAt: string;
    updatedAt: string;
    lines: QuoteLine[];
}

/**
 * Whether a quote can still become a sale.
 *
 * The server decides this for real (the aggregate refuses a converted, cancelled
 * or expired quote); this exists so the screen does not offer a button that will
 * be refused. Both read the same three conditions, in the same order.
 */
export function quoteCanBeConverted(
    quote: Pick<Quote, 'status' | 'validUntil'>,
    now: Date = new Date(),
): boolean {
    if (quote.status === 'converted' || quote.status === 'cancelled') return false;
    return new Date(quote.validUntil).getTime() > now.getTime();
}

export interface CreateQuoteInput {
    branchId: string;
    customerId?: string | null;
    customerName?: string | null;
    /** ISO instant the price stops being offered. */
    validUntil: string;
    notes?: string | null;
    lines: Array<{
        productVariantId: string;
        productId: string;
        description: string;
        quantity: number;
        unitPricePiasters: number;
        discountAmountPiasters?: number;
    }>;
}

export interface CreateOrderInput {
    companyId?: string;
    branchId: string;
    cashierId?: string;
    warehouseId?: string;
    clientTxnId: string;
    customerId?: string | null;
    shiftSessionId?: string | null;
    lines: Array<{
        productVariantId: string;
        productId: string;
        batchId?: string | null;
        isBundle?: boolean;
        quantity: number;
        unitPricePiasters: number;
        discountAmountPiasters?: number;
        taxAmountPiasters?: number;
    }>;
    payments: Array<{ tenderType: TenderType; amountPiasters: number; providerReference?: string | null }>;
}

export interface ShiftSession {
    id: string;
    companyId: string;
    branchId: string;
    cashierId: string;
    openedAt: string;
    closedAt: string | null;
    openingCashPiasters: number;
    closingCashPiasters: number | null;
    status: 'open' | 'closed';
}

export interface SalesState {
    orders: Order[];
    currentOrder: Order | null;
    currentShift: ShiftSession | null;
    status: 'idle' | 'loading' | 'succeeded' | 'failed';
    error: string | null;
    /** Returns still waiting for an approval, newest first. */
    pendingReturns: OrderReturn[];
    returnsStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
    returnsError: string | null;
    /** The return this session just took or decided, for the notice it prints. */
    lastReturn: OrderReturn | null;
    /** Prices offered, newest first. */
    quotes: Quote[];
    quotesStatus: 'idle' | 'loading' | 'succeeded' | 'failed';
    quotesError: string | null;
}

const initialState: SalesState = {
    orders: [],
    currentOrder: null,
    currentShift: null,
    status: 'idle',
    error: null,
    pendingReturns: [],
    returnsStatus: 'idle',
    returnsError: null,
    lastReturn: null,
    quotes: [],
    quotesStatus: 'idle',
    quotesError: null,
};

// ─── Thunks ───────────────────────────────────────────────────────────────────

export const createOrder = createAsyncThunk<Order, CreateOrderInput, { rejectValue: string }>(
    'sales/createOrder',
    async (input, thunkAPI) => {
        try {
            const response = await client.post(ApiEndpoints.Orders, input);
            return response.data.data as Order;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error
                        ?.message || error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to create order');
        }
    },
);

export const fetchOrderById = createAsyncThunk<Order, string, { rejectValue: string }>(
    'sales/fetchOrderById',
    async (id, thunkAPI) => {
        try {
            const endpoint = buildEndpoint(ApiEndpoints.OrderById, { id });
            const response = await client.get(endpoint);
            return response.data.data as Order;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error
                        ?.message || error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to fetch order');
        }
    },
);

export interface ProcessReturnInput {
    orderId: string;
    /** At least five characters: the reason is what the approver decides on. */
    reason: string;
    refundMethod?: RefundMethod;
    warehouseId?: string;
    lines: Array<{ orderLineId: string; batchId?: string | null; returnQuantity: number }>;
}

/**
 * Takes a return against a recorded sale.
 *
 * The approval threshold is deliberately absent: it is the company's setting and
 * the server reads it. Sending it from here let the cashier asking for the refund
 * set the limit on their own refund.
 */
export const processReturn = createAsyncThunk<
    { returned: OrderReturn; autoApproved: boolean },
    ProcessReturnInput,
    { rejectValue: string }
>('sales/processReturn', async ({ orderId, ...body }, thunkAPI) => {
    try {
        const endpoint = buildEndpoint(ApiEndpoints.OrderReturn, { id: orderId });
        const response = await client.post(endpoint, body);
        return {
            returned: response.data.data as OrderReturn,
            autoApproved: Boolean(response.data?.autoApproved),
        };
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                    error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to process return');
    }
});

/** The returns waiting for somebody with sales.refund.approve. */
export const fetchPendingReturns = createAsyncThunk<OrderReturn[], void, { rejectValue: string }>(
    'sales/fetchPendingReturns',
    async (_, thunkAPI) => {
        try {
            const response = await client.get(ApiEndpoints.Returns);
            return (response.data?.data ?? []) as OrderReturn[];
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                        error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to load the returns waiting for approval');
        }
    },
);

export const approveReturn = createAsyncThunk<
    OrderReturn,
    { orderId: string; returnId: string },
    { rejectValue: string }
>('sales/approveReturn', async ({ orderId, returnId }, thunkAPI) => {
    try {
        const endpoint = buildEndpoint(ApiEndpoints.OrderReturnApprove, { id: orderId, returnId });
        const response = await client.post(endpoint, {});
        return response.data.data as OrderReturn;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                    error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to approve the return');
    }
});

/**
 * Refuses a pending refund. The reason is kept in the audit trail, because the
 * return record itself does not hold one; nothing was ever moved for a pending
 * return, so rejecting it does not touch stock or loyalty.
 */
export const rejectReturn = createAsyncThunk<
    OrderReturn,
    { orderId: string; returnId: string; reason: string },
    { rejectValue: string }
>('sales/rejectReturn', async ({ orderId, returnId, reason }, thunkAPI) => {
    try {
        const endpoint = buildEndpoint(ApiEndpoints.OrderReturnReject, { id: orderId, returnId });
        const response = await client.post(endpoint, { reason });
        return response.data.data as OrderReturn;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                    error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to reject the return');
    }
});

export const voidOrder = createAsyncThunk<
    Order,
    { orderId: string; reason: string; currentShiftSessionId?: string | null },
    { rejectValue: string }
>('sales/voidOrder', async ({ orderId, reason, currentShiftSessionId }, thunkAPI) => {
    try {
        const endpoint = buildEndpoint(ApiEndpoints.OrderVoid, { id: orderId });
        const response = await client.post(endpoint, { reason, currentShiftSessionId });
        return response.data.data as Order;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                    error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to void order');
    }
});

export const fetchQuotes = createAsyncThunk<Quote[], { branchId?: string } | void, { rejectValue: string }>(
    'sales/fetchQuotes',
    async (params, thunkAPI) => {
        try {
            const response = await client.get(ApiEndpoints.Quotes, {
                params: params?.branchId ? { branchId: params.branchId } : undefined,
            });
            return (response.data?.data ?? []) as Quote[];
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                        error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to load the quotes');
        }
    },
);

export const createQuote = createAsyncThunk<Quote, CreateQuoteInput, { rejectValue: string }>(
    'sales/createQuote',
    async (input, thunkAPI) => {
        try {
            const response = await client.post(ApiEndpoints.Quotes, input);
            return response.data.data as Quote;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                        error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to create the quote');
        }
    },
);

/**
 * Turns a quote into a sale, taking the payment with it.
 *
 * The quote is a price offered and the sale is money taken, so the payment is
 * part of this call and never an afterthought: the sale is created by the same
 * command as a counter sale, which is what keeps stock, tax and credit rules
 * identical to the register.
 */
export const convertQuote = createAsyncThunk<
    Quote,
    { quoteId: string; payments: Array<{ tenderType: TenderType; amountPiasters: number }>; shiftSessionId?: string | null },
    { rejectValue: string }
>('sales/convertQuote', async ({ quoteId, payments, shiftSessionId }, thunkAPI) => {
    try {
        const endpoint = buildEndpoint(ApiEndpoints.QuoteConvert, { id: quoteId });
        const response = await client.post(endpoint, { payments, shiftSessionId: shiftSessionId ?? null });
        return response.data.data as Quote;
    } catch (error) {
        if (axios.isAxiosError(error)) {
            return thunkAPI.rejectWithValue(
                (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                    error.message,
            );
        }
        return thunkAPI.rejectWithValue('Failed to convert the quote');
    }
});

export const openShift = createAsyncThunk<ShiftSession, { branchId: string; cashierId?: string; openingCashPiasters: number }, { rejectValue: string }>(
    'sales/openShift',
    async ({ branchId, cashierId, openingCashPiasters }, thunkAPI) => {
        try {
            const response = await client.post(ApiEndpoints.ShiftOpen, {
                branchId,
                cashierId,
                openingCashPiasters,
            });
            return response.data.data as ShiftSession;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                        error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to open shift');
        }
    },
);

export const fetchCurrentShift = createAsyncThunk<ShiftSession | null, { branchId?: string; cashierId?: string }, { rejectValue: string }>(
    'sales/fetchCurrentShift',
    async ({ branchId, cashierId }, thunkAPI) => {
        try {
            const params = new URLSearchParams();
            if (branchId) params.set('branchId', branchId);
            if (cashierId) params.set('cashierId', cashierId);
            const qs = params.toString();
            const response = await client.get(`${ApiEndpoints.ShiftCurrent}${qs ? `?${qs}` : ''}`);
            return (response.data.data as ShiftSession | null) ?? null;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                        error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to fetch current shift');
        }
    },
);

export const closeShift = createAsyncThunk<ShiftSession, { shiftSessionId: string; closingCashPiasters: number }, { rejectValue: string }>(
    'sales/closeShift',
    async ({ shiftSessionId, closingCashPiasters }, thunkAPI) => {
        try {
            const response = await client.post(ApiEndpoints.ShiftClose, {
                shiftSessionId,
                closingCashPiasters,
            });
            return response.data.data as ShiftSession;
        } catch (error) {
            if (axios.isAxiosError(error)) {
                return thunkAPI.rejectWithValue(
                    (error.response as { data?: { error?: { message?: string } } })?.data?.error?.message ||
                        error.message,
                );
            }
            return thunkAPI.rejectWithValue('Failed to close shift');
        }
    },
);

// ─── Slice ────────────────────────────────────────────────────────────────────

const salesSlice = createSlice({
    name: 'sales',
    initialState,
    reducers: {
        clearCurrentOrder(state) {
            state.currentOrder = null;
        },
        setCurrentOrder(state, action: PayloadAction<Order>) {
            state.currentOrder = action.payload;
        },
        setCurrentShift(state, action: PayloadAction<ShiftSession | null>) {
            state.currentShift = action.payload;
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(createOrder.pending, (state) => {
                state.status = 'loading';
                state.error = null;
            })
            .addCase(createOrder.fulfilled, (state, action) => {
                state.status = 'succeeded';
                state.currentOrder = action.payload;
                state.orders.unshift(action.payload);
            })
            .addCase(createOrder.rejected, (state, action) => {
                state.status = 'failed';
                state.error = action.payload ?? 'Failed to create order';
            })
            .addCase(fetchOrderById.fulfilled, (state, action) => {
                state.currentOrder = action.payload;
                const idx = state.orders.findIndex((o) => o.id === action.payload.id);
                if (idx !== -1) state.orders[idx] = action.payload;
            })
            .addCase(processReturn.pending, (state) => {
                state.returnsStatus = 'loading';
                state.returnsError = null;
            })
            .addCase(processReturn.fulfilled, (state, action) => {
                state.returnsStatus = 'succeeded';
                state.lastReturn = action.payload.returned;
                // A return that needed no approval is already decided; one that
                // does belongs in the queue the approver is watching.
                const settled = action.payload.autoApproved;
                state.pendingReturns = settled
                    ? state.pendingReturns
                    : [action.payload.returned, ...state.pendingReturns];
                const order = state.currentOrder;
                if (order && order.id === action.payload.returned.originalOrderId) {
                    state.currentOrder = {
                        ...order,
                        returns: [...order.returns, action.payload.returned],
                    };
                }
            })
            .addCase(processReturn.rejected, (state, action) => {
                state.returnsStatus = 'failed';
                state.returnsError = action.payload ?? 'Failed to process the return';
            })
            .addCase(fetchPendingReturns.pending, (state) => {
                state.returnsStatus = 'loading';
                state.returnsError = null;
            })
            .addCase(fetchPendingReturns.fulfilled, (state, action) => {
                state.returnsStatus = 'succeeded';
                state.pendingReturns = action.payload;
            })
            .addCase(fetchPendingReturns.rejected, (state, action) => {
                state.returnsStatus = 'failed';
                state.returnsError = action.payload ?? 'Failed to load the returns waiting for approval';
            })
            .addCase(approveReturn.fulfilled, (state, action) => {
                state.returnsStatus = 'succeeded';
                state.lastReturn = action.payload;
                state.pendingReturns = state.pendingReturns.filter((r) => r.id !== action.payload.id);
            })
            .addCase(approveReturn.rejected, (state, action) => {
                state.returnsStatus = 'failed';
                state.returnsError = action.payload ?? 'Failed to approve the return';
            })
            .addCase(rejectReturn.fulfilled, (state, action) => {
                state.returnsStatus = 'succeeded';
                state.lastReturn = action.payload;
                state.pendingReturns = state.pendingReturns.filter((r) => r.id !== action.payload.id);
            })
            .addCase(rejectReturn.rejected, (state, action) => {
                state.returnsStatus = 'failed';
                state.returnsError = action.payload ?? 'Failed to reject the return';
            })
            .addCase(voidOrder.fulfilled, (state, action) => {
                const idx = state.orders.findIndex((o) => o.id === action.payload.id);
                if (idx !== -1) state.orders[idx] = action.payload;
            })
            .addCase(fetchQuotes.pending, (state) => {
                state.quotesStatus = 'loading';
                state.quotesError = null;
            })
            .addCase(fetchQuotes.fulfilled, (state, action) => {
                state.quotesStatus = 'succeeded';
                state.quotes = action.payload;
            })
            .addCase(fetchQuotes.rejected, (state, action) => {
                state.quotesStatus = 'failed';
                state.quotesError = action.payload ?? 'Failed to load the quotes';
            })
            .addCase(createQuote.pending, (state) => {
                state.quotesStatus = 'loading';
                state.quotesError = null;
            })
            .addCase(createQuote.fulfilled, (state, action) => {
                state.quotesStatus = 'succeeded';
                state.quotes = [action.payload, ...state.quotes];
            })
            .addCase(createQuote.rejected, (state, action) => {
                state.quotesStatus = 'failed';
                state.quotesError = action.payload ?? 'Failed to create the quote';
            })
            .addCase(convertQuote.fulfilled, (state, action) => {
                state.quotesStatus = 'succeeded';
                // The quote keeps its identity and points at the order it became.
                state.quotes = state.quotes.map((quote) =>
                    quote.id === action.payload.id ? action.payload : quote,
                );
            })
            .addCase(convertQuote.rejected, (state, action) => {
                state.quotesStatus = 'failed';
                state.quotesError = action.payload ?? 'Failed to convert the quote';
            })
            .addCase(openShift.fulfilled, (state, action) => {
                state.currentShift = action.payload;
            })
            .addCase(fetchCurrentShift.fulfilled, (state, action) => {
                state.currentShift = action.payload;
            })
            .addCase(closeShift.fulfilled, (state, action) => {
                state.currentShift = action.payload;
            });
    },
});

export const { clearCurrentOrder, setCurrentOrder, setCurrentShift } = salesSlice.actions;
export default salesSlice.reducer;
