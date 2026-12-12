import { Customer } from '@packages/domain-crm';
import { normaliseBuyerIdentity, type BuyerIdentity, type BuyerIdentityInput } from '@packages/domain-tax';
import { CustomerRepository } from '../ports';

export interface CreateCustomerInput {
  companyId: string;
  name: string;
  phone: string;
  email?: string | null;
  creditLimitPiasters?: number;
  /** Days the shop gives this customer to pay. Zero is cash terms. */
  creditTermsDays?: number;
  notes?: string | null;
  /** The customer's registered tax identity, when the shop has it. */
  taxIdentity?: BuyerIdentityInput | null;
  createdByUserId?: string;
}

/**
 * The buyer's registered name defaults to the customer's own name.
 *
 * A shop that types the customer's name once and then their tax number should
 * not have to type the name again; filling it from the record is not a
 * placeholder, it is the name the shop itself recorded. A registered name that
 * differs (a trading name against a legal one) is typed over it.
 */
function withCustomerName(identity: BuyerIdentity | null, customerName: string): BuyerIdentity | null {
  if (!identity || identity.name !== '') return identity;
  return { ...identity, name: customerName.trim() };
}

export class CreateCustomerCommand {
  constructor(private readonly customerRepo: CustomerRepository) {}

  async execute(input: CreateCustomerInput): Promise<Customer> {
    const existing = await this.customerRepo.findByPhone(input.phone, input.companyId);
    if (existing) {
      throw new Error(`Customer with phone ${input.phone} already exists in this company`);
    }

    const customer = Customer.create({
      companyId: input.companyId,
      name: input.name,
      phone: input.phone,
      email: input.email,
      creditLimitPiasters: input.creditLimitPiasters,
      creditTermsDays: input.creditTermsDays,
      notes: input.notes,
      taxIdentity: withCustomerName(normaliseBuyerIdentity(input.taxIdentity), input.name),
    });

    await this.customerRepo.save(customer);
    return customer;
  }
}
