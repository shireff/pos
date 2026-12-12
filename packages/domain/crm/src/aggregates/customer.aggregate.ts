import { Identifier } from '@packages/shared-kernel';
import type { BuyerIdentity } from '@packages/domain-tax';
import { CustomerStatus, LoyaltyTier } from '../value-objects';

export interface CustomerProps {
  id: string;
  companyId: string;
  name: string;
  phone: string;
  email: string | null;
  loyaltyCode: string;
  loyaltyTierId: LoyaltyTier;
  creditLimitPiasters: number;
  /**
   * How many days the shop gives this customer to pay a credit sale.
   *
   * A wholesaler's terms are part of the agreement, not a detail of the till:
   * the due date on the charge, the ageing and the statement all come from it.
   * Zero means cash terms, and the charge falls due the day it is made.
   */
  creditTermsDays: number;
  status: CustomerStatus;
  notes: string | null;
  /**
   * The customer's registered tax identity, when the shop recorded one.
   *
   * Kept on the customer because that is where the shop maintains it, and copied
   * onto a sale when a standard tax invoice is issued: an invoice issued in
   * March still names the buyer as they were in March, whatever the record says
   * today.
   */
  taxIdentity?: BuyerIdentity | null;
  createdAt: string;
  updatedAt: string;
}

export class Customer {
  public readonly id: string;
  public readonly companyId: string;
  public readonly phone: string;
  public name: string;
  public email: string | null;
  public readonly loyaltyCode: string;
  public loyaltyTierId: LoyaltyTier;
  public creditLimitPiasters: number;
  public creditTermsDays: number;
  public status: CustomerStatus;
  public notes: string | null;
  public taxIdentity: BuyerIdentity | null;
  public readonly createdAt: string;
  private _updatedAt: string;

  private constructor(props: CustomerProps) {
    this.id = props.id;
    this.companyId = props.companyId;
    this.phone = props.phone;
    this.name = props.name;
    this.email = props.email;
    this.loyaltyCode = props.loyaltyCode;
    this.loyaltyTierId = props.loyaltyTierId;
    this.creditLimitPiasters = props.creditLimitPiasters;
    this.creditTermsDays = props.creditTermsDays ?? 0;
    this.status = props.status;
    this.notes = props.notes;
    this.taxIdentity = props.taxIdentity ?? null;
    this.createdAt = props.createdAt;
    this._updatedAt = props.updatedAt;
  }

  public static create(props: {
    companyId: string;
    name: string;
    phone: string;
    email?: string | null;
    creditLimitPiasters?: number;
    creditTermsDays?: number;
    notes?: string | null;
    taxIdentity?: BuyerIdentity | null;
  }): Customer {
    const now = new Date().toISOString();
    const loyaltyCode = this.generateLoyaltyCode();
    return new Customer({
      id: Identifier.generate(),
      companyId: props.companyId,
      name: props.name,
      phone: props.phone,
      email: props.email ?? null,
      loyaltyCode,
      loyaltyTierId: 'bronze',
      creditLimitPiasters: props.creditLimitPiasters ?? 0,
      creditTermsDays: props.creditTermsDays ?? 0,
      status: CustomerStatus.Active,
      notes: props.notes ?? null,
      taxIdentity: props.taxIdentity ?? null,
      createdAt: now,
      updatedAt: now,
    });
  }

  public static reconstitute(props: CustomerProps): Customer {
    const c = new Customer(props);
    c._updatedAt = props.updatedAt;
    return c;
  }

  public get updatedAt(): string {
    return this._updatedAt;
  }

  public static generateLoyaltyCode(): string {
    const segment = () => Math.random().toString(36).substring(2, 6).toUpperCase();
    return `LOY-${segment()}-${segment()}`;
  }

  public updateProfile(updates: {
    name?: string;
    phone?: string;
    email?: string | null;
    creditLimitPiasters?: number;
    creditTermsDays?: number;
    notes?: string | null;
    taxIdentity?: BuyerIdentity | null;
  }): void {
    if (updates.name !== undefined) this.name = updates.name;
    if (updates.email !== undefined) this.email = updates.email;
    if (updates.creditLimitPiasters !== undefined) this.creditLimitPiasters = updates.creditLimitPiasters;
    if (updates.creditTermsDays !== undefined) {
      if (!Number.isInteger(updates.creditTermsDays) || updates.creditTermsDays < 0) {
        throw new Error('Credit terms are a whole number of days and cannot be negative');
      }
      this.creditTermsDays = updates.creditTermsDays;
    }
    if (updates.notes !== undefined) this.notes = updates.notes;
    if (updates.taxIdentity !== undefined) this.taxIdentity = updates.taxIdentity;
    this._updatedAt = new Date().toISOString();
  }

  public deactivate(): void {
    this.status = CustomerStatus.Inactive;
    this._updatedAt = new Date().toISOString();
  }

  public updateTier(tierId: LoyaltyTier): void {
    this.loyaltyTierId = tierId;
    this._updatedAt = new Date().toISOString();
  }
}
