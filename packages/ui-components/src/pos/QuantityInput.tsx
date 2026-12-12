import { useEffect, useState } from 'react';
import { isPositiveQuantity } from '@packages/shared-kernel';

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
 */
export interface QuantityInputProps {
  /** The quantity the invoice holds, as a decimal measured to a thousandth. */
  value: number;
  /** Called with a storable quantity; never with zero, a blank, or a fraction too fine to keep. */
  onChange: (quantity: number) => void;
  ariaLabel: string;
  className?: string;
  /** Decimals the shop's own quantity can carry, for the draft text. */
  decimals?: number;
}

/** A quantity as the text of an input: 1.25 stays 1.25, 2 stays 2, 0.5 stays 0.5. */
export function quantityInputText(quantity: number, decimals = 3): string {
  if (!Number.isFinite(quantity)) return '';
  return String(Number(quantity.toFixed(decimals)));
}

/** Reads a typed quantity: a comma decimal separator is what an Arabic keyboard sends. */
export function parseQuantityText(text: string): number | null {
  const normalised = text.trim().replace(/\u066b/g, '.').replace(',', '.');
  if (normalised === '') return null;
  const value = Number(normalised);
  return isPositiveQuantity(value) ? value : null;
}

export function QuantityInput({
  value,
  onChange,
  ariaLabel,
  className,
  decimals = 3,
}: QuantityInputProps) {
  const [draft, setDraft] = useState(() => quantityInputText(value, decimals));

  // The invoice is the truth: when a stepper or a re-read changes the quantity,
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
        const parsed = parseQuantityText(text);
        if (parsed !== null) onChange(parsed);
      }}
      onBlur={() => setDraft(quantityInputText(value, decimals))}
    />
  );
}
