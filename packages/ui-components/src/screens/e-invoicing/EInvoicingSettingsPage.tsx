import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  zatcaApi,
  type BranchZatcaSettings,
  type ComplianceCheckResult,
  type InvoiceView,
  type NationalAddress,
  type SendUnsentResult,
  type SubmissionState,
} from './api';

import { readStoredBranchId, storeBranchId } from './branch';
import {
  describeInvoice,
  enableState,
  nextOnboardingAction,
  onboardingSteps,
  sendUnsentMessage,
  unsentCount,
} from './view';

/**
 * The shop's own e-invoicing screen, in company settings.
 *
 * Three things it deliberately does not offer: a switch to turn the integration
 * on (the platform sells it), a way to paste a certificate or a private key (they
 * never leave the server), and any claim that an invoice has reached ZATCA when
 * nothing has. The chain's real state is printed at the top, including the case
 * where it is switched on and configured but has never spoken to Fatoora.
 */
export interface EInvoicingSettingsPageProps {
  /**
   * The branch this install belongs to. Omitted, the screen asks for it once and
   * remembers it on the device: the integration is configured per branch, and
   * there is no branch list in the tenant API to pick from.
   */
  branchId?: string;
}

const EMPTY_ADDRESS: NationalAddress = {
  buildingNumber: '',
  streetName: '',
  district: '',
  city: '',
  postalCode: '',
  additionalNumber: '',
  countryCode: 'SA',
};

