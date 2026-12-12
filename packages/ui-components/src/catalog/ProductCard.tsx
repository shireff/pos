import { useT } from '../i18n';
import { useMoney } from '../money';
import { usePlatform } from '../platform';
import { StatusBadge } from '../components/StatusBadge';
import { Icon } from '../components/Icon';

export interface ProductCardProps {
  name: string;
  sku: string;
  price: number;
  /** Balance, or null when unknown. The card writes the sentence, not the slice. */
  stockBalance?: number | null;
  /** Kept for a caller that already has translated words. */
  stockLabel?: string;
  status?: string;
  nameAr?: string;
  nameEn?: string;
}

export function ProductCard({
  name,
  sku,
  price,
  stockBalance = null,
  stockLabel,
  status = 'active',
  nameAr,
  nameEn,
}: ProductCardProps) {
  const t = useT();
  const money = useMoney(usePlatform().company?.currencyCode ?? null);
  const stockText =
    stockLabel ??
    (stockBalance === null
      ? t('catalog.stockUnavailable')
      : t('catalog.stockUnits', { count: stockBalance }));
  const primaryName = nameAr && nameEn ? `${nameAr} / ${nameEn}` : name;
  const lowStock = stockBalance !== null && stockBalance <= 5;

  return (
    <div className="card" style={{ padding: 'var(--space-4)' }}>
      <div className="row-between" style={{ alignItems: 'flex-start' }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 'var(--font-size-base)' }}>{primaryName}</div>
          <div className="sku" style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-xs)', marginTop: 'var(--space-1)' }}>
            {sku}
          </div>
        </div>
        <StatusBadge status={status} />
      </div>
      <div className="row-between" style={{ marginTop: 'var(--space-4)' }}>
        <div className="num" style={{ fontWeight: 700, fontSize: 'var(--font-size-lg)' }}>
          {money(price)}
        </div>
        <div
          className="row"
          style={{
            color: lowStock ? 'var(--color-danger)' : 'var(--color-success)',
            fontSize: 'var(--font-size-sm)',
            fontWeight: 600,
          }}
        >
          <Icon name="box" size={16} />
          <span>{stockText}</span>
        </div>
      </div>
    </div>
  );
}
