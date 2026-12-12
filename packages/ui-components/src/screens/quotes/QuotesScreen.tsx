import { useCallback, useEffect, useState } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import {
  convertQuote,
  createQuote,
  fetchQuotes,
  quoteCanBeConverted,
  type Quote,
  type TenderType,
} from '../../store/salesSlice';
import { client } from '../../platform/api-client';
import { ApiEndpoints } from '../../platform/endpoints';
import { canPrint, useSessionPermissions } from '../../permissions/session-permissions';
import { usePlatform } from '../../platform';
import { useMoney } from '../../money';
import { useLocale, useT } from '../../i18n';
import { useTenantDisplayName } from '../../tenant/TenantBrandProvider';
import {
  buildQuotationDocument,
  resolvePrintSettings,
  tryBuildQuotationDocument,
  type PrintLocale,
} from '@packages/domain-printing';

/**
 * Quotations, in the one place both shells render.
 *
 * A quote is a price offered; a sale is money taken. The screen keeps that line
 * visible: a quote is created and listed without touching stock or money, and the
 * only action that takes payment is the conversion, which goes through the same
 * command as a counter sale so tax, stock and credit rules are identical to the
 * register's.
 *
 * Both rights come from the same list the API enforces: sales.view to see the
 * quotes, sales.create to write one or turn one into a sale.
 */

interface DraftLine {
  key: string;
  productVariantId: string;
  productId: string;
  description: string;
  quantity: number;
  unitPricePiasters: number;
}

const TENDER_TYPES: TenderType[] = ['cash', 'card', 'instapay', 'bank_transfer'];

/** The quote's own total, computed from its lines, so the screen never guesses. */
export function draftTotalPiasters(lines: readonly DraftLine[]): number {
  return lines.reduce((total, line) => total + line.quantity * line.unitPricePiasters, 0);
}

