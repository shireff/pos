import { useCallback, useEffect, useMemo, useState } from 'react';
import { client } from '../../platform/api-client';
import { ApiEndpoints } from '../../platform/endpoints';
import { usePlatform } from '../../platform';
import { useMoney } from '../../money';
import { useLocale, useT } from '../../i18n';
import { useSessionPermissions } from '../../permissions/session-permissions';
import { apiErrorMessage, restaurantApi, type FloorSlot, type Ticket } from './api';
import { billLines, canClose, floorCards, isSeated, nextKitchenState } from './floor';

/**
 * The restaurant floor, in the one place every shell renders it.
 *
 * The screen does one thing the register does not: it keeps a table's bill open.
 * An open bill is not a sale — no invoice number, no stock, no ledger entry — so
 * this screen never shows a total as if it had been charged, and the only action
 * that takes money is the close, which goes through the same sale command as the
 * till.
 *
 * The kitchen state is marked here by hand. There is no kitchen printer and no
 * kitchen display in this product yet, so the screen says so rather than letting
 * anyone believe a machine is telling the kitchen anything.
 */
interface DishResult {
  id: string;
  name: string;
  variants?: Array<{ id: string; sellingPricePiasters?: number; sellingPrice?: number }>;
  sellingPricePiasters?: number;
  sellingPrice?: number;
}

function productName(product: DishResult, locale: string): string {
  const raw = product.name as unknown;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    const named = raw as Record<string, string>;
    return named[locale] ?? named.ar ?? named.en ?? product.id;
  }
  return product.id;
}

function priceOf(product: DishResult, variantId?: string): number {
  const variant = product.variants?.find((candidate) => candidate.id === variantId);
  const raw = variant?.sellingPricePiasters ?? variant?.sellingPrice ?? product.sellingPricePiasters ?? product.sellingPrice ?? 0;
  // A catalogue price is in piasters; a legacy one may be written as pounds.
  return Number.isInteger(raw) && raw > 1000 ? raw : Math.round(Number(raw) * 100);
}