export function EInvoicingSettingsPage({ branchId: givenBranchId }: EInvoicingSettingsPageProps): React.ReactElement {
  const [branchId, setBranchId] = useState(givenBranchId ?? readStoredBranchId());
  const [settings, setSettings] = useState<BranchZatcaSettings | null>(null);
  const [invoices, setInvoices] = useState<InvoiceView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [csr, setCsr] = useState<string | null>(null);
  const [check, setCheck] = useState<ComplianceCheckResult | null>(null);
  const [form, setForm] = useState({
    vatNumber: '',
    companyName: '',
    branchName: '',
    nationalAddress: EMPTY_ADDRESS,
  });

  const load = useCallback(async () => {
    if (branchId === '') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [nextSettings, nextInvoices] = await Promise.all([
        zatcaApi.settings(branchId),
        zatcaApi.invoices(branchId).catch(() => [] as InvoiceView[]),
      ]);
      setSettings(nextSettings);
      setInvoices(nextInvoices);
      if (nextSettings) {
        setForm({
          vatNumber: nextSettings.seller.vatNumber ?? '',
          companyName: nextSettings.seller.name ?? '',
          branchName: nextSettings.branchName ?? '',
          nationalAddress: nextSettings.seller.nationalAddress ?? EMPTY_ADDRESS,
        });
      }
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setLoading(false);
    }
  }, [branchId]);

  useEffect(() => {
    void load();
  }, [load]);

  const state = useMemo(() => enableState(settings), [settings]);
  const steps = useMemo(() => onboardingSteps(settings?.onboarding ?? 'not-started'), [settings]);
  const next = useMemo(() => nextOnboardingAction(settings?.onboarding ?? 'not-started'), [settings]);
  const owed = useMemo(() => unsentCount(invoices), [invoices]);

  const run = async (key: string, work: () => Promise<string | null>): Promise<void> => {
    setBusy(key);
    setError(null);
    setNotice(null);
    try {
      const said = await work();
      if (said) setNotice(said);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  };

  const saveCompanyData = () =>
    run('save', async () => {
      const saved = await zatcaApi.updateSettings({ branchId, ...form });
      setSettings(saved);
      return 'Company data saved.';
    });

  const generateCsr = () =>
    run('csr', async () => {
      const result = await zatcaApi.generateCsr(branchId);
      setCsr(result.csrBase64);
      await load();
      return 'Certificate request generated. Copy it into Fatoora with the OTP below.';
    });

  const requestCompliance = () =>
    run('compliance-csid', async () => {
      await zatcaApi.requestComplianceCsid(branchId, otp.trim());
      setOtp('');
      await load();
      return 'Compliance certificate issued for this branch.';
    });

  const runComplianceCheck = () =>
    run('compliance-check', async () => {
      const result = await zatcaApi.runComplianceCheck(branchId);
      setCheck(result);
      await load();
      return result.passed
        ? 'The compliance check passed.'
        : 'The compliance check reported errors. ZATCA lists them below.';
    });

  const requestProduction = () =>
    run('production-csid', async () => {
      await zatcaApi.requestProductionCsid(branchId);
      await load();
      return 'Production certificate issued. This branch can now submit invoices.';
    });

  const sendUnsent = () =>
    run('send-unsent', async () => {
      const result: SendUnsentResult = await zatcaApi.sendUnsent(branchId);
      await load();
      return sendUnsentMessage(result);
    });

  const submitOne = (invoiceId: string) =>
    run(`submit:${invoiceId}`, async () => {
      const result = await zatcaApi.submitInvoice(invoiceId);
      await load();
      return result.state === 'sent' ? 'Invoice sent.' : `Invoice is ${result.state}.`;
    });

  // Without a branch there is nothing to load, so asking which branch it is must
  // not sit behind a spinner that would never resolve.
  if (branchId !== '' && loading) {
    return (
      <div className="page">
        <div className="page-header">
          <h1 className="page-title">E-invoicing (ZATCA)</h1>
        </div>
        <p>Loading…</p>
      </div>
    );
  }

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">E-invoicing (ZATCA)</h1>
          <p className="page-subtitle">
            Branch {branchId}. The invoice counter and the certificate belong to this branch, not to the
            company.
          </p>
        </div>
      </div>

      {error ? <div className="alert alert-error">{error}</div> : null}
      {notice ? <div className="alert alert-info">{notice}</div> : null}

      {branchId === '' ? (
        <section className="card">
        <div className="card-body">
          <h2 className="card-title">Which branch is this?</h2>
          <p className="form-hint">
            E-invoicing is configured per branch, because each branch has its own invoice counter and its own
            certificate. This is asked once per install.
          </p>
          <form
            className="form-row"
            onSubmit={(event) => {
              event.preventDefault();
              const typed = String(new FormData(event.currentTarget).get('branchId') ?? '').trim();
              if (typed === '') return;
              storeBranchId(typed);
              setBranchId(typed);
            }}
          >
            <label>
              Branch id
              <input name="branchId" autoFocus />
            </label>
            <button type="submit" className="btn btn-primary">
              Use this branch
            </button>
          </form>
        
        </div>
      </section>
      ) : null}

      <section className="card">
        <div className="card-body">
        <h2 className="card-title">{state.headline}</h2>
        <p>{state.detail}</p>
        <p className="form-hint">
          {settings && settings.enabled
            ? `Invoice counter is at ${settings.lastInvoiceCounter}.`
            : 'Nothing on this screen turns the integration on, and no certificate or key is ever entered here.'}
        </p>
      
        </div>
      </section>

      {!state.enabled ? null : (
        <>
          <section className="card">
        <div className="card-body">
            <h2 className="card-title">Company data</h2>
            <p className="form-hint">
              Printed on every invoice and carried in the certificate. Changing the VAT number invalidates the
              certificate issued against the old one, so onboard again after an edit.
            </p>
            <div className="form-grid">
              <label>
                VAT number
                <input
                  value={form.vatNumber}
                  inputMode="numeric"
                  maxLength={15}
                  onChange={(event) => setForm({ ...form, vatNumber: event.target.value.trim() })}
                />
              </label>
              <label>
                Company name
                <input
                  value={form.companyName}
                  onChange={(event) => setForm({ ...form, companyName: event.target.value })}
                />
              </label>
              <label>
                Branch name
                <input
                  value={form.branchName}
                  onChange={(event) => setForm({ ...form, branchName: event.target.value })}
                />
              </label>
              <label>
                Building number
                <input
                  value={form.nationalAddress.buildingNumber}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      nationalAddress: { ...form.nationalAddress, buildingNumber: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                Street
                <input
                  value={form.nationalAddress.streetName}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      nationalAddress: { ...form.nationalAddress, streetName: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                District
                <input
                  value={form.nationalAddress.district}
                  onChange={(event) =>
                    setForm({ ...form, nationalAddress: { ...form.nationalAddress, district: event.target.value } })
                  }
                />
              </label>
              <label>
                City
                <input
                  value={form.nationalAddress.city}
                  onChange={(event) =>
                    setForm({ ...form, nationalAddress: { ...form.nationalAddress, city: event.target.value } })
                  }
                />
              </label>
              <label>
                Postal code
                <input
                  value={form.nationalAddress.postalCode}
                  inputMode="numeric"
                  onChange={(event) =>
                    setForm({
                      ...form,
                      nationalAddress: { ...form.nationalAddress, postalCode: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                Additional number
                <input
                  value={form.nationalAddress.additionalNumber ?? ''}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      nationalAddress: { ...form.nationalAddress, additionalNumber: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                Country code
                <input
                  value={form.nationalAddress.countryCode}
                  onChange={(event) =>
                    setForm({
                      ...form,
                      nationalAddress: { ...form.nationalAddress, countryCode: event.target.value.toUpperCase() },
                    })
                  }
                />
              </label>
            </div>
            <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void saveCompanyData()}>
              {busy === 'save' ? 'Saving…' : 'Save company data'}
            </button>
          
        </div>
      </section>

          <section className="card">
        <div className="card-body">
            <h2 className="card-title">Onboarding</h2>
            <ol className="stepper">
              {steps.map((step: ReturnType<typeof onboardingSteps>[number]) => (
                <li key={step.step} className={`stepper__item stepper__item--${step.status}`}>
                  {step.label}
                </li>
              ))}
            </ol>
            <p className="form-hint">
              The OTP comes from the Fatoora portal, which the owner logs into. It expires within an hour, so
              the branch stops here and continues when the code arrives; nothing already done is repeated.
            </p>

            {next?.action === 'csr' ? (
              <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void generateCsr()}>
                {busy === 'csr' ? 'Generating…' : next.label}
              </button>
            ) : null}

            {next?.action === 'compliance-csid' ? (
              <div className="form-row">
                <label>
                  OTP from Fatoora
                  <input value={otp} onChange={(event) => setOtp(event.target.value.trim())} inputMode="numeric" />
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy !== null || otp.trim() === ''}
                  onClick={() => void requestCompliance()}
                >
                  {busy === 'compliance-csid' ? 'Requesting…' : next.label}
                </button>
              </div>
            ) : null}

            {next?.action === 'compliance-check' ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => void runComplianceCheck()}
              >
                {busy === 'compliance-check' ? 'Checking…' : next.label}
              </button>
            ) : null}

            {next?.action === 'production-csid' ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy !== null}
                onClick={() => void requestProduction()}
              >
                {busy === 'production-csid' ? 'Requesting…' : next.label}
              </button>
            ) : null}

            {csr ? (
              <div>
                <p className="form-hint">
                  The certificate request for this branch. Paste it into Fatoora with the OTP to receive the
                  compliance certificate.
                </p>
                <textarea readOnly value={csr} rows={6} onFocus={(event) => event.currentTarget.select()} />
              </div>
            ) : null}

            {check ? (
              <div>
                {check.errors.length === 0 ? <p>The compliance check passed with no errors.</p> : null}
                {check.errors.length > 0 ? (
                  <ul className="alert-list alert-list-error">
                    {check.errors.map((item) => (
                      <li key={`${item.code}:${item.message}`}>
                        {item.code}: {item.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {check.warnings.length > 0 ? (
                  <ul className="alert-list alert-list-warning">
                    {check.warnings.map((item) => (
                      <li key={`${item.code}:${item.message}`}>
                        {item.code}: {item.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}
          
        </div>
      </section>

          <section className="card">
        <div className="card-body">
            <h2 className="card-title">Invoices</h2>
            <div className="page-actions">
              <button type="button" className="btn btn-primary" disabled={busy !== null} onClick={() => void sendUnsent()}>
                {busy === 'send-unsent' ? 'Sending…' : `Send unsent invoices (${owed})`}
              </button>
              <button type="button" className="btn btn-secondary" disabled={busy !== null} onClick={() => void load()}>
                Refresh
              </button>
            </div>
            <p className="form-hint">
              {invoices.length === 0
                ? 'No invoices yet. A sale records one as soon as it completes, whether or not the network is up.'
                : 'Every invoice keeps its own state here. Nothing is deleted when ZATCA refuses it; the reason stays on the line.'}
            </p>
            {invoices.length > 0 ? (
              <table className="table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Issued</th>
                    <th>Kind</th>
                    <th>State</th>
                    <th>Why</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => {
                    const described = describeInvoice(invoice);
                    return (
                      <tr key={invoice.id}>
                        <td>{invoice.invoiceNumber}</td>
                        <td>{new Date(invoice.issuedAt).toLocaleString()}</td>
                        <td>{invoice.kind === 'standard' ? 'Standard' : 'Simplified'}</td>
                        <td>
                          <span className={`badge badge-${badgeTone(invoice.state)}`}>{described.label}</span>
                        </td>
                        <td>{described.reason ?? ''}</td>
                        <td>
                          {invoice.state === 'sent' ? null : (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              disabled={busy !== null}
                              onClick={() => void submitOne(invoice.id)}
                            >
                              {busy === `submit:${invoice.id}` ? 'Sending…' : 'Send now'}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
          
        </div>
      </section>

        </>
      )}
          <section className="card">
        <div className="card-body">
            <h2 className="card-title">Where this integration stands</h2>
            <p>
              Invoices are signed on this device and queued for ZATCA. Nothing on this branch has been sent to
              Fatoora&apos;s simulation environment yet: there are no sandbox credentials for it, so the
              integration has been tested against ZATCA&apos;s published specification and its own sample
              documents, not against the live service.
            </p>
          
        </div>
      </section>
    </div>
  );
}

/** The design system's badge variants, rather than a second set of names. */
function badgeTone(state: SubmissionState): 'success' | 'warning' | 'danger' | 'draft' {
  switch (state) {
    case 'sent':
      return 'success';
    case 'rejected':
      return 'danger';
    case 'queued':
      return 'warning';
    default:
      return 'draft';
  }
}

function messageOf(caught: unknown): string {
  if (caught instanceof Error) return caught.message;
  return 'Something went wrong.';
}
