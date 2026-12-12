import { client } from '../../platform/api-client';
import { ApiEndpoints } from '../../platform/endpoints';

/**
 * The restaurant's floor, over the product's own API.
 *
 * Types only: what the server promises in a response, so the screen does not
 * have to guess at a shape or re-derive a total the server already decided. The
 * totals here are the server's, voided lines excluded, which is the number the
 * waiter reads out to the table.
 */
export interface FloorTable {
  id: string;
  branchId: string;
  name: string;
  seats: number;
  zone: string | null;
  isActive: boolean;
}

export interface TicketLine {
  key: string;
  productId: string;
  productVariantId: string;
  name: string;
  unitPricePiasters: number;
  quantity: number;
  discountPiasters: number;
  kitchenState: 'new' | 'ready' | null;
  voidedAt: string | null;
  voidReason: string | null;
  voidedByUserId: string | null;
  lineTotalPiasters: number;
}

export interface Ticket {
  id: string;
  tableId: string | null;
  tableName: string | null;
  guests: number | null;
  status: 'open' | 'closed';
  orderId: string | null;
  invoiceNumber: string | null;
  openedAt: string;
  closedAt: string | null;
  subtotalPiasters: number;
  discountPiasters: number;
  grandTotalPiasters: number;
  paidPiasters: number;
  duePiasters: number;
  lineCount: number;
  kitchenOpenLines: number;
  lines: TicketLine[];
  payments: Array<{ tenderType: string; amountPiasters: number }>;
}

export interface FloorSlot {
  table: FloorTable;
  ticket: Ticket | null;
}

export interface ClosedBill {
  ticket: Ticket;
  order: { id: string; invoiceNumber?: string | null; grandTotalPiasters: number };
}

interface Envelope<T> {
  success: boolean;
  data: T;
}

function withId(path: string, id: string): string {
  return path.replace(':id', encodeURIComponent(id));
}

async function getJson<T>(url: string): Promise<T> {
  const response = await client.get<Envelope<T>>(url);
  return response.data.data;
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await client.post<Envelope<T>>(url, body);
  return response.data.data;
}

export const restaurantApi = {
  floor: (branchId?: string | null): Promise<{ branchId: string; tables: FloorSlot[] }> => {
    const query = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
    return getJson(`${ApiEndpoints.RestaurantTables}${query}`);
  },

  createTable: (input: {
    branchId: string;
    name: string;
    seats?: number;
    zone?: string | null;
  }): Promise<FloorTable> => postJson(ApiEndpoints.RestaurantTables, input),

  updateTable: (
    tableId: string,
    patch: { name?: string; seats?: number; zone?: string | null; isActive?: boolean },
  ): Promise<FloorTable> =>
    client
      .patch<Envelope<FloorTable>>(withId(ApiEndpoints.RestaurantTableById, tableId), patch)
      .then((response) => response.data.data),

  openTicket: (input: {
    tableId: string;
    guests?: number | null;
    shiftSessionId?: string | null;
  }): Promise<Ticket> => postJson(ApiEndpoints.RestaurantTickets, input),

  ticket: (ticketId: string): Promise<Ticket> =>
    getJson(withId(ApiEndpoints.RestaurantTicketById, ticketId)),

  addLine: (
    ticketId: string,
    line: {
      productId: string;
      productVariantId: string;
      name: string;
      unitPricePiasters: number;
      quantity?: number;
      discountPiasters?: number;
    },
  ): Promise<Ticket> => postJson(withId(ApiEndpoints.RestaurantTicketLines, ticketId), line),

  voidLine: (ticketId: string, lineKey: string, reason: string): Promise<Ticket> =>
    postJson(
      withId(ApiEndpoints.RestaurantTicketLineVoid, ticketId).replace(
        ':key',
        encodeURIComponent(lineKey),
      ),
      { reason },
    ),

  setKitchenState: (ticketId: string, lineKey: string, state: 'new' | 'ready'): Promise<Ticket> =>
    postJson(
      withId(ApiEndpoints.RestaurantTicketLineKitchen, ticketId).replace(
        ':key',
        encodeURIComponent(lineKey),
      ),
      { state },
    ),

  close: (
    ticketId: string,
    payments: Array<{ tenderType: string; amountPiasters: number }>,
  ): Promise<ClosedBill> => postJson(withId(ApiEndpoints.RestaurantTicketClose, ticketId), { payments }),
};

/** The message the server sent, for a screen that has to say what went wrong. */
export function apiErrorMessage(error: unknown): string {
  const anyError = error as {
    response?: { data?: { error?: { message?: string } | string; message?: string } };
    message?: string;
  };
  const body = anyError?.response?.data;
  if (typeof body?.error === 'string') return body.error;
  if (body?.error && typeof body.error === 'object' && body.error.message) return body.error.message;
  if (body?.message) return body.message;
  return anyError?.message ?? 'The request failed';
}
