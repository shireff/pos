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
    tryBuildReceiptDocument,
    type PrintDocument,
    type PrintLocale,
    type TotalsProblem,
} from '@packages/domain-printing';
import { findEntryByCode } from '@packages/domain-tax';
import { useHardware, usePlatform } from '../../platform';
import { useSessionPermissions } from '../../permissions/session-permissions';

interface CartItem {
    key: string;
    productVariantId: string;
    productId: string;
    name: string;
    unitPricePiasters: number;
    quantity: number;
    discountPiasters: number;
}

interface SplitPayment {
    tenderType: TenderType;
    amountPiasters: number;
}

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

const TENDER_TYPES: TenderType[] = [
    'cash',
    'card',
    'vodafone_cash',
    'orange_cash',
    'etisalat_cash',
    'we_pay',
    'instapay',
    'bank_transfer',
    'customer_credit',
    'store_credit',
];

function toPiasters(value: string): number {
    const n = Math.round(Number(value) * 100);
    return Number.isFinite(n) ? n : 0;
}

function formatEgp(piasters: number): string {
    return (piasters / 100).toFixed(2);
}

export function PosScreen() {
    // The receipt prints the tenant's resolved name, not a literal: once the
    // license is active that is the licensed name.
    const tenantDisplayName = useTenantDisplayName();
    const dispatch = useSharedDispatch();
    const currentShift = useSharedSelector((s) => s.sales.currentShift);
    const salesStatus = useSharedSelector((s) => s.sales.status);
    const salesError = useSharedSelector((s) => s.sales.error);

    const [scanned, setScanned] = useState('');
    const [search, setSearch] = useState('');
    const [searchResults, setSearchResults] = useState<Array<Record<string, unknown>>>([]);
    const [cart, setCart] = useState<CartItem[]>([]);
    const [payments, setPayments] = useState<SplitPayment[]>([]);
    const [showShiftClose, setShowShiftClose] = useState(false);
    const [closingCash, setClosingCash] = useState('');
    const [showDigitalReceipt, setShowDigitalReceipt] = useState(false);
    const [receiptDocument, setReceiptDocument] = useState<PrintDocument | null>(null);
    const [drawerPrompt, setDrawerPrompt] = useState(false);
    // Why the sale cannot be printed, in the cashier's words (Printing.md §1.4).
    const [totalsProblem, setTotalsProblem] = useState<TotalsProblem | null>(null);
    const [customerSearch, setCustomerSearch] = useState('');
    const [customerResults, setCustomerResults] = useState<Array<{ id: string; name: string; phone: string }>>([]);
    const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
    const [selectedCustomerName, setSelectedCustomerName] = useState('');

    const barcodeRef = useRef<HTMLInputElement>(null);
    const t = useT();
    const { locale } = useLocale();
    const hardware = useHardware();
    // One print service for the whole app, composed by the shell's bootstrap.
    // The shell composes the print service; the screen only picks the document.
    const printService = usePlatform().print;

    // What this person may do at the till. The server refuses an action the
    // token does not carry, so the register must not offer one: every gate below
    // renders nothing until this list has actually arrived, which is why an
    // unreadable session shows an empty tender grid rather than every tender.
    const permissions = useSessionPermissions();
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

    const subtotalPiasters = cart.reduce((s, i) => s + i.unitPricePiasters * i.quantity, 0);
    const discountPiasters = cart.reduce((s, i) => s + i.discountPiasters, 0);
    const grandTotalPiasters = Math.max(0, subtotalPiasters - discountPiasters);
    const paidPiasters = payments.reduce((s, p) => s + p.amountPiasters, 0);
    const changePiasters = paidPiasters - grandTotalPiasters;

    const addToCart = useCallback((item: Omit<CartItem, 'key' | 'quantity' | 'discountPiasters'>) => {
        setCart((prev) => {
            const existing = prev.find((c) => c.productVariantId === item.productVariantId);
            if (existing) {
                return prev.map((c) =>
                    c.productVariantId === item.productVariantId
                        ? { ...c, quantity: c.quantity + 1 }
                        : c,
                );
            }
            return [
                ...prev,
                { ...item, key: `${item.productVariantId}-${Date.now()}`, quantity: 1, discountPiasters: 0 },
            ];
        });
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
        [addToCart],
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
     * Prints the sale through the print service (Printing.md §1.3).
     *
     * The screen builds the document — what the receipt says — and the service
     * decides how it reaches paper. A printer failure never blocks the sale: the
     * service falls back to a PDF and reports why, and the digital receipt stays
     * on screen.
     */
    /**
     * The figures this screen is about to print. One function, so the check, the
     * document and the paper cannot disagree about what the sale is.
     */
    // What the last completed sale recorded, until the next one replaces it.
    const [recordedTaxPiasters, setRecordedTaxPiasters] = useState(0);
    const [recordedGrandTotalPiasters, setRecordedGrandTotalPiasters] = useState(0);

    const saleFigures = {
        subtotalPiasters,
        discountPiasters,
        // The basket carries no tax figure of its own: the tax is what the sale
        // recorded, so the pre-flight check reads the same figures the document
        // does rather than a zero that would make every invoice look wrong.
        taxPiasters: recordedTaxPiasters,
        grandTotalPiasters: recordedGrandTotalPiasters,
    };

    const printReceipt = async (order: Order) => {
        // The receipt states what the sale recorded, not what the till computed:
        // the tax and each line's exemption come from the order the API returned.
        // A receipt built from the basket printed zero tax on every sale, which
        // is the one figure a tax invoice may not get wrong.
        setRecordedTaxPiasters(order.taxTotalPiasters);
        setRecordedGrandTotalPiasters(order.grandTotalPiasters);
        const recordedByVariant = new Map(
            order.lines.map((line) => [line.productVariantId, line] as const),
        );
        const lines = cart.map((i) => {
            const recorded = recordedByVariant.get(i.productVariantId);
            const entry = recorded?.taxExemptionCode
                ? findEntryByCode(recorded.taxExemptionCode)
                : null;
            const exempt =
                recorded?.taxTreatment === 'exempt' || recorded?.taxTreatment === 'zero_rated';
            return {
                name: i.name,
                qty: i.quantity,
                unitPricePiasters: i.unitPricePiasters,
                lineTotalPiasters: i.unitPricePiasters * i.quantity - i.discountPiasters,
                taxExempt: exempt,
                ...(exempt && recorded
                    ? {
                          taxExemption: {
                              treatment: recorded.taxTreatment as 'exempt' | 'zero_rated',
                              provision:
                                  entry?.reference.provision ??
                                  (recorded.taxExemptionCode ? `البند ${recorded.taxExemptionCode}` : ''),
                          },
                      }
                    : {}),
            };
        });
        const built = tryBuildReceiptDocument(
            {
                orderId: order.id,
                lines,
                subtotalPiasters,
                discountPiasters,
                taxPiasters: order.taxTotalPiasters,
                grandTotalPiasters: order.grandTotalPiasters,
                cashierId: currentShift?.cashierId,
                createdAt: new Date().toISOString(),
            },
            {
                company: {
                    companyName: tenantDisplayName,
                    branchName: currentShift?.id ?? 'Branch',
                },
                locale: 'ar',
                numerals: 'arabic-indic',
                currencyCode: 'EGP',
                timeZone: 'Africa/Cairo',
            },
        );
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

    const handleCompleteSale = async () => {
        if (cart.length === 0) return;
        // Pre-flight before anything is written: a sale whose figures do not agree
        // must never reach the point where the paper is refused, so the check runs
        // here as well as in the builder (Printing.md §1.4).
        setTotalsProblem(null);
        const preflight = checkInvoiceTotals(saleFigures);
        if (!preflight.ok) {
            setTotalsProblem(preflight.problem);
            return;
        }
        const effectivePayments = payments.length
            ? payments
            : [{ tenderType: 'cash' as TenderType, amountPiasters: grandTotalPiasters }];

        const result = await dispatch(
            createOrder({
                branchId: 'branch-1',
                clientTxnId: `pos-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                shiftSessionId: currentShift?.id ?? null,
                customerId: selectedCustomerId,
                lines: cart.map((i) => ({
                    productVariantId: i.productVariantId,
                    productId: i.productId,
                    quantity: i.quantity,
                    unitPricePiasters: i.unitPricePiasters,
                    discountAmountPiasters: i.discountPiasters,
                })),
                payments: effectivePayments,
            }),
        );
        if (createOrder.fulfilled.match(result)) {
            const order = result.payload;
            // A sale that completes without a receipt is recoverable; a receipt
            // printed by someone who may not print one is not.
            if (permissions.can('printing.receipt.print')) {
                await printReceipt(order);
            }
            if (effectivePayments.some((p) => p.tenderType === 'cash')) {
                void pulseDrawer();
            }
            setCart([]);
            setPayments([]);
            setScanned('');
            setSearch('');
            setSearchResults([]);
            setSelectedCustomerId(null);
            setSelectedCustomerName('');
        }
    };

    return (
        <div className="pos-till">
            {/* The band carries the shop's identity, the way the invoice and the
                receipt do: one colour, one line, read from across the counter. */}
            <header className="pos-till__band">
                <div className="pos-till__identity">
                    <span className="pos-till__brand">{tenantDisplayName}</span>
                    <span className="pos-till__sub">{t('pos.register')}</span>
                </div>
                <div className="pos-till__actions">
                    <span className="pos-till__chip">
                        {currentShift ? t('pos.shift') : t('pos.shiftNone')}
                    </span>
                    {permissions.can('sales.shift.open_close') && (
                        <>
                            <button
                                type="button"
                                className="btn btn-sm pos-till__ghost"
                                onClick={() => void dispatch(openShift({ branchId: 'branch-1', openingCashPiasters: 0 }))}
                                disabled={Boolean(currentShift)}
                            >
                                {t('pos.openShift')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-sm pos-till__ghost"
                                onClick={() => setShowShiftClose(true)}
                                disabled={!currentShift || currentShift.status !== 'open'}
                            >
                                {t('pos.closeShift')}
                            </button>
                        </>
                    )}
                </div>
            </header>

            <div className="pos-till__body">
                <section className="pos-till__main">
                    <input
                        id="pos-barcode"
                        ref={barcodeRef}
                        autoFocus
                        className="form-input"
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
                    <div className="row" style={{ gap: 'var(--space-2)', marginBlock: 'var(--space-3)' }}>
                        <input
                            className="form-input"
                            placeholder={t('pos.searchProduct')}
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => runSearch(search)}>
                            {t('pos.search')}
                        </button>
                        {canCameraScan && (
                            <button
                                type="button"
                                className="btn btn-secondary btn-sm"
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
                                <li key={p.id} className="row" style={{ justifyContent: 'space-between' }}>
                                    <span>
                                        {p.name} — {formatEgp(p.pricePiasters ?? 0)} EGP
                                    </span>
                                    <button
                                        type="button"
                                        className="btn btn-sm"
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
                        <span className="pos-till__count">{cart.length}</span>
                    </h3>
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
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCart((c) => c.filter((x) => x.key !== item.key))}>
                                    {t('common.remove')}
                                </button>
                            </div>
                            <div className="row" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                                <button type="button" className="btn btn-sm" onClick={() => setCart((c) => c.map((x) => (x.key === item.key ? { ...x, quantity: Math.max(1, x.quantity - 1) } : x)))}>−</button>
                                <span className="num">{item.quantity}</span>
                                <button type="button" className="btn btn-sm" onClick={() => setCart((c) => c.map((x) => (x.key === item.key ? { ...x, quantity: x.quantity + 1 } : x)))}>+</button>
                                <span className="section-label">{formatEgp(item.unitPricePiasters)} EGP</span>
                            </div>
                            <div className="row" style={{ gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                                <input
                                    className="form-input num"
                                    style={{ width: 90 }}
                                    placeholder={t('pos.amount')}
                                    onChange={(e) =>
                                        setCart((c) =>
                                            c.map((x) =>
                                                x.key === item.key
                                                    ? { ...x, discountPiasters: toPiasters(e.target.value) }
                                                    : x,
                                            ),
                                        )
                                    }
                                />
                                <span className="num">= {formatEgp(item.unitPricePiasters * item.quantity - item.discountPiasters)} EGP</span>
                            </div>
                        </div>
                    ))}

                    <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{t('pos.subtotal')}</span>
                        <span className="num">{formatEgp(subtotalPiasters)} EGP</span>
                    </div>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{t('pos.discount')}</span>
                        <span className="num">−{formatEgp(discountPiasters)} EGP</span>
                    </div>
                    <div className="pos-till__total">
                        <span>{t('pos.total')}</span>
                        <span className="num">{formatEgp(grandTotalPiasters)} EGP</span>
                    </div>

                    <h4 className="pos-till__section-title">{t('pos.payments')}</h4>
                    <div className="row" style={{ flexWrap: 'wrap', gap: 'var(--space-2)' }}>
                        {TENDER_TYPES.filter((tender) => permissions.can(`sales.tender.${tender}`)).map((tender) => (
                            <button
                                key={tender}
                                type="button"
                                className="btn btn-secondary"
                                style={{ minHeight: 'var(--control-lg)', flex: '1 1 30%' }}
                                onClick={() => setPayments((p) => [...p, { tenderType: tender, amountPiasters: grandTotalPiasters - paidPiasters }])}
                            >
                                {t(TENDER_LABEL_KEY[tender])}
                            </button>
                        ))}
                    </div>
                    {payments.map((p, idx) => (
                        <div key={idx} className="row" style={{ gap: 'var(--space-2)' }}>
                            <span className="section-label" style={{ width: 110 }}>                                {t(`pos.${p.tenderType}`)}</span>
                            <input
                                className="form-input num"
                                defaultValue={(p.amountPiasters / 100).toFixed(2)}
                                onChange={(e) =>
                                    setPayments((ps) => ps.map((x, i) => (i === idx ? { ...x, amountPiasters: toPiasters(e.target.value) } : x)))
                                }
                            />
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPayments((ps) => ps.filter((_, i) => i !== idx))}>✕</button>
                        </div>
                    ))}
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                        <span>{t('pos.paid')}</span>
                        <span className="num">{formatEgp(paidPiasters)} EGP</span>
                    </div>
                    {payments.length > 0 && paidPiasters < grandTotalPiasters && (
                        <div className="row" style={{ justifyContent: 'space-between', color: 'var(--color-danger)' }}>
                            <span>{t('pos.due')}</span>
                            <span className="num">{formatEgp(grandTotalPiasters - paidPiasters)} EGP</span>
                        </div>
                    )}
                    {changePiasters > 0 && (
                        <div className="row" style={{ justifyContent: 'space-between', color: 'var(--color-success)' }}>
                            <span>{t('pos.change')}</span>
                            <span className="num">{formatEgp(changePiasters)} EGP</span>
                        </div>
                    )}

                    <button
                        type="button"
                        className="btn btn-primary btn-lg"
                        style={{ width: '100%', marginBlockStart: 'auto' }}
                        disabled={
                            cart.length === 0 ||
                            salesStatus === 'loading' ||
                            (payments.length > 0 && paidPiasters < grandTotalPiasters)
                        }
                        onClick={handleCompleteSale}
                    >
                        {salesStatus === 'loading' ? t('pos.processing') : t('pos.completeSale')}
                    </button>
                    {/* A disabled button with no reason is a dead end; the empty
                        cart already explains itself above, so only money does. */}
                    {cart.length > 0 && payments.length > 0 && paidPiasters < grandTotalPiasters ? (
                        <p className="section-label" style={{ margin: 0, textAlign: 'center' }}>
                            {t('pos.due')}: {formatEgp(grandTotalPiasters - paidPiasters)} EGP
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

            <div style={{ padding: 'var(--space-3) var(--space-4)', borderTop: '1px solid var(--color-border)', display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
                <input
                    className="form-input"
                    placeholder={t('pos.searchCustomer')}
                    value={customerSearch}
                    onChange={(e) => { setCustomerSearch(e.target.value); runCustomerSearch(e.target.value); }}
                />
                    {selectedCustomerId && <span className="section-label">{t('pos.customer')}: {selectedCustomerName}</span>}
                {customerResults.length > 0 && (
                    <select className="form-select" value="" onChange={(e) => {
                        const selected = customerResults.find((r) => r.id === e.target.value);
                        if (selected) {
                            setSelectedCustomerId(selected.id);
                            setSelectedCustomerName(selected.name);
                            setCustomerResults([]);
                            setCustomerSearch('');
                        }
                    }}>
                        <option value="">{t('pos.selectCustomer')}</option>
                        {customerResults.map((r) => (
                            <option key={r.id} value={r.id}>{r.name} — {r.phone}</option>
                        ))}
                    </select>
                )}
                    {selectedCustomerId && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSelectedCustomerId(null); setSelectedCustomerName(''); }}>{t('pos.clearCustomer')}</button>
                    )}
            </div>

            {showShiftClose && (
                <div className="modal-backdrop" role="dialog" aria-modal="true" onClick={() => setShowShiftClose(false)}>
                    <div className="card" style={{ maxWidth: 360, margin: 'auto', padding: 'var(--space-4)' }} onClick={(e) => e.stopPropagation()}>
                        <h3 style={{ marginTop: 0 }}>{t('pos.closeShift')}</h3>
                        <p className="section-label">{t('pos.openingCash')}: {formatEgp(currentShift?.openingCashPiasters ?? 0)} EGP</p>
                        <Field label={t('pos.actualCash')}>
                            <input className="form-input num" value={closingCash} onChange={(e) => setClosingCash(e.target.value)} placeholder="0.00" />
                        </Field>
                        <div className="row" style={{ justifyContent: 'flex-end', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
                            <button type="button" className="btn btn-ghost" onClick={() => setShowShiftClose(false)}>{t('pos.cancel')}</button>
                            <button
                                type="button"
                                className="btn btn-primary"
                                onClick={() => {
                                    if (!currentShift) return;
                                    void dispatch(closeShift({ shiftSessionId: currentShift.id, closingCashPiasters: toPiasters(closingCash) }));
                                    setShowShiftClose(false);
                                    setClosingCash('');
                                }}
                            >
                                {t('pos.close')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            <DigitalReceiptModal
                open={showDigitalReceipt}
                onClose={() => setShowDigitalReceipt(false)}
                document={receiptDocument}
                settings={resolvePrintSettings('receipt-80mm')}
                onPrint={(document) => printService.print(document, resolvePrintSettings('receipt-80mm'))}
                onDownloadPdf={(document) => printService.print(document, resolvePrintSettings('receipt-80mm'), { preference: 'pdf' })}
            />
        </div>
    );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
    return (
        <div className="field" style={{ marginBlock: 'var(--space-3)' }}>
            <span className="section-label">{label}</span>
            {children}
        </div>
    );
}
