import {
  GetClient,
  ListClients,
  SetClientPosLimits,
  type ClientRepository,
} from '@packages/application-platform-admin';
import { platformAdminActionRepository } from './platform-admin-audit';
import { MongoClientRepository } from './platform-admin-clients';

/**
 * Wiring for the platform-admin console, in one place.
 *
 * Every use case here is constructed with the same live client repository and
 * the same append-only action sink, so no route can accidentally wire a
 * recorder that drops the audit row.
 */
const clients: ClientRepository = new MongoClientRepository();

export const listClients = new ListClients(clients);
export const getClient = new GetClient(clients);
export const setClientPosLimits = new SetClientPosLimits(clients, async (action) => {
  await platformAdminActionRepository.record(action);
});
