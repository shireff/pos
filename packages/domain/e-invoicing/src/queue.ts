/**
 * The submission queue (docs/Zatca.md §6).
 *
 * A sale must complete and print with no network, so submission is never in the
 * path of the sale. Every invoice is written locally as `queued` and drained
 * later; a shop that loses its link for a day keeps every invoice and sends them
 * when the link returns.
 *
 * Two rules make the queue trustworthy:
 *
 *   - Backoff is bounded and monotonic, so a Fatoora outage does not turn into a
 *     request storm that gets the shop throttled.
 *   - A rejection is terminal. An invoice ZATCA refused with a business-rule
 *     error is not retried forever: it stays visible as `rejected` with the
 *     reason, and a human decides what to do.
 */
import type { SubmissionState } from './types';

/** How long to wait before attempt `attempts + 1`, in milliseconds. */
export function backoffMs(attempts: number): number {
  const schedule = [
    60_000, // 1 minute
    120_000,
    240_000,
    480_000,
    900_000,
    1_800_000,
    3_600_000, // then hourly
  ];
  const index = Math.min(Math.max(attempts, 0), schedule.length - 1);
  return schedule[index];
}

/** What one invoice knows about its own submission. */
export interface SubmissionRecord {
  readonly state: SubmissionState;
  readonly attempts: number;
  readonly lastAttemptAt?: string;
  readonly nextAttemptAt?: string;
  readonly lastError?: string;
  /** ZATCA's own validation messages, when it refused the document. */
  readonly rejection?: readonly { readonly code: string; readonly message: string }[];
}

/** When the next attempt is due, or null when nothing more will be tried. */
export function nextAttemptAt(record: SubmissionRecord, now: Date): Date | null {
  if (record.state === 'sent' || record.state === 'rejected') return null;
  return new Date(now.getTime() + backoffMs(record.attempts));
}

/** True when this invoice should be attempted now. */
export function isDue(record: SubmissionRecord, now: Date): boolean {
  if (record.state === 'sent' || record.state === 'rejected' || record.state === 'submitting') return false;
  if (!record.nextAttemptAt) return true;
  return new Date(record.nextAttemptAt).getTime() <= now.getTime();
}

/**
 * Classifies a Fatoora response.
 *
 * A response with no fatal validation error is a success even when it carries
 * warnings: ZATCA accepts a document with warnings, and treating that as a
 * failure would have the shop resubmit a document ZATCA already holds.
 */
export function classifyResponse(response: {
  readonly status: number;
  readonly cleared?: boolean;
  readonly reported?: boolean;
  readonly validationResults?: {
    readonly status?: string;
    readonly errorMessages?: readonly { readonly code: string; readonly message: string }[];
    readonly warningMessages?: readonly { readonly code: string; readonly message: string }[];
  };
}): { state: SubmissionState; rejection?: readonly { code: string; message: string }[]; error?: string } {
  const errors = response.validationResults?.errorMessages ?? [];
  if (errors.length > 0) return { state: 'rejected', rejection: errors };
  if (response.status >= 200 && response.status < 300 && (response.cleared || response.reported)) {
    return { state: 'sent' };
  }
  if (response.status === 401 || response.status === 403) {
    return { state: 'queued', error: `ZATCA refused the credentials (HTTP ${response.status}).` };
  }
  if (response.status === 429) return { state: 'queued', error: 'ZATCA is throttling requests (HTTP 429).' };
  if (response.status >= 500) return { state: 'queued', error: `ZATCA is unavailable (HTTP ${response.status}).` };
  return { state: 'queued', error: `Unexpected response from ZATCA (HTTP ${response.status}).` };
}

/** What a "send what is still unsent" press did. */
export interface SendUnsentResult {
  readonly attempted: number;
  readonly sent: number;
  readonly rejected: number;
  readonly stillQueued: number;
  /** True when there was nothing to send, so the caller can say exactly that. */
  readonly alreadySent: boolean;
}

/** Summarises a drain, including the "everything is already sent" case. */
export function summariseSendUnsent(results: readonly { readonly state: SubmissionState }[]): SendUnsentResult {
  const sent = results.filter((result) => result.state === 'sent').length;
  const rejected = results.filter((result) => result.state === 'rejected').length;
  const stillQueued = results.filter((result) => result.state === 'queued').length;
  return {
    attempted: results.length,
    sent,
    rejected,
    stillQueued,
    alreadySent: results.length === 0,
  };
}
