import { describe, it, expect } from 'vitest';
import type { TenderType } from '@packages/domain-sales';
import {
  ALL_PERMISSION_CODES,
  SYSTEM_ROLE_PERMISSION_MATRIX,
} from '@packages/shared-kernel';

/**
 * The till's permission surface, guarded so it cannot drift.
 *
 * A tender type added to the domain union without a matching code would be
 * reachable by anyone who can open the register, because nothing would be
 * checking it. This lives in the sales context because that is where both the
 * TenderType union and the permission matrix are legitimately in scope.
 */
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

const GATED: readonly string[] = [
  'sales.price.override',
  'sales.quantity.override',
  'sales.quotation.create',
  'printing.quotation.issue',
  'sales.tender.customer_credit',
  'sales.expired_batch.override',
];

const codes = new Set<string>(ALL_PERMISSION_CODES);

describe('cashier permissions', () => {
  it('has a code for every tender type the domain allows', () => {
    const missing = TENDER_TYPES.filter((tender) => !codes.has(`sales.tender.${tender}`));
    expect(missing).toEqual([]);
  });

  it('declares every cashier action the register exposes', () => {
    const required = [
      'sales.create',
      'sales.line.remove',
      'printing.receipt.print',
      'printing.invoice.print',
      'printing.return.print',
      'sales.discount.apply',
      'sales.return.create',
      'sales.shift.open_close',
      'sales.stock_count.perform',
      'sales.cash_drawer.open_no_sale',
    ];
    expect(required.filter((code) => !codes.has(code))).toEqual([]);
  });

  it('declares the gated capabilities as codes even though they are granted nowhere by default', () => {
    expect(GATED.filter((code) => !codes.has(code))).toEqual([]);
  });

  it('grants a cashier ordinary till operation', () => {
    const cashier = new Set<string>(SYSTEM_ROLE_PERMISSION_MATRIX.Cashier ?? []);

    for (const allowed of [
      'sales.create',
      'sales.line.remove',
      'printing.receipt.print',
      'sales.stock_count.perform',
      'sales.tender.cash',
      'sales.tender.card',
      'sales.tender.vodafone_cash',
      'sales.tender.bank_transfer',
      'sales.tender.store_credit',
    ]) {
      expect(cashier.has(allowed)).toBe(true);
    }
  });

  it('withholds every gated capability and every approval from a cashier', () => {
    const cashier = new Set<string>(SYSTEM_ROLE_PERMISSION_MATRIX.Cashier ?? []);

    for (const refused of [
      ...GATED,
      'sales.void',
      'sales.refund.approve',
      'sales.discount.approve',
      'inventory.adjust.approve',
    ]) {
      expect(cashier.has(refused)).toBe(false);
    }
  });

  it('keeps every gated capability out of every role except Owner', () => {
    for (const [role, permissions] of Object.entries(SYSTEM_ROLE_PERMISSION_MATRIX)) {
      if (role === 'Owner') continue;
      for (const code of GATED) {
        expect((permissions as readonly string[]).includes(code)).toBe(false);
      }
    }
  });
});