export function QuotesScreen(): React.ReactElement {
  const t = useT();
  const { locale } = useLocale();
  const tenantDisplayName = useTenantDisplayName();
  const dispatch = useSharedDispatch();
  const permissions = useSessionPermissions();
  const platform = usePlatform();
  const { company } = platform;
  const money = useMoney(company?.currencyCode ?? null);

  const quotes = useSharedSelector((state) => state.sales.quotes);
  const status = useSharedSelector((state) => state.sales.quotesStatus);
  const error = useSharedSelector((state) => state.sales.quotesError);
  const branchId = useSharedSelector((state) => state.auth?.user?.companyId ?? null);

  const mayView = permissions.can('sales.view');
  const mayWrite = permissions.can('sales.create');
  // Issuing the paper is its own authority, and the gate the platform grants sits
  // above it: a shop that has not been given printing prints nothing at all.
  const mayPrint = canPrint(permissions, 'quotation', company?.printingEnabled);
  const [printProblem, setPrintProblem] = useState<string | null>(null);

  /**
   * The customer's copy of a quote: the same document the print lane builds, so
   * what a customer is handed and what the shop keeps cannot disagree. A quote
   * that may not be issued (cancelled) comes back as a sentence, not a paper.
   */
  const printQuote = useCallback(
    async (quote: Quote) => {
      setPrintProblem(null);
      if (!mayPrint) return;
      const built = tryBuildQuotationDocument(
        {
          quoteId: quote.id,
          quoteNumber: quote.quoteNumber,
          status: quote.status,
          customerName: quote.customerName,
          lines: quote.lines.map((line) => ({
            name: line.description,
            qty: line.quantity,
            unitPricePiasters: line.unitPricePiasters,
            lineTotalPiasters: line.unitPricePiasters * line.quantity - line.discountAmountPiasters,
          })),
          subtotalPiasters: quote.subtotalPiasters,
          discountPiasters: quote.discountTotalPiasters,
          totalPiasters: quote.totalPiasters,
          validUntil: quote.validUntil,
          notes: quote.notes,
          createdAt: quote.createdAt,
        },
        {
          company: { companyName: tenantDisplayName, branchName: quote.branchId },
          locale: locale as PrintLocale,
          numerals: locale === 'ar' ? 'arabic-indic' : 'latin',
          currencyCode: company?.currencyCode ?? '',
          timeZone: company?.timezone ?? 'Africa/Cairo',
        },
        'A4',
      );
      if (!built.ok) {
        setPrintProblem(built.problem.message[locale as PrintLocale]);
        return;
      }
      try {
        await platform.print.print(built.document, resolvePrintSettings('invoice-a4'), { preference: 'pdf' });
      } catch {
        setPrintProblem(t('quotes.printFailed'));
      }
    },
    [company?.currencyCode, company?.timezone, locale, mayPrint, platform, t, tenantDisplayName],
  );

  const [writing, setWriting] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [validUntil, setValidUntil] = useState('');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Array<Record<string, unknown>>>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [converting, setConverting] = useState<Quote | null>(null);
  const [tender, setTender] = useState<TenderType>('cash');

  useEffect(() => {
    if (mayView) void dispatch(fetchQuotes());
  }, [dispatch, mayView]);

  const runSearch = useCallback(async (query: string) => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    try {
      const response = await client.get(ApiEndpoints.Products, { params: { search: query, limit: 10 } });
      setResults((response.data?.data ?? []) as Array<Record<string, unknown>>);
    } catch {
      setResults([]);
    }
  }, []);

  const addLine = (product: Record<string, unknown>) => {
    const id = String(product.variantId ?? product.id ?? '');
    if (!id) return;
    setLines((current) => [
      ...current,
      {
        key: `${id}-${current.length}`,
        productVariantId: id,
        productId: String(product.id ?? ''),
        description: String(product.name ?? ''),
        quantity: 1,
        unitPricePiasters: Number(product.pricePiasters ?? 0),
      },
    ]);
    setSearch('');
    setResults([]);
  };

  const submit = async () => {
    if (!mayWrite || lines.length === 0) return;
    setNotice(null);
    const result = await dispatch(
      createQuote({
        branchId: branchId ?? '',
        customerName: customerName.trim() || null,
        // A quote with no end date is a price with no limit; the API wants an
        // instant, so the screen asks for one rather than inventing a window.
        validUntil: validUntil ? new Date(validUntil).toISOString() : new Date().toISOString(),
        notes: notes.trim() || null,
        lines: lines.map((line) => ({
          productVariantId: line.productVariantId,
          productId: line.productId,
          description: line.description,
          quantity: line.quantity,
          unitPricePiasters: line.unitPricePiasters,
        })),
      }),
    );
    if (createQuote.fulfilled.match(result)) {
      setLines([]);
      setCustomerName('');
      setNotes('');
      setValidUntil('');
      setWriting(false);
      setNotice(t('quotes.created'));
    }
  };

  const confirmConvert = async () => {
    if (!converting) return;
    setNotice(null);
    const result = await dispatch(
      convertQuote({
        quoteId: converting.id,
        payments: [{ tenderType: tender, amountPiasters: converting.totalPiasters }],
      }),
    );
    if (convertQuote.fulfilled.match(result)) {
      setConverting(null);
      setNotice(t('quotes.converted'));
    }
  };

  const draftTotal = draftTotalPiasters(lines);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1 className="page-title">{t('quotes.title')}</h1>
          <p className="page-subtitle">{t('quotes.subtitle')}</p>
        </div>
        {mayWrite && (
          <button type="button" className="btn btn-primary" onClick={() => setWriting((value) => !value)}>
            {writing ? t('common.cancel') : t('quotes.new')}
          </button>
        )}
      </div>

      {!mayView && <div className="error-banner">{t('quotes.noPermission')}</div>}
      {notice && <div className="info-banner">{notice}</div>}
      {error && <div className="error-banner">{error}</div>}

      {writing && mayWrite && (
        <div className="card" style={{ marginBlockEnd: 'var(--space-4)' }}>
          <div className="card-body">
            <div className="row" style={{ gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <input
                className="form-input"
                placeholder={t('quotes.customer')}
                value={customerName}
                onChange={(event) => setCustomerName(event.target.value)}
              />
              <input
                className="form-input"
                type="date"
                value={validUntil}
                onChange={(event) => setValidUntil(event.target.value)}
                aria-label={t('quotes.validUntil')}
              />
            </div>

            <div className="row" style={{ gap: 'var(--space-2)', marginBlockStart: 'var(--space-3)' }}>
              <input
                className="form-input"
                placeholder={t('quotes.searchProduct')}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  void runSearch(event.target.value);
                }}
              />
            </div>
            {results.length > 0 && (
              <ul className="list">
                {results.map((product) => (
                  <li key={String(product.id)} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>
                      {String(product.name ?? '')} — {money(Number(product.pricePiasters ?? 0))}
                    </span>
                    <button type="button" className="btn btn-sm" onClick={() => addLine(product)}>
                      {t('quotes.addLine')}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {lines.map((line) => (
              <div key={line.key} className="row" style={{ gap: 'var(--space-2)', marginBlock: 'var(--space-2)' }}>
                <span style={{ flex: 1 }}>{line.description}</span>
                <input
                  className="form-input num"
                  style={{ width: 70 }}
                  inputMode="numeric"
                  value={line.quantity}
                  onChange={(event) => {
                    const quantity = Math.max(1, Number(event.target.value) || 1);
                    setLines((current) => current.map((l) => (l.key === line.key ? { ...l, quantity } : l)));
                  }}
                />
                <span className="num">{money(line.quantity * line.unitPricePiasters)}</span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))}
                >
                  ✕
                </button>
              </div>
            ))}

            <input
              className="form-input"
              placeholder={t('quotes.notes')}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              style={{ marginBlockStart: 'var(--space-2)' }}
            />

            <div className="row" style={{ justifyContent: 'space-between', marginBlockStart: 'var(--space-3)' }}>
              <strong>{money(draftTotal)}</strong>
              <button
                type="button"
                className="btn btn-primary"
                disabled={lines.length === 0 || status === 'loading'}
                onClick={() => void submit()}
              >
                {t('quotes.create')}
              </button>
            </div>
          </div>
        </div>
      )}

      {printProblem && (
        <div className="notice notice-warning" role="status">
          {printProblem}
        </div>
      )}

      {quotes.length === 0 && status !== 'loading' && mayView && (
        <div className="empty-state">
          <p className="empty-state-title">{t('quotes.empty')}</p>
        </div>
      )}

      {quotes.map((quote) => (
        <div className="card" key={quote.id} style={{ marginBlockEnd: 'var(--space-3)' }}>
          <div className="card-body">
            <div className="row" style={{ justifyContent: 'space-between', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
              <div>
                <strong>{quote.quoteNumber}</strong>
                <p className="page-subtitle" style={{ marginBlockStart: 'var(--space-1)' }}>
                  {quote.customerName ?? t('quotes.noCustomer')} · {t('quotes.validUntil')}:{' '}
                  {new Date(quote.validUntil).toLocaleDateString()}
                </p>
                <p className="section-label">{t(`quotes.status.${quote.status}`)}</p>
              </div>
              <div className="row" style={{ gap: 'var(--space-2)', alignItems: 'center' }}>
                <span className="num">{money(quote.totalPiasters)}</span>
                {mayPrint && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => void printQuote(quote)}>
                    {t('quotes.print')}
                  </button>
                )}
                {mayWrite && quoteCanBeConverted(quote) && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => setConverting(quote)}>
                    {t('quotes.convert')}
                  </button>
                )}
              </div>
            </div>

            {converting?.id === quote.id && (
              <div className="row" style={{ gap: 'var(--space-2)', marginBlockStart: 'var(--space-3)', flexWrap: 'wrap' }}>
                <select
                  className="form-select"
                  value={tender}
                  onChange={(event) => setTender(event.target.value as TenderType)}
                >
                  {TENDER_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {t(`pos.${type}`)}
                    </option>
                  ))}
                </select>
                <span className="num">{money(quote.totalPiasters)}</span>
                <button type="button" className="btn btn-primary" onClick={() => void confirmConvert()}>
                  {t('quotes.confirmConvert')}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setConverting(null)}>
                  {t('common.cancel')}
                </button>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
