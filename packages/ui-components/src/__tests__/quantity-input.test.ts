/**
 * The quantity box, tested where a phone can go wrong.
 *
 * A shop that sells by weight needs 1.25 kg to be a quantity on the phone as
 * well as on the desktop. Three things used to make that impossible: the keypad
 * asked for whole numbers, the reading turned "1.25" into something the order
 * refused, and a minus sign could not be typed at all. These tests hold the
 * reading and the two boxes to what the API and the domain already accept.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  QuantityInput,
  SignedQuantityInput,
  parseQuantityText,
  quantityInputText,
} from '../pos/QuantityInput';

describe('reading a typed quantity', () => {
  it('takes a decimal as typed on a phone', () => {
    expect(parseQuantityText('1.25')).toBe(1.25);
    expect(parseQuantityText('10.5')).toBe(10.5);
    expect(parseQuantityText('0.001')).toBe(0.001);
  });

  it('takes the comma and the Arabic decimal separator a local keyboard sends', () => {
    expect(parseQuantityText('1,25')).toBe(1.25);
    expect(parseQuantityText('\u0661\u066b\u0662\u0665')).toBe(1.25);
    expect(parseQuantityText(' 2,5 ')).toBe(2.5);
  });

  it('keeps a trailing point as the number before it, so typing does not jump', () => {
    expect(parseQuantityText('2.')).toBe(2);
    expect(parseQuantityText('1.5')).toBe(1.5);
  });

  it('refuses what the order would refuse, rather than sending a NaN', () => {
    expect(parseQuantityText('')).toBeNull();
    expect(parseQuantityText('  ')).toBeNull();
    expect(parseQuantityText('abc')).toBeNull();
    expect(parseQuantityText('1.2.5')).toBeNull();
    // finer than a thousandth, which the system cannot store
    expect(parseQuantityText('1.2345')).toBeNull();
    // beyond what one line may carry
    expect(parseQuantityText('1000001')).toBeNull();
  });

  it('refuses zero on a sale line and allows it on a goods receipt', () => {
    expect(parseQuantityText('0')).toBeNull();
    expect(parseQuantityText('0', { allowZero: true })).toBe(0);
    expect(parseQuantityText('1.25', { allowZero: true })).toBe(1.25);
    // nothing received is a real answer; less than nothing is not
    expect(parseQuantityText('-1', { allowZero: true })).toBeNull();
  });

  it('writes a quantity back as the text a person reads', () => {
    expect(quantityInputText(1.25)).toBe('1.25');
    expect(quantityInputText(2)).toBe('2');
    expect(quantityInputText(0.5)).toBe('0.5');
    expect(quantityInputText(Number.NaN)).toBe('');
  });
});

describe('the quantity boxes a phone draws', () => {
  // The markup is read in lower case: React writes the attribute as inputMode
  // and an HTML element lower-cases it, so the page really carries inputmode.
  const markup = (element: Parameters<typeof renderToStaticMarkup>[0]) =>
    renderToStaticMarkup(element).toLowerCase();

  it('asks the phone for a decimal keypad, not a whole-number one', () => {
    const html = markup(
      createElement(QuantityInput, { value: 1.25, onChange: () => {}, ariaLabel: 'Quantity' }),
    );
    expect(html).toContain('inputmode="decimal"');
    expect(html).toContain('value="1.25"');
  });

  it('shows the figure the record holds when nothing is being typed', () => {
    const html = markup(
      createElement(QuantityInput, { value: 10.5, onChange: () => {}, ariaLabel: 'Received' }),
    );
    expect(html).toContain('value="10.5"');
  });

  it('gives a stock adjustment a way to go down without a minus key', () => {
    const html = markup(
      createElement(SignedQuantityInput, {
        value: -0.25,
        onChange: () => {},
        ariaLabel: 'Size of the change',
        decreaseLabel: 'Take out',
        increaseLabel: 'Add',
      }),
    );
    // both directions are buttons a thumb can hit
    expect(html).toContain('take out');
    expect(html).toContain('>add<');
    // the direction that is in force says so
    expect(html).toContain('aria-pressed="true"');
    // and the size is typed on a decimal keypad
    expect(html).toContain('inputmode="decimal"');
    expect(html).toContain('value="0.25"');
  });

  it('does not claim a direction before one is chosen', () => {
    const html = markup(
      createElement(SignedQuantityInput, {
        value: 0,
        onChange: () => {},
        ariaLabel: 'Size of the change',
        decreaseLabel: 'Take out',
        increaseLabel: 'Add',
      }),
    );
    expect(html).not.toContain('aria-pressed="true"');
  });
});
