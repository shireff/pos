import { describe, expect, it } from 'vitest';
import type { BranchZatcaSettings, InvoiceView, SendUnsentResult } from '../../lib/api/einvoicing';
import {
  describeInvoice,
  enableState,
  nextOnboardingAction,
  onboardingSteps,
  sendUnsentMessage,
  unsentCount,
} from './zatca-view';

function settings(overrides: Partial<BranchZatcaSettings> = {}): BranchZatcaSettings {
  return {
    companyId: 'c1',
    branchId: 'b1',
    enabled: true,
    environment: 'simulation',
    invoiceKind: 'simplified',
    invoiceTypeFlags: '1100',
    egsSerial: '1-Smart|2-Retail|3-0001',
    seller: { name: 'Shop', vatNumber: '311111111111113' },
    branchName: 'Main',
    solutionName: 'Smart Retail',
    modelVersion: '1.0',
    onboarding: 'not-started',
    lastInvoiceCounter: 0,
    ...overrides,
  };
}

function invoice(overrides: Partial<InvoiceView> = {}): InvoiceView {
  return {
    id: 'i1',
    branchId: 'b1',
    orderId: 'o1',
    invoiceNumber: 'INV-1',
    uuid: 'u1',
    kind: 'simplified',
    invoiceCounterValue: 1,
    issuedAt: '2026-12-12T10:00:00.000Z',
    state: 'queued',
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    rejection: null,
    qr: 'AQpTaG9w',
    ...overrides,
  };
}

describe('enableState', () => {
  it('says the platform enables it when the branch has no settings at all', () => {
    const state = enableState(null);
    expect(state.enabled).toBe(false);
    expect(state.headline).toContain('not enabled');
    expect(state.detail).toContain('platform');
  });

  it('says the platform enables it when the branch exists but is switched off', () => {
    expect(enableState(settings({ enabled: false })).enabled).toBe(false);
  });

  it('names the environment once it is on', () => {
    const state = enableState(settings({ environment: 'production' }));
    expect(state.enabled).toBe(true);
    expect(state.detail).toContain('production');
  });
});

describe('onboardingSteps', () => {
  it('marks everything before the current step done and everything after as todo', () => {
    const steps = onboardingSteps('compliance-issued');
    expect(steps.map((step) => step.status)).toEqual(['done', 'current', 'todo', 'todo']);
  });

  it('treats "not started" as being on the first step, not as a step of its own', () => {
    const steps = onboardingSteps('not-started');
    expect(steps).toHaveLength(4);
    expect(steps.map((step) => step.status)).toEqual(['current', 'todo', 'todo', 'todo']);
  });

  it('has one current step at the start and none once production is issued', () => {
    expect(onboardingSteps('not-started').filter((step) => step.status === 'current')).toHaveLength(1);
    expect(onboardingSteps('production-issued').filter((step) => step.status === 'current')).toHaveLength(0);
    expect(onboardingSteps('production-issued').every((step) => step.status === 'done')).toBe(true);
  });
});

describe('nextOnboardingAction', () => {
  it('asks for the OTP after the request is generated, because the portal issues it', () => {
    expect(nextOnboardingAction('csr-generated')).toEqual({
      action: 'compliance-csid',
      label: 'Enter the OTP from Fatoora',
    });
  });

  it('has nothing left to do once the production certificate is issued', () => {
    expect(nextOnboardingAction('production-issued')).toBeNull();
  });
});

describe('describeInvoice', () => {
  it('carries ZATCA’s reason on a rejection rather than only the state', () => {
    const described = describeInvoice(
      invoice({ state: 'rejected', rejection: { code: 'BR-KSA-10', message: 'VAT number is invalid.' } }),
    );
    expect(described.label).toBe('Rejected by ZATCA');
    expect(described.reason).toBe('VAT number is invalid.');
  });

  it('falls back to the last transport error when there is no rejection', () => {
    expect(describeInvoice(invoice({ lastError: 'connect ECONNREFUSED' })).reason).toBe('connect ECONNREFUSED');
  });
});

describe('unsentCount', () => {
  it('counts what is still owed to ZATCA and not what has been sent or refused', () => {
    const list = [
      invoice({ id: 'a', state: 'queued' }),
      invoice({ id: 'b', state: 'pending' }),
      invoice({ id: 'c', state: 'sent' }),
      invoice({ id: 'd', state: 'rejected' }),
    ];
    expect(unsentCount(list)).toBe(2);
  });
});

describe('sendUnsentMessage', () => {
  it('does not report an empty drain as a failure', () => {
    const result: SendUnsentResult = { attempted: 0, sent: 0, rejected: 0, stillQueued: 0, alreadySent: true };
    expect(sendUnsentMessage(result)).toBe('Everything is already sent. There was nothing to send.');
  });

  it('names the rejected and the still-waiting counts when there were any', () => {
    const result: SendUnsentResult = { attempted: 4, sent: 1, rejected: 1, stillQueued: 2, alreadySent: false };
    expect(sendUnsentMessage(result)).toBe('1 sent, 1 rejected, 2 still waiting to go.');
  });

  it('does not mention zeroes it has nothing to say about', () => {
    const result: SendUnsentResult = { attempted: 3, sent: 3, rejected: 0, stillQueued: 0, alreadySent: false };
    expect(sendUnsentMessage(result)).toBe('3 sent.');
  });
});
