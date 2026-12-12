import { NextRequest } from 'next/server';
import { DomainError, handleApiError } from '../../../../lib/errors';
import { TableRefusedError, TicketRefusedError } from '@packages/domain-sales';

/**
 * A refusal from the restaurant's own rules, as a response a person can act on.
 *
 * The codes are the domain's: a table that already holds a ticket is a conflict
 * (409) because the answer is the ticket that exists, not a corrected request;
 * a missing table or ticket is a 404; everything else is a request the shop's
 * rule will not accept (422), with the message the domain wrote.
 */
export function handleRestaurantError(error: unknown, request: NextRequest) {
  if (error instanceof TableRefusedError || error instanceof TicketRefusedError) {
    const status = error.code.endsWith('_NOT_FOUND')
      ? 404
      : error.code === 'TABLE_HAS_OPEN_TICKET' || error.code === 'TABLE_INACTIVE'
        ? 409
        : 422;
    return handleApiError(new DomainError(error.code, error.message, status), request);
  }
  return handleApiError(error, request);
}
