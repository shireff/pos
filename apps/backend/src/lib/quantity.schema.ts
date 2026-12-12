import { z } from 'zod';
import { MAX_QUANTITY, QUANTITY_DECIMALS, isPositiveQuantity } from '@packages/shared-kernel';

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
export const QuantitySchema = z
  .number()
  .refine(isPositiveQuantity, {
    message: `quantity must be more than zero, measured to at most ${QUANTITY_DECIMALS} decimal places (for example 1.25 or 12.48), and no more than ${MAX_QUANTITY}`,
  });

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
