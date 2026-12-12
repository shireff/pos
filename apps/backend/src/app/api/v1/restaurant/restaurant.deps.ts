import {
  MongoDiningTableRepository,
  MongoRestaurantTicketRepository,
  MongoCustomerRepository,
} from '@packages/infrastructure-mongodb';
import {
  AddTicketLineCommand,
  CloseTicketCommand,
  CreateDiningTableCommand,
  FloorQuery,
  OpenTicketCommand,
  SetKitchenStateCommand,
  TicketQuery,
  UpdateDiningTableCommand,
  VoidTicketLineCommand,
} from '@packages/application-sales';
import { getSalesRepos, resolveWarehouseId, type SalesRepos } from '../sales/sales.deps';
import { buildCreateSaleCommand } from '../sales/sales.deps';

/**
 * What the restaurant routes are built from.
 *
 * The floor and the tickets have their own two repositories; everything that
 * takes money goes through the till's own sale command, built here from the same
 * repositories the register uses. Nothing in this file decides a rule: it wires
 * the domain's use cases to storage.
 */
export interface RestaurantDeps {
  tables: MongoDiningTableRepository;
  tickets: MongoRestaurantTicketRepository;
  customers: MongoCustomerRepository;
  sales: SalesRepos;
  floor: FloorQuery;
  createTable: CreateDiningTableCommand;
  updateTable: UpdateDiningTableCommand;
  openTicket: OpenTicketCommand;
  addLine: AddTicketLineCommand;
  voidLine: VoidTicketLineCommand;
  kitchen: SetKitchenStateCommand;
  ticket: TicketQuery;
  closeTicket: CloseTicketCommand;
}

export function getRestaurantDeps(): RestaurantDeps {
  const tables = new MongoDiningTableRepository();
  const tickets = new MongoRestaurantTicketRepository();
  const sales = getSalesRepos();
  return {
    tables,
    tickets,
    customers: new MongoCustomerRepository(),
    sales,
    floor: new FloorQuery(tables, tickets),
    createTable: new CreateDiningTableCommand(tables),
    updateTable: new UpdateDiningTableCommand(tables),
    openTicket: new OpenTicketCommand(tables, tickets),
    addLine: new AddTicketLineCommand(tickets),
    voidLine: new VoidTicketLineCommand(tickets),
    kitchen: new SetKitchenStateCommand(tickets),
    ticket: new TicketQuery(tickets),
    closeTicket: new CloseTicketCommand(tickets, buildCreateSaleCommand(sales)),
  };
}

export { resolveWarehouseId };
