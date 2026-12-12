import type { ClientRepository } from '../ports';
import { toClientView, type ClientView } from '../views';

export interface ListClientsFilter {
  /** Case-insensitive match on the client's name. */
  search?: string;
  /** Filter on the subscription status the tenant record actually holds. */
  status?: string;
}

export class ListClients {
  public constructor(private readonly clients: ClientRepository) {}

  public async execute(filter: ListClientsFilter = {}): Promise<ClientView[]> {
    const asOf = new Date();
    const records = await this.clients.list();
    const search = filter.search?.trim().toLowerCase();

    return records
      .map((record) => toClientView(record, asOf))
      .filter((view) => {
        if (search && !view.name.toLowerCase().includes(search)) return false;
        if (filter.status && view.subscription.status !== filter.status) return false;
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }
}