export function RestaurantFloorScreen(): React.ReactElement {
  const t = useT();
  const { locale } = useLocale();
  const { company } = usePlatform();
  const money = useMoney(company?.currencyCode ?? null);
  const permissions = useSessionPermissions();
  const mayWrite = permissions.can('sales.create');

  const [slots, setSlots] = useState<FloorSlot[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [guests, setGuests] = useState('2');
  const [dishQuery, setDishQuery] = useState('');
  const [dishes, setDishes] = useState<DishResult[]>([]);
  const [voidTarget, setVoidTarget] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const floor = await restaurantApi.floor();
      setSlots(floor.tables);
      setNotice(null);
    } catch (error) {
      setNotice(apiErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = useMemo(() => floorCards(slots), [slots]);
  const selectedSlot = slots.find((slot) => slot.table.id === selected) ?? null;
  const ticket: Ticket | null = selectedSlot?.ticket ?? null;
  const { live, voided } = billLines(ticket);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
      await load();
    } catch (error) {
      setNotice(apiErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const openTicket = (tableId: string) =>
    run(async () => {
      await restaurantApi.openTicket({ tableId, guests: Number(guests) || null });
    });

  const search = async (query: string) => {
    setDishQuery(query);
    if (query.trim().length < 2) {
      setDishes([]);
      return;
    }
    try {
      const response = await client.get(ApiEndpoints.Products, {
        params: { search: query, limit: 10 },
      });
      const payload = response.data?.data;
      setDishes(Array.isArray(payload?.items) ? payload.items : Array.isArray(payload) ? payload : []);
    } catch {
      setDishes([]);
    }
  };

  const addDish = (product: DishResult) =>
    run(async () => {
      if (!ticket) return;
      const variantId = product.variants?.[0]?.id;
      await restaurantApi.addLine(ticket.id, {
        productId: product.id,
        productVariantId: variantId ?? product.id,
        name: productName(product, locale),
        unitPricePiasters: priceOf(product, variantId),
        quantity: 1,
      });
      setDishQuery('');
      setDishes([]);
    });

  const voidLine = (lineKey: string) =>
    run(async () => {
      if (!ticket) return;
      await restaurantApi.voidLine(ticket.id, lineKey, voidReason);
      setVoidTarget(null);
      setVoidReason('');
    });

  const markKitchen = (lineKey: string, state: 'new' | 'ready') =>
    run(async () => {
      if (!ticket) return;
      await restaurantApi.setKitchenState(ticket.id, lineKey, state);
    });

  const closeAndPay = () =>
    run(async () => {
      if (!ticket) return;
      await restaurantApi.close(ticket.id, [
        { tenderType: 'cash', amountPiasters: ticket.grandTotalPiasters },
      ]);
      setSelected(null);
    });

  return (
    <div className="restaurant-floor" dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <header className="restaurant-floor__head">
        <h1>{t('restaurant.title')}</h1>
        <p className="restaurant-floor__note">{t('restaurant.kitchenNote')}</p>
        <button type="button" onClick={() => void load()} disabled={busy}>
          {t('restaurant.refresh')}
        </button>
      </header>

      {notice ? <p className="restaurant-floor__error">{notice}</p> : null}

      <section className="restaurant-floor__tables" aria-label={t('restaurant.tables')}>
        {cards.map((card) => (
          <button
            type="button"
            key={card.tableId}
            className={[
              'restaurant-table',
              isSeated(card) ? 'restaurant-table--seated' : 'restaurant-table--free',
              card.tableId === selected ? 'restaurant-table--selected' : '',
              card.isActive ? '' : 'restaurant-table--inactive',
            ]
              .filter(Boolean)
              .join(' ')}
            onClick={() => setSelected(card.tableId)}
          >
            <span className="restaurant-table__name">{card.name}</span>
            <span className="restaurant-table__seats">{card.seats}</span>
            {isSeated(card) ? (
              <>
                <span className="restaurant-table__total">{money(card.totalPiasters)}</span>
                <span className="restaurant-table__kitchen">
                  {t('restaurant.kitchenNew')}: {card.kitchenOpenLines}
                </span>
              </>
            ) : (
              <span className="restaurant-table__free">{t('restaurant.free')}</span>
            )}
          </button>
        ))}
      </section>

      {selectedSlot ? (
        <section className="restaurant-bill" aria-label={t('restaurant.bill')}>
          <h2>
            {selectedSlot.table.name} — {t('restaurant.bill')}
          </h2>

          {!ticket ? (
            <div className="restaurant-bill__open">
              <label>
                {t('restaurant.guests')}
                <input
                  type="number"
                  min={1}
                  value={guests}
                  onChange={(event) => setGuests(event.target.value)}
                />
              </label>
              <button
                type="button"
                disabled={!mayWrite || busy || !selectedSlot.table.isActive}
                onClick={() => void openTicket(selectedSlot.table.id)}
              >
                {t('restaurant.openTicket')}
              </button>
            </div>
          ) : (
            <>
              <ul className="restaurant-bill__lines">
                {live.map((line) => (
                  <li key={line.key} className="restaurant-line">
                    <span className="restaurant-line__name">
                      {line.name} × {line.quantity}
                    </span>
                    <span className="restaurant-line__total">{money(line.lineTotalPiasters)}</span>
                    <span className="restaurant-line__kitchen">
                      {line.kitchenState === 'ready'
                        ? t('restaurant.kitchenReady')
                        : t('restaurant.kitchenNew')}
                    </span>
                    <button
                      type="button"
                      disabled={!mayWrite || busy}
                      onClick={() => void markKitchen(line.key, nextKitchenState(line))}
                    >
                      {line.kitchenState === 'ready'
                        ? t('restaurant.kitchenNew')
                        : t('restaurant.markReady')}
                    </button>
                    <button
                      type="button"
                      disabled={!mayWrite || busy}
                      onClick={() => setVoidTarget(line.key)}
                    >
                      {t('restaurant.void')}
                    </button>
                  </li>
                ))}
                {voided.map((line) => (
                  <li key={line.key} className="restaurant-line restaurant-line--void">
                    <span className="restaurant-line__name">
                      {line.name} × {line.quantity}
                    </span>
                    <span className="restaurant-line__total">{money(0)}</span>
                    <span className="restaurant-line__reason">
                      {t('restaurant.voided')}: {line.voidReason}
                    </span>
                  </li>
                ))}
              </ul>

              {voidTarget ? (
                <div className="restaurant-bill__void">
                  <input
                    type="text"
                    value={voidReason}
                    placeholder={t('restaurant.voidReason')}
                    onChange={(event) => setVoidReason(event.target.value)}
                  />
                  <button
                    type="button"
                    disabled={busy || voidReason.trim().length === 0}
                    onClick={() => void voidLine(voidTarget)}
                  >
                    {t('restaurant.void')}
                  </button>
                  <button type="button" onClick={() => setVoidTarget(null)}>
                    {t('pos.cancel')}
                  </button>
                </div>
              ) : null}

              <div className="restaurant-bill__add">
                <input
                  type="search"
                  value={dishQuery}
                  placeholder={t('restaurant.searchDish')}
                  onChange={(event) => void search(event.target.value)}
                />
                {dishes.length > 0 ? (
                  <ul>
                    {dishes.map((dish) => (
                      <li key={dish.id}>
                        <button type="button" disabled={!mayWrite || busy} onClick={() => void addDish(dish)}>
                          {productName(dish, locale)} — {money(priceOf(dish, dish.variants?.[0]?.id))}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <footer className="restaurant-bill__totals">
                <span>
                  {t('restaurant.bill')}: {money(ticket.grandTotalPiasters)}
                </span>
                <button
                  type="button"
                  disabled={!mayWrite || busy || !canClose(ticket)}
                  onClick={() => void closeAndPay()}
                >
                  {t('restaurant.closeAndPay')}
                </button>
              </footer>
              {!canClose(ticket) ? (
                <p className="restaurant-floor__note">{t('restaurant.nothingOnTicket')}</p>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
