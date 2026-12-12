import { Customer } from '@packages/domain-crm';
import { normaliseBuyerIdentity, type BuyerIdentity, type BuyerIdentityInput } from '@packages/domain-tax';
import { CustomerRepository } from '../ports';

export interface UpdateCustomerInput {
  customerId: string;
  companyId: string;
  name?: string;
  phone?: string;
  email?: string | null;
  creditLimitPiasters?: number;
  creditTermsDays?: number;
  notes?: string | null;
  /** The customer's registered tax identity; `null` clears it. */
  taxIdentity?: BuyerIdentityInput | null;
}

export class UpdateCustomerCommand {
  constructor(private readonly customerRepo: CustomerRepository) {}

  async execute(input: UpdateCustomerInput): Promise<Customer> {
    const customer = await this.customerRepo.findById(input.customerId, input.companyId);
    if (!customer) {
      throw new Error(`Customer ${input.customerId} not found`);
    }

    if (input.phone && input.phone !== customer.phone) {
      const existing = await this.customerRepo.findByPhone(input.phone, input.companyId);
      if (existing && existing.id !== input.customerId) {
        throw new Error(`Customer with phone ${input.phone} already exists`);
      }
    }

    const identity =
      input.taxIdentity === undefined
        ? undefined
        : normaliseBuyerIdentity(input.taxIdentity);

    customer.updateProfile({
      name: input.name,
      phone: input.phone,
      email: input.email,
      creditLimitPiasters: input.creditLimitPiasters,
      creditTermsDays: input.creditTermsDays,
      notes: input.notes,
      // An identity with no registered name keeps the name the record already
      // has, so editing a phone number cannot blank the name an invoice prints.
      ...(identity === undefined
        ? {}
        : {
            taxIdentity:
              identity && identity.name === ''
                ? { ...identity, name: (input.name ?? customer.name).trim() }
                : identity,
          }),
    });

    await this.customerRepo.save(customer);
    return customer;
  }
}
