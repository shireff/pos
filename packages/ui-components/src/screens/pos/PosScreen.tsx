import { useEffect, useRef, useState, useCallback } from 'react';
import { useSharedDispatch, useSharedSelector } from '../../store/hooks';
import { client } from '../../platform/api-client';
import { ApiEndpoints } from '../../platform/endpoints';
import {
    createOrder,
    openShift,
    closeShift,
    fetchCurrentShift,
    type TenderType,
    type Order,
} from '../../store/salesSlice';
import { useLocale, useT } from '../../i18n';
import { DigitalReceiptModal } from '../../pos/DigitalReceiptModal';
import { useTenantDisplayName } from '../../tenant';
import {
    checkInvoiceTotals,
    resolvePrintSettings,
    tryBuildInvoiceDocument,
    tryBuildReceiptDocument,
    type PrintDocument,
    type PrintLocale,
    type TotalsProblem,
} from '@packages/domain-printing';
import { findEntryByCode } from '@packages/domain-tax';
import { summarize, totalsOf, type OpenInvoice } from '@packages/domain-sales';
import { piastersForQuantity } from '@packages/shared-kernel';
import { currencyLabel, numeralsForLocale, useMoney } from '../../money';
import { decimalInput, localCount } from '../../pos/format';
import { tendersForCashier } from '../../pos/enabled-tenders';
import { useHardware, usePlatform } from '../../platform';
import { canPrint, useSessionPermissions } from '../../permissions/session-permissions';
import { invoiceIssuable } from './invoice-issuable';
import { useOpenInvoices } from '../../pos/useOpenInvoices';
import { QuantityInput } from '../../pos/QuantityInput';
import { OpenInvoiceTabs, OpenInvoicesButton } from '../../pos/OpenInvoicesNav';
import { OpenInvoicesPanel } from '../../pos/OpenInvoicesPanel';
import { ShiftCloseDialog } from '../../pos/ShiftCloseDialog';

interface SplitPayment {
    tenderType: TenderType;
    amountPiasters: number;
}

/**
 * The branch this till sells for.
 *
 * The shift, the sale and the invoices the till holds all name the same branch,
 * because an invoice must be able to become a sale on the branch it was started
 * for. It is one constant rather than three literals so they cannot drift apart.
 */
const TILL_BRANCH_ID = 'branch-1';

/** The till speaks the shop's language: a tender is never shown as its enum. */
const TENDER_LABEL_KEY: Record<TenderType, string> = {
    cash: 'pos.cash',
    card: 'pos.card',
    vodafone_cash: 'pos.vodafoneCash',
    orange_cash: 'pos.orangeCash',
    etisalat_cash: 'pos.etisalatCash',
    we_pay: 'pos.wePay',
    instapay: 'pos.instapay',
    bank_transfer: 'pos.bankTransfer',
    customer_credit: 'pos.customerCredit',
    store_credit: 'pos.storeCredit',
};

function toPiasters(value: string): number {
    const n = Math.round(Number(value) * 100);
    return Number.isFinite(n) ? n : 0;
}

