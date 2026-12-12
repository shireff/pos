/**
 * What the e-invoicing screen says.
 *
 * Kept out of the component so the wording can be tested without rendering: most
 * of what this screen has to get right is telling a shopkeeper the truth about
 * where their invoices stand, and that is a decision, not markup.
 */
import type {
  BranchZatcaSettings,
  InvoiceView,
  OnboardingStep,
  SendUnsentResult,
  SubmissionState,
} from '../../lib/api/einvoicing';

export interface StepView {
  step: OnboardingStep;
  label: string;
  status: 'done' | 'current' | 'todo';
}

const STEP_ORDER: readonly Exclude<OnboardingStep, 'not-started'>[] = [
  'csr-generated',
  'compliance-issued',
  'compliance-checked',
  'production-issued',
];

const STEP_LABELS: Record<Exclude<OnboardingStep, 'not-started'>, string> = {
  'csr-generated': 'Certificate request generated',
  'compliance-issued': 'Compliance certificate issued',
  'compliance-checked': 'Compliance check passed',
  'production-issued': 'Production certificate issued',
};

/**
 * The four onboarding steps, with the one the branch is on marked.
 *
 * "Not started" is a state, not a step, so it puts the branch on the first step
 * rather than appearing as a fifth line nobody can act on. A branch that has its
 * production certificate shows every step done and nothing current: onboarding
 * that has finished must not look like it is still waiting for something.
 */
export function onboardingSteps(step: OnboardingStep): StepView[] {
  const complete = step === 'production-issued';
  const reached = step === 'not-started' ? 0 : STEP_ORDER.indexOf(step);
  return STEP_ORDER.map((candidate, index) => ({
    step: candidate,
    label: STEP_LABELS[candidate],
    status: complete ? 'done' : index < reached ? 'done' : index === reached ? 'current' : 'todo',
  }));
}

/**
 * The next thing the owner has to do, in their words.
 *
 * Null means onboarding is finished. The OTP step is separate because the code
 * comes from a portal the owner has to open themselves, and the screen cannot
 * fetch it for them.
 */
export function nextOnboardingAction(step: OnboardingStep): { action: string; label: string } | null {
  switch (step) {
    case 'not-started':
      return { action: 'csr', label: 'Generate the certificate request' };
    case 'csr-generated':
      return { action: 'compliance-csid', label: 'Enter the OTP from Fatoora' };
    case 'compliance-issued':
      return { action: 'compliance-check', label: 'Run the compliance check' };
    case 'compliance-checked':
      return { action: 'production-csid', label: 'Request the production certificate' };
    default:
      return null;
  }
}

/**
 * Whether the platform has enabled this branch.
 *
 * The tenant cannot change this, and the screen says so rather than showing a
 * switch that would refuse the click: a disabled control with no explanation is
 * the thing that generates support calls.
 */
export function enableState(settings: BranchZatcaSettings | null): {
  enabled: boolean;
  headline: string;
  detail: string;
} {
  if (!settings || !settings.enabled) {
    return {
      enabled: false,
      headline: 'E-invoicing is not enabled for this branch',
      detail:
        'The platform enables this integration, because it is a paid service. Once it is enabled here you can enter the company data and onboard the branch.',
    };
  }
  return {
    enabled: true,
    headline: 'E-invoicing is enabled for this branch',
    detail: `Running against ZATCA ${settings.environment}. Invoices are signed and sent automatically from this branch.`,
  };
}

const STATE_LABELS: Record<SubmissionState, string> = {
  pending: 'Waiting to be signed',
  queued: 'Not sent yet',
  sent: 'Sent to ZATCA',
  rejected: 'Rejected by ZATCA',
};

/** One invoice's state, with the reason when ZATCA refused it. */
export function describeInvoice(invoice: InvoiceView): { label: string; reason: string | null } {
  const reason = invoice.rejection?.message ?? invoice.lastError ?? null;
  return { label: STATE_LABELS[invoice.state], reason };
}

/** How many invoices are still owed to ZATCA, for the button's own label. */
export function unsentCount(invoices: readonly InvoiceView[]): number {
  return invoices.filter((invoice) => invoice.state === 'pending' || invoice.state === 'queued').length;
}

/**
 * What the send-unsent button reports afterwards.
 *
 * `alreadySent` is the case worth writing carefully: the shopkeeper pressed a
 * button expecting work, and "nothing was sent" must not read as a failure.
 */
export function sendUnsentMessage(result: SendUnsentResult): string {
  if (result.alreadySent) return 'Everything is already sent. There was nothing to send.';
  const parts = [`${result.sent} sent`];
  if (result.rejected > 0) parts.push(`${result.rejected} rejected`);
  if (result.stillQueued > 0) parts.push(`${result.stillQueued} still waiting to go`);
  return parts.join(', ') + '.';
}
