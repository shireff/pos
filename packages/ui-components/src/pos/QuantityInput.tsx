import { useEffect, useState } from 'react';
import { isQuantity } from '@packages/shared-kernel';

/**
 * The quantity box on a till line, for a shop that sells by weight.
 *
 * A cashier ringing 1.25 kg of meat has to type it, so the quantity is an input
 * and not a number that only goes up and down by one. What makes it safe is the
 * draft: the text in the box is the cashier's while they are typing, and only a
 * value the system can actually store — more than zero, at most three decimals —
 * is committed to the invoice. Typing "1." or clearing the box does not turn a
 * weighed line into one item behind their back, and leaving the box puts back
 * the figure the invoice really holds.
 *
 * The same box serves the buying side (an order line, a transfer, a goods
 * receipt), which is why the phone and the desktop cannot drift apart on what a
 * quantity is: there is one parser below and every screen uses it.
 */
export interface QuantityInputProps {
  /** The quantity the record holds, as a decimal measured to a thousandth. */
  value: number;
  /** Called with a storable quantity; never with a blank or a fraction too fine to keep. */
  onChange: (quantity: number) => void;
  ariaLabel: string;
  className?: string;
  /** Decimals the shop's own quantity can carry, for the draft text. */
  decimals?: number;
  /**
   * Whether zero is a quantity here. A sale line needs more than nothing, but a
   * goods receipt of zero is a real answer: the delivery did not come.
   */
  allowZero?: boolean;
}

/** A quantity as the text of an input: 1.25 stays 1.25, 2 stays 2, 0.5 stays 0.5. */
export function quantityInputText(quantity: number, decimals = 3): string {
  if (!Number.isFinite(quantity)) return '';
  return String(Number(quantity.toFixed(decimals)));
}

/**
 * Reads a typed quantity: a comma decimal separator is what an Arabic keyboard
 * sends, and so is the Arabic decimal separator itself. A phone set to Arabic
 * can also send the numerals themselves as ١٢٥, which is still one and a
 * quarter kilos to the person holding it.
 *
 * Returns null for anything the system cannot store, so a caller can say which
 * box is wrong instead of sending a NaN.
 */
export function parseQuantityText(
  text: string,
  options: { allowZero?: boolean } = {},
): number | null {
  const normalised = toAsciiDigits(text)
    .trim()
    .replace(/\u066b/g, '.')
    .replace(/,/g, '.');
  if (normalised === '') return null;
  const value = Number(normalised);
  if (!isQuantity(value)) return null;
  if (options.allowZero ? value < 0 : value <= 0) return null;
  return value;
}

/** Arabic-Indic (٠-٩) and Persian (۰-۹) digits as the digits a number reads. */
function toAsciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (digit) => {
    const code = digit.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

export function QuantityInput({
  value,
  onChange,
  ariaLabel,
  className,
  decimals = 3,
  allowZero = false,
}: QuantityInputProps) {
  const [draft, setDraft] = useState(() => quantityInputText(value, decimals));

  // The record is the truth: when a stepper or a re-read changes the quantity,
  // the box follows it. The draft is only kept while it says the same number.
  useEffect(() => {
    setDraft((current) => (parseQuantityText(current) === value ? current : quantityInputText(value, decimals)));
  }, [value, decimals]);

  return (
    <input
      className={className ?? 'form-input num'}
      style={{ width: 90, textAlign: 'center' }}
      inputMode="decimal"
      aria-label={ariaLabel}
      value={draft}
      onChange={(event) => {
        const text = event.target.value;
        setDraft(text);
        const parsed = parseQuantityText(text, { allowZero });
        if (parsed !== null) onChange(parsed);
      }}
      onBlur={() => setDraft(quantityInputText(value, decimals))}
    />
  );
}

/**
 * A quantity that can go either way, for a stock adjustment.
 *
 * A phone's decimal keypad has no minus sign, so the direction is chosen with
 * two buttons instead of typed. The box itself only ever holds the size of the
 * change; the buttons decide whether the stock goes down or up, and the result
 * is what the shop posts: 0.25 down is −0.25.
 */
export interface SignedQuantityInputProps {
  /** The signed quantity the record holds; negative means stock leaves the shelf. */
  value: number;
  /** Called with a signed, storable quantity; never with zero or a blank. */
  onChange: (quantity: number) => void;
  ariaLabel: string;
  /** The shop's own words for the two directions, so the buttons need no guess. */
  decreaseLabel: string;
  increaseLabel: string;
  className?: string;
  decimals?: number;
}

export function SignedQuantityInput({
  value,
  onChange,
  ariaLabel,
  decreaseLabel,
  increaseLabel,
  className,
  decimals = 3,
}: SignedQuantityInputProps) {
  const magnitude = Math.abs(value);
  const decrease = value < 0;
  const increase = value > 0;

  // A delta of nothing shows as an empty box, not as a zero: a zero in the box
  // is a number someone then types in front of, and "00.25" is not a change
  // anyone meant.
  const draftFor = (quantity: number) =>
    quantity === 0 ? '' : quantityInputText(quantity, decimals);

  const [draft, setDraft] = useState(() => draftFor(magnitude));

  useEffect(() => {
    setDraft((current) => (parseQuantityText(current) === magnitude ? current : draftFor(magnitude)));
  }, [magnitude, decimals]);

  // Tapping a direction keeps whatever size is on screen, so choosing "down"
  // after typing 0.25 posts −0.25 rather than throwing the number away.
  const choose = (negative: boolean) => {
    const parsed = parseQuantityText(draft) ?? (magnitude > 0 ? magnitude : null);
    if (parsed === null) return;
    onChange(negative ? -parsed : parsed);
  };

  return (
    <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
      <button
        type="button"
        className={decrease ? 'btn btn-danger' : 'btn btn-secondary'}
        aria-pressed={decrease}
        onClick={() => choose(true)}
      >
        {decreaseLabel}
      </button>
      <input
        className={className ?? 'form-input num'}
        style={{ width: 90, textAlign: 'center' }}
        inputMode="decimal"
        aria-label={ariaLabel}
        value={draft}
        onChange={(event) => {
          const text = event.target.value;
          setDraft(text);
          const parsed = parseQuantityText(text);
          if (parsed !== null) onChange(decrease ? -parsed : parsed);
        }}
        onBlur={() => setDraft(draftFor(magnitude))}
      />
      <button
        type="button"
        className={increase ? 'btn btn-primary' : 'btn btn-secondary'}
        aria-pressed={increase}
        onClick={() => choose(false)}
      >
        {increaseLabel}
      </button>
    </div>
  );
}
