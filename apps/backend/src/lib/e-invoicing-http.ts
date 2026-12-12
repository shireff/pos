/**
 * Turns a use case's refusal into the API envelope the rest of the backend uses.
 *
 * The use cases raise `ZatcaError` with a stable code and a status; the envelope
 * is `{ success: false, error: { code, message, requestId } }`, the same shape the
 * licensing routes return, so the master panel lane has one error contract.
 */
import { DomainError } from './errors';

export function toApiError(error: unknown): unknown {
  if (error && typeof error === 'object' && 'code' in error && 'status' in error) {
    const candidate = error as { code: string; message: string; status: number; name?: string };
    if (candidate.name === 'ZatcaError') {
      return new DomainError(candidate.code, candidate.message, candidate.status);
    }
  }
  return error;
}
