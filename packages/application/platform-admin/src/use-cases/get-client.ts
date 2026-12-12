import type { ClientRepository } from '../ports';
import { ClientNotFoundError } from '../errors';
import { toClientView, type ClientView } from '../views';

export class GetClient {
  public constructor(private readonly clients: ClientRepository) {}

  public async execute(companyId: string): Promise<ClientView> {
    const record = await this.clients.find(companyId);
    if (!record) throw new ClientNotFoundError(companyId);
    return toClientView(record);
  }
}