export function PosScreen() {
    // The receipt prints the tenant's resolved name, not a literal: once the
    // license is active that is the licensed name.
    const tenantDisplayName = useTenantDisplayName();
    const dispatch = useSharedDispatch();
    const currentShift = useSharedSelector((s) => s.sales.currentShift);
    const salesStatus = useSharedSelector((s) => s.sales.status);
    const salesError = useSharedSelector((s) => s.sales.error);
    // Who is holding the invoices, and for which shop: both are on the token the
    // API already verified, so the till never asks the person to identify
    // themselves again.
    const cashierId = useSharedSelector((s) => s.auth?.user?.id ?? '');
    const companyId = useSharedSelector((s) => s.auth?.user?.companyId ?? null);
    // The money is the company's, never the screen's: the shell loaded the
    // company profile, and one formatter turns piasters into what the shop
    // writes on paper.
    const { company } = usePlatform();
    const currencyCode = company?.currencyCode ?? null;
    const money = useMoney(currencyCode);

    // Every invoice the till has open, and the one on screen. The screen no
    // longer owns a cart of its own: a basket belongs to an invoice, an invoice
    // survives a reload, and closing one puts a fresh one in its place.
    const till = useOpenInvoices({
        branchId: TILL_BRANCH_ID,
        cashierId,
        companyId,
        shiftSessionId: currentShift?.id ?? null,
    });
    const invoice = till.current;
    const cart = invoice.lines;
    const payments = invoice.payments;
    const totals = till.totals;

    const [scanned, setScanned] = useState('');
    const [search, setSearch] = useState('');
    const [searchResults, setSearchResults] = useState<Array<Record<string, unknown>>>([]);
    const [showShiftClose, setShowShiftClose] = useState(false);
    const [closingCash, setClosingCash] = useState('');
    const [showOpenInvoices, setShowOpenInvoices] = useState(false);
    const [completingInvoiceId, setCompletingInvoiceId] = useState<string | null>(null);
    const [shiftError, setShiftError] = useState<string | null>(null);
    const [showDigitalReceipt, setShowDigitalReceipt] = useState(false);
    const [receiptDocument, setReceiptDocument] = useState<PrintDocument | null>(null);
    /** The sale the receipt on screen belongs to, and whether its A4 invoice went out. */
    const [lastSale, setLastSale] = useState<{ order: Order; invoice: OpenInvoice } | null>(null);
    const [invoiceIssued, setInvoiceIssued] = useState(false);
    const [drawerPrompt, setDrawerPrompt] = useState(false);
    // Why the sale cannot be printed, in the cashier's words (Printing.md §1.4).
    const [totalsProblem, setTotalsProblem] = useState<TotalsProblem | null>(null);
    const [customerSearch, setCustomerSearch] = useState('');
    const [customerResults, setCustomerResults] = useState<Array<{ id: string; name: string; phone: string }>>([]);

    const barcodeRef = useRef<HTMLInputElement>(null);
    const t = useT();
    const { locale } = useLocale();
    const shopLocale = locale;
    // The language decides the digit shapes on this screen: Arabic-Indic in
    // Arabic, Latin in English. Direction is the shell's job, not the till's.
    const numerals = numeralsForLocale(locale);
    const hardware = useHardware();
    // The shell composes the print service; the screen only picks the document.
    const printService = usePlatform().print;

    // What this person may do at the till. The server refuses an action the
    // token does not carry, so the register must not offer one: every gate below
    // renders nothing until this list has actually arrived, which is why an
    // unreadable session shows an empty tender grid rather than every tender.
    const permissions = useSessionPermissions();
    // Two authorities, not one: issuing the sheet and producing a second copy of
    // an issued tax invoice are different acts.
    const mayPrintInvoice = canPrint(permissions, 'invoice', company?.printingEnabled);
    const mayPrintReprint = canPrint(permissions, 'reprint', company?.printingEnabled);
    const mayPrintReceipt = canPrint(permissions, 'receipt', company?.printingEnabled);
    // Camera scanning only exists where the platform reports it, so the button
    // is a capability question, not a platform question.
    const canCameraScan = hardware.capabilities.scanners.includes('camera');

    useEffect(() => {
        void dispatch(fetchCurrentShift({}));
    }, [dispatch]);

    // Keep the barcode input always focused so HID wedge scans are captured.
    useEffect(() => {
        const onFocus = () => barcodeRef.current?.focus();
        window.addEventListener('click', onFocus);
        return () => window.removeEventListener('click', onFocus);
    }, []);

    const subtotalPiasters = totals.subtotalPiasters;
    const discountPiasters = totals.discountPiasters;
    const grandTotalPiasters = totals.grandTotalPiasters;
    const paidPiasters = totals.paidPiasters;
    const changePiasters = totals.changePiasters;

    const addToCart = useCallback(
        (item: {
            productVariantId: string;
            productId: string;
            name: string;
            unitPricePiasters: number;
        }) => {
            till.addLine(item);
        },
        [till],
    );

    const runSearch = useCallback(async (q: string) => {
        if (!q.trim()) {
            setSearchResults([]);
            return [];
        }
        const resp = await client.get(ApiEndpoints.Products, { params: { search: q, limit: 20 } });
        const items = resp?.data?.data ?? [];
        setSearchResults(items);
        return items;
    }, []);

    const handleScan = useCallback(
        async (code: string) => {
            const trimmed = code.trim();
            if (!trimmed) return;
            // A scanned code is resolved through the product search, which matches
            // barcode and SKU as well as the name. This used to call
            // /products/:id/barcode, a route that only generates a barcode (POST)
            // and expects a product id, so every scan spent a 405 before falling
            // through to here.
            setSearch(trimmed);
            const matches = await runSearch(trimmed);
            // The code identifies a variant, and the variant carries the price, so
            // the sale is rung on the variant that matched rather than on the
            // product at whatever price the product happened to show.
            const lower = trimmed.toLowerCase();
            for (const product of matches ?? []) {
                const variant = (product.variants ?? []).find(
                    (v: { sku?: string; barcode?: string | null }) =>
                        (v.barcode ?? '').toLowerCase() === lower ||
                        (v.sku ?? '').toLowerCase() === lower,
                );
                if (!variant) continue;
                addToCart({
                    productVariantId: variant.id,
                    productId: product.id,
                    name: product.name,
                    unitPricePiasters: variant.pricePiasters ?? 0,
                });
                return;
            }
        },
        [addToCart, runSearch],
    );

    // Camera scanning where the platform has one. It reuses handleScan, so a
    // scan is one code path whichever reader produced it.
    const handleCameraScan = useCallback(async () => {
        try {
            const scanner = hardware.createBarcodeScanner();
            scanner.onScanResult((result) => {
                void handleScan(result.code);
                scanner.stopScan();
            });
            await scanner.startScan();
        } catch {
            // No camera, no permission, no plugin: the till keeps selling.
        }
    }, [hardware, handleScan]);

    const runCustomerSearch = useCallback(async (q: string) => {
        if (!q.trim()) {
            setCustomerResults([]);
            return;
        }
        try {
            const resp = await client.get(ApiEndpoints.Customers, { params: { query: q, limit: 10 } });
            setCustomerResults((resp?.data?.data ?? []).map((c: any) => ({ id: c.id, name: c.name, phone: c.phone })));
        } catch {
            setCustomerResults([]);
        }
    }, []);

    /**
     * The sale as the paper prints it, whichever paper it goes on.
     *
     * Every figure comes from the sale the API recorded, not from the basket the
     * till was holding: the tax, the exemption on a line and the four totals are
     * the sale's, and the number is the shop's series. A receipt built from the
     * basket printed zero tax on every sale, and a receipt that recomputed the
     * money could disagree with the ledger.
     */
    const saleSourceFor = (order: Order, invoice: OpenInvoice) => {
        const recordedByVariant = new Map(
            order.lines.map((line) => [line.productVariantId, line] as const),
        );
        const lines = invoice.lines.map((i) => {
            const recorded = recordedByVariant.get(i.productVariantId);
            const entry = recorded?.taxExemptionCode
                ? findEntryByCode(recorded.taxExemptionCode)
                : null;
            const exempt =
                recorded?.taxTreatment === 'exempt' || recorded?.taxTreatment === 'zero_rated';
            return {
                name: i.name,
                qty: recorded?.quantity ?? i.quantity,
                unitPricePiasters: recorded?.unitPricePiasters ?? i.unitPricePiasters,
                lineTotalPiasters:
                    recorded?.lineTotalPiasters ??
                    piastersForQuantity(i.quantity, i.unitPricePiasters) - i.discountPiasters,
                taxExempt: exempt,
                ...(exempt && recorded
                    ? {
                          taxExemption: {
                              treatment: recorded.taxTreatment as 'exempt' | 'zero_rated',
                              provision:
                                  entry?.reference.provision ??
                                  (recorded.taxExemptionCode ? t('pos.taxItem', { code: recorded.taxExemptionCode }) : ''),
                          },
                      }
                    : {}),
            };
        });
        return {
                orderId: order.id,
                // The number the customer reads, taken by the sale at completion.
                // Nobody at the counter has to know when it was assigned.
                invoiceNumber: order.invoiceNumber ?? null,
                lines,
                // The sale's own four figures, in the order the paper prints them.
                subtotalPiasters: order.subtotalPiasters,
                discountPiasters: order.discountTotalPiasters,
                taxPiasters: order.taxTotalPiasters,
                grandTotalPiasters: order.grandTotalPiasters,
                cashierId: currentShift?.cashierId,
                // A restaurant's bill names the table the guests sat at; a
                // counter sale passes nothing and prints as it always has.
                tableName: order.tableName ?? undefined,
                createdAt: new Date().toISOString(),
                // What a standard tax invoice needs, straight from the sale: the
                // buyer block and the kind it was issued as.
                invoiceKind: order.invoiceKind,
                buyer: (order.buyer ?? null) as never,
        };
    };

    /** Everything the paper says follows the company: language, numerals, money, clock. */
    const printContextFor = () => ({
        company: {
            companyName: tenantDisplayName,
            branchName: currentShift?.id ?? t('pos.branchFallback'),
        },
        locale: shopLocale,
        numerals: numeralsForLocale(shopLocale),
        // The paper carries the label the shop writes, not the ISO code: the same
        // map the screen uses, in the same language, so a receipt and the till
        // cannot label one total two ways.
        currencyCode: currencyLabel(currencyCode ?? '', shopLocale),
        timeZone: company?.timezone ?? 'Africa/Cairo',
    });

    /**
     * Prints the invoice that has just become a sale (Printing.md §1.3).
     */
    /**
     * The A4 invoice, for the business customer who needs one.
     *
     * Offered only for a standard invoice that recorded its buyer, and only to a
     * person the role lets print one. The sale is already recorded either way: a
     * failed sheet never takes money back.
     */
    const printInvoice = async (order: Order, invoice: OpenInvoice) => {
        const built = tryBuildInvoiceDocument(saleSourceFor(order, invoice), printContextFor(), 'A4');
        if (!built.ok) {
            // The sale stands; the sheet does not go out with arithmetic that does
            // not reconcile, and the modal reports the sentence.
            setTotalsProblem(built.problem);
            throw new Error(built.problem.message.en);
        }
        setTotalsProblem(null);
        setInvoiceIssued(true);
        try {
            return await printService.print(built.document, resolvePrintSettings('invoice-a4'), { preference: 'pdf' });
        } catch (error) {
            setShowDigitalReceipt(true);
            throw error;
        }
    };

    const printReceipt = async (order: Order, invoice: OpenInvoice) => {
        const built = tryBuildReceiptDocument(saleSourceFor(order, invoice), printContextFor());
        if (!built.ok) {
            // Nothing has been rendered, sent or printed, and the sale is already
            // recorded: say what is wrong in words the cashier can act on and
            // keep the sale recoverable instead of throwing (Printing.md §1.4).
            setTotalsProblem(built.problem);
            setShowDigitalReceipt(false);
            return;
        }
        setTotalsProblem(null);
        setReceiptDocument(built.document);
        // The invoice buttons follow the sale on screen, not whichever sale the
        // till happened to print last.
        setLastSale({ order, invoice });
        setInvoiceIssued(false);

        const settings = resolvePrintSettings('receipt-80mm');
        try {
            const outcome = await printService.print(built.document, settings);
            // The printer path is only silent when it worked; anything else keeps
            // the digital receipt on screen with the reason attached.
            if (outcome.delivered !== 'thermal' || outcome.fallbackReason) setShowDigitalReceipt(true);
        } catch {
            setShowDigitalReceipt(true);
        }
    };

    // Cash-drawer pulse after a cash-tender sale. Failure must NOT block the
    // sale; the cashier is prompted to open the drawer manually (Hardware.md §4).
    const pulseDrawer = async () => {
        try {
            await hardware.getCashDrawer().open();
        } catch {
            setDrawerPrompt(true);
        }
    };

    /**
     * Closes one invoice: records the sale, prints it, and puts a fresh invoice
     * in its place.
     *
     * Returns the reason it did not happen, or null when it did, so the shift
     * close can say what is wrong on the row the cashier pressed instead of
     * somewhere else on the screen. An invoice that fails to complete stays
     * exactly as it was: nothing is lost by trying.
     */
    const completeInvoice = async (invoiceId: string): Promise<string | null> => {
        const target = till.invoices.find((candidate) => candidate.id === invoiceId);
        if (!target) return t('pos.invoiceGone');
        if (target.lines.length === 0) return t('pos.emptyInvoice');

        setTotalsProblem(null);
        const targetTotals = totalsOf(target);
        // Pre-flight before anything is written, on the invoice's own figures.
        // The tax is the server's to compute, so it is zero here and the total is
        // the basket's: a check that compared the basket with the last sale's
        // recorded tax refused every sale the till ever attempted.
        const preflight = checkInvoiceTotals({
            subtotalPiasters: targetTotals.subtotalPiasters,
            discountPiasters: targetTotals.discountPiasters,
            taxPiasters: 0,
            grandTotalPiasters: targetTotals.grandTotalPiasters,
        });
        if (!preflight.ok) {
            setTotalsProblem(preflight.problem);
            return preflight.problem.message[locale as PrintLocale];
        }

        const effectivePayments: SplitPayment[] = target.payments.length
            ? target.payments.map((payment) => ({ ...payment }))
            : [{ tenderType: 'cash' as TenderType, amountPiasters: targetTotals.grandTotalPiasters }];

        const result = await dispatch(
            createOrder({
                branchId: TILL_BRANCH_ID,
                clientTxnId: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                shiftSessionId: currentShift?.id ?? null,
                customerId: target.customerId,
                lines: target.lines.map((line) => ({
                    productVariantId: line.productVariantId,
                    productId: line.productId,
                    quantity: line.quantity,
                    unitPricePiasters: line.unitPricePiasters,
                    discountAmountPiasters: line.discountPiasters,
                })),
                payments: effectivePayments,
            }),
        );
        if (!createOrder.fulfilled.match(result)) {
            const reason = typeof result.payload === 'string' ? result.payload : t('pos.completeUnknown');
            return t('pos.completeFailed', { message: reason });
        }

        const order = result.payload;
        // A sale that completes without a receipt is recoverable; a receipt
        // printed by someone who may not print one is not.
        if (mayPrintReceipt) {
            await printReceipt(order, target);
        }
        if (effectivePayments.some((p) => p.tenderType === 'cash')) {
            void pulseDrawer();
        }
        // The invoice is a sale now: it leaves the list and a fresh empty one
        // takes its place, so the next customer needs no second click.
        till.closeInvoice(target.id);
        setScanned('');
        setSearch('');
        setSearchResults([]);
        setCustomerSearch('');
        setCustomerResults([]);
        return null;
    };

    const handleCompleteSale = async () => {
        if (cart.length === 0 || salesStatus === 'loading') return;
        setCompletingInvoiceId(invoice.id);
        await completeInvoice(invoice.id);
        setCompletingInvoiceId(null);
    };

    /** Completes an invoice chosen from the shift-close list. */
    const handleCompleteFromShift = async (invoiceId: string) => {
        setShiftError(null);
        setCompletingInvoiceId(invoiceId);
        const reason = await completeInvoice(invoiceId);
        setCompletingInvoiceId(null);
        if (reason) setShiftError(reason);
    };

    const handleCloseShift = async () => {
        if (!currentShift) return;
        // Belt and braces: the button is already off while an invoice is open.
        if (till.workHolding.length > 0) return;
        setShiftError(null);
        const result = await dispatch(
            closeShift({
                shiftSessionId: currentShift.id,
                closingCashPiasters: toPiasters(closingCash),
            }),
        );
        if (closeShift.fulfilled.match(result)) {
            setShowShiftClose(false);
            setClosingCash('');
            // The empty invoice the till was showing belongs to the shift that
            // has just ended; the next one starts clean.
            till.settleClosedShift();
        } else {
            setShiftError(
                typeof result.payload === 'string' ? result.payload : t('pos.shiftClose.failed'),
            );
        }
    };

    // One summary shape for the tabs, the list and the shift-close guard, built
    // by the domain so the three cannot disagree about what an invoice holds.
    const summaries = till.invoices.map(summarize);
    const currentIndex = Math.max(0, summaries.findIndex((summary) => summary.id === invoice.id));

    // Direction and lang come from the shell, which reads the company's
    // language: the till lays itself out from the document rather than setting
    // a second direction of its own.
    return (
        <div className="pos-till">
            {/* The band carries the shop's identity, the way the invoice and the
                receipt do: one colour, one line, read from across the counter. */}
            <header className="pos-till__band">
                <div className="pos-till__identity">
                    <span className="pos-till__brand">{tenantDisplayName}</span>
                    <span className="pos-till__sub">
                        {t('pos.register')} · {t('pos.openInvoices.current', { number: localCount(currentIndex + 1, numerals) })}
                    </span>
                </div>
                <div className="pos-till__actions">
                    <span className="pos-till__chip">
                        {currentShift
                            ? t(currentShift.status === 'open' ? 'pos.shiftOpen' : 'pos.shiftClosed')
                            : t('pos.shiftNone')}
                    </span>
                    {/* One control for everything still open, and it appears only
                        when something is. */}
                    <OpenInvoicesButton count={till.openCount} onOpen={() => setShowOpenInvoices(true)} />
                    {permissions.can('sales.shift.open_close') && (
                        <>
                            <button
                                type="button"
                                className="btn btn-sm pos-till__ghost"
                                onClick={() => void dispatch(openShift({ branchId: TILL_BRANCH_ID, openingCashPiasters: 0 }))}
                                disabled={Boolean(currentShift)}
                            >
                                {t('pos.openShift')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-sm pos-till__ghost"
                                onClick={() => {
                                    setShiftError(null);
                                    setShowShiftClose(true);
                                }}
                                disabled={!currentShift || currentShift.status !== 'open'}
                            >
                                {t('pos.closeShift')}
                            </button>
                        </>
                    )}
                </div>
            </header>

            <OpenInvoiceTabs
                summaries={summaries}
                currentId={invoice.id}
                onSelect={till.selectInvoice}
                onNew={till.startInvoice}
                money={money}
                numerals={numerals}
            />

            <div className="pos-till__body">
                <section className="pos-till__main">
                    <input
                        id="pos-barcode"
                        ref={barcodeRef}
                        autoFocus
                        className="form-input pos-scan-input"
                        placeholder={t('pos.scanBarcode')}
                        value={scanned}
                        onChange={(e) => setScanned(e.target.value)}
                        onKeyDown={async (e) => {
                            if (e.key === 'Enter') {
                                await handleScan(scanned);
                                setScanned('');
                            }
                        }}
                    />
                    <div className="pos-search-row">
                        <input
                            className="form-input"
                            placeholder={t('pos.searchProduct')}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                        <button type="button" className="btn btn-secondary" onClick={() => runSearch(search)}>
                            {t('pos.search')}
                        </button>
                        {canCameraScan && (
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => void handleCameraScan()}
                                aria-label={t('pos.scanBarcode')}
                            >
                                {t('pos.scanBarcode')}
                            </button>
                        )}
                    </div>

                    {searchResults.length > 0 && (
                        <ul className="list" style={{ marginBlockEnd: 'var(--space-4)' }}>
                            {searchResults.map((p: any) => (
                                <li key={p.id} className="pos-result">
                                    <span>
                                        {p.name} — {money(p.pricePiasters ?? 0)}
                                    </span>
                                    <button
                                        type="button"
                                        className="btn btn-primary"
                                        onClick={() =>
                                            addToCart({
                                                productVariantId: p.variantId ?? p.id,
                                                productId: p.id,
                                                name: p.name,
                                                unitPricePiasters: p.pricePiasters ?? 0,
                                            })
                                        }
                                    >
                                        {t('pos.addToCart')}
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}

                    {salesError && <div className="error-banner">{salesError}</div>}
                </section>

                <aside className="pos-till__cart">
                    <h3 className="pos-till__section-title">
                        {t('pos.cart')}
                        <span className="pos-till__count">{localCount(cart.length, numerals)}</span>
                    </h3>
                    <div className="pos-till__cart-scroll">
                    {cart.length === 0 && (
                        <div className="card" style={{ padding: 'var(--space-4)', textAlign: 'center' }} role="status">
                            <p style={{ margin: 0, fontWeight: 600 }}>{t('pos.noItems')}</p>
                            <p className="section-label" style={{ marginBlockStart: 'var(--space-2)' }}>
                                {t('pos.scanBarcode')} · {t('pos.productSearch')}
                            </p>
                        </div>
                    )}
                    {cart.map((item) => (
                        <div key={item.key} className="card" style={{ padding: 'var(--space-3)' }}>
                            <div className="row" style={{ justifyContent: 'space-between' }}>
                                <strong>{item.name}</strong>
                                <button
                                    type="button"
                                    className="btn btn-ghost btn-sm"
                                    onClick={() => till.removeLine(item.key)}
                                >
                                    {t('common.remove')}
                                </button>
                            </div>
                            <div className="row" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                                <button
                                    type="button"
                                    className="btn btn-secondary pos-step"
                                    aria-label={t('pos.decrease')}
                                    onClick={() =>
                                        item.quantity > 1
                                            ? till.setLineQuantity(item.key, item.quantity - 1)
                                            : till.removeLine(item.key)
                                    }
                                >
                                    −
                                </button>
                                <QuantityInput
                                    value={item.quantity}
                                    ariaLabel={t('pos.quantity')}
                                    onChange={(quantity) => till.setLineQuantity(item.key, quantity)}
                                />
                                <button
                                    type="button"
                                    className="btn btn-secondary pos-step"
                                    aria-label={t('pos.increase')}
                                    onClick={() => till.setLineQuantity(item.key, item.quantity + 1)}
                                >
                                    +
                                </button>
                                <span className="section-label">
                                    {money(item.unitPricePiasters)}
                                </span>
                            </div>
                            <div className="row" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                                <input
                                    className="form-input num"
                                    style={{ width: 110 }}
                                    inputMode="decimal"
                                    aria-label={t('pos.lineDiscount')}
                                    placeholder={t('pos.amount')}
                                    defaultValue={
                                        item.discountPiasters > 0 ? decimalInput(item.discountPiasters) : ''
                                    }
                                    onChange={(e) => till.setLineDiscount(item.key, toPiasters(e.target.value))}
                                />
                                <span className="num">
                                    = {money(piastersForQuantity(item.quantity, item.unitPricePiasters) - item.discountPiasters)}
                                </span>
                            </div>
                        </div>
                    ))}

                    <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{t('pos.subtotal')}</span>
                        <span className="num">{money(subtotalPiasters)}</span>
                    </div>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{t('pos.discount')}</span>
                        {/* A minus in front of a zero is a question the cashier has
                            to answer ("did something come off?"). Show it only when
                            something did. */}
                        <span className="num">
                          {discountPiasters > 0 ? `−${money(discountPiasters)}` : money(0)}
                        </span>
                    </div>
                    <div className="pos-till__total">
                        <span>{t('pos.total')}</span>
                        <span className="num">{money(grandTotalPiasters)}</span>
                    </div>

                    <h4 className="pos-till__section-title">{t('pos.payments')}</h4>
                    <div className="row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                        {tendersForCashier(company, (permission) => permissions.can(permission)).map((tender) => (
                            <button
                                key={tender}
                                type="button"
                                className="btn btn-secondary"
                                style={{ minHeight: 'var(--control-lg)', flex: '1 1 30%' }}
                                onClick={() =>
                                    till.addPayment({ tenderType: tender, amountPiasters: totals.duePiasters })
                                }
                            >
                                {t(TENDER_LABEL_KEY[tender])}
                            </button>
                        ))}
                    </div>
                    {payments.map((p, idx) => (
                        <div key={idx} className="row" style={{ gap: 'var(--space-2)' }}>
                            <span className="section-label" style={{ width: 110 }}>
                                {t(TENDER_LABEL_KEY[p.tenderType])}
                            </span>
                            <input
                                className="form-input num"
                                defaultValue={decimalInput(p.amountPiasters)}
                                onChange={(e) => till.setPaymentAmount(idx, toPiasters(e.target.value))}
                            />
                            <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                aria-label={t('pos.removePayment')}
                                onClick={() => till.removePayment(idx)}
                            >
                                ✕
                            </button>
                        </div>
                    ))}
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{t('pos.paid')}</span>
                        <span className="num">{money(paidPiasters)}</span>
                    </div>
                    {payments.length > 0 && paidPiasters < grandTotalPiasters && (
                        <div className="row" style={{ justifyContent: 'space-between', color: 'var(--color-danger)' }}>
                            <span>{t('pos.due')}</span>
                            <span className="num">{money(totals.duePiasters)}</span>
                        </div>
                    )}
                    {changePiasters > 0 && (
                        <div className="row" style={{ justifyContent: 'space-between', color: 'var(--color-success)' }}>
                            <span>{t('pos.change')}</span>
                            <span className="num">{money(changePiasters)}</span>
                        </div>
                    )}

                    </div>

                    {/* The one obvious action on this screen. */}
                    <button
                        type="button"
                        className="btn btn-primary btn-lg pos-complete"
                        style={{ width: '100%', marginBlockStart: 'auto' }}
                        disabled={
                            cart.length === 0 ||
                            salesStatus === 'loading' ||
                            (payments.length > 0 && paidPiasters < grandTotalPiasters)
                        }
                        onClick={() => void handleCompleteSale()}
                    >
                        {completingInvoiceId === invoice.id || salesStatus === 'loading'
                            ? t('pos.processing')
                            : t('pos.completeAndPrint')}
                    </button>
                    {/* A disabled button with no reason is a dead end; the empty
                        cart already explains itself above, so only money does. */}
                    {cart.length > 0 && payments.length > 0 && paidPiasters < grandTotalPiasters ? (
                        <p className="section-label" style={{ margin: 0, textAlign: 'center' }}>
                            {t('pos.due')}: {money(totals.duePiasters)}
                        </p>
                    ) : null}
                    {cart.length === 0 ? (
                        <p className="section-label" style={{ margin: 0, textAlign: 'center' }}>
                            {t('pos.emptyInvoiceHint')}
                        </p>
                    ) : null}

                    {drawerPrompt && (
                        <div className="error-banner" role="status">
                            {t('pos.pleaseOpenDrawer')}
                        </div>
                    )}

                    {totalsProblem && (
                        // The domain writes both languages; the screen shows the one
                        // the cashier is working in and the next step with it.
                        <div className="error-banner" role="alert" data-problem-code={totalsProblem.code}>
                            <div>{totalsProblem.message[locale as PrintLocale]}</div>
                            <div>{totalsProblem.action[locale as PrintLocale]}</div>
                        </div>
                    )}
                </aside>
            </div>

            <div className="pos-customer-bar">
                <input
                    className="form-input"
                    placeholder={t('pos.searchCustomer')}
                    value={customerSearch}
                    onChange={(e) => {
                        setCustomerSearch(e.target.value);
                        runCustomerSearch(e.target.value);
                    }}
                />
                {invoice.customerId && (
                    <span className="section-label">
                        {t('pos.customer')}: {invoice.customerName}
                    </span>
                )}
                {customerResults.length > 0 && (
                    <select
                        className="form-select"
                        value=""
                        aria-label={t('pos.selectCustomer')}
                        onChange={(e) => {
                            const selected = customerResults.find((r) => r.id === e.target.value);
                            if (selected) {
                                till.setCustomer({ id: selected.id, name: selected.name });
                                setCustomerResults([]);
                                setCustomerSearch('');
                            }
                        }}
                    >
                        <option value="">{t('pos.selectCustomer')}</option>
                        {customerResults.map((r) => (
                            <option key={r.id} value={r.id}>
                                {r.name} — {r.phone}
                            </option>
                        ))}
                    </select>
                )}
                {invoice.customerId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => till.clearCustomer()}>
                        {t('pos.clearCustomer')}
                    </button>
                )}
            </div>

            <OpenInvoicesPanel
                open={showOpenInvoices}
                onClose={() => setShowOpenInvoices(false)}
                summaries={summaries}
                currentId={invoice.id}
                unreadable={till.unreadable}
                onSelect={till.selectInvoice}
                onDiscard={till.discardInvoice}
                money={money}
                numerals={numerals}
                onNew={() => {
                    till.startInvoice();
                    setShowOpenInvoices(false);
                }}
            />

            <ShiftCloseDialog
                open={showShiftClose}
                onClose={() => setShowShiftClose(false)}
                openingCashPiasters={currentShift?.openingCashPiasters ?? 0}
                closingCash={closingCash}
                onClosingCashChange={setClosingCash}
                summaries={summaries.filter((summary) => summary.holdsWork)}
                onCompleteInvoice={(id) => void handleCompleteFromShift(id)}
                onDiscardInvoice={till.discardInvoice}
                busyInvoiceId={completingInvoiceId}
                onCloseShift={() => void handleCloseShift()}
                busy={salesStatus === 'loading'}
                error={shiftError}
                money={money}
                numerals={numerals}
            />

            <DigitalReceiptModal
                open={showDigitalReceipt}
                onClose={() => setShowDigitalReceipt(false)}
                document={receiptDocument}
                settings={resolvePrintSettings('receipt-80mm')}
                onPrint={(document) => printService.print(document, resolvePrintSettings('receipt-80mm'))}
                onPrintInvoice={
                    lastSale && invoiceIssuable(lastSale.order) && mayPrintInvoice
                        ? () => printInvoice(lastSale.order, lastSale.invoice)
                        : undefined
                }
                onPrintInvoiceCopy={
                    lastSale && invoiceIssuable(lastSale.order) && invoiceIssued && mayPrintReprint
                        ? () => printInvoice(lastSale.order, lastSale.invoice)
                        : undefined
                }
                onDownloadPdf={(document) => printService.print(document, resolvePrintSettings('receipt-80mm'), { preference: 'pdf' })}
            />
        </div>
    );
}
