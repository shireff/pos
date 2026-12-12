import { z } from 'zod';
import {
  MAX_QUANTITY,
  QUANTITY_DECIMALS,
  isPositiveQuantity,
  isQuantity,
} from '@packages/shared-kernel';

/**
 * A quantity on a line: a decimal measured to a thousandth of a unit.
 *
 * A shop sells 1.25 kg of meat, 12.48 litres of fuel and a weighed bag of rice,
 * so a quantity is not an integer and a schema that demanded one made those
 * shops impossible. It is not a free float either: the system stores
 * thousandths (BR-XCT-009), so a value finer than that is refused here, by name,
 * instead of being shaved somewhere a cashier cannot see.
 *
 * The refusal names the field and gives an example, because the message reaches
 * the counter: "Invalid input" tells the cashier nothing about what to retype.
 */
export function quantitySchema(field = 'quantity') {
  return z.number().refine(isPositiveQuantity, {
    message: `${field} must be more than zero, measured to at most ${QUANTITY_DECIMALS} decimal places (for example 1.25 or 12.48), and no more than ${MAX_QUANTITY}`,
  });
}

export const QuantitySchema = quantitySchema('quantity');

/**
 * A quantity that may be zero: what was received against an order, or shipped
 * between warehouses. Zero is a real answer there — nothing arrived — while a
 * sale line of zero is not a sale.
 */
export function nonNegativeQuantitySchema(field = 'receivedQuantity') {
  return z.number().refine((value) => isQuantity(value) && value >= 0, {
    message: `${field} must be zero or more, measured to at most ${QUANTITY_DECIMALS} decimal places (for example 10.5 or 12.48)`,
  });
}

export const NonNegativeQuantitySchema = nonNegativeQuantitySchema('receivedQuantity');

/**
 * A stock adjustment: a signed decimal quantity. Negative takes stock out, and
 * a shop that weighs what it sells corrects by 0.25 kg, not by one.
 */
export const QuantityDeltaSchema = z.number().refine(
  (value) => isQuantity(value) && value !== 0,
  {
    message: `quantity must be a non-zero number measured to at most ${QUANTITY_DECIMALS} decimal places (for example -0.25 or 10.5)`,
  },
);

/**
 * The same quantity, optional and nullable — the scanned value a cashier
 * overrode, which may be absent when nothing was overridden.
 */
export const OptionalQuantitySchema = z
  .number()
  .refine(isPositiveQuantity, {
    message: `originalQuantity must be more than zero, measured to at most ${QUANTITY_DECIMALS} decimal places (for example 1.25 or 12.48)`,
  })
  .optional();
