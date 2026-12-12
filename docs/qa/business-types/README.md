# Business types: what the loop drives, and what it has found

The loop works one shop per business type, by hand, over the product's own API:
the owner sets the shop up, the cashier sells, the accountant posts and reads the
statements, and the owner reads the reports. Any error means fix, zero the data,
and start that type over from the beginning. A type closes only when it passes
with no errors.

## The type list, and where it comes from

The code defines these, and they are the ones this loop runs:

| Type | Source |
| --- | --- |
| grocery | `packages/domain/identity/src/aggregates/index.ts:8` |
| pharmacy | `packages/domain/identity/src/aggregates/index.ts:9` |
| mobile | `packages/domain/identity/src/aggregates/index.ts:10` |
| electronics | `packages/domain/identity/src/aggregates/index.ts:11` |
| clothing | `packages/domain/identity/src/aggregates/index.ts:12` |
| cosmetics | `packages/domain/identity/src/aggregates/index.ts:13` |
| gifts | `packages/domain/identity/src/aggregates/index.ts:14` |
| stationery | `packages/domain/identity/src/aggregates/index.ts:15` |
| hardware | `packages/domain/identity/src/aggregates/index.ts:16` |
| bakery | `packages/domain/identity/src/aggregates/index.ts:17` |
| bookstore | `packages/domain/identity/src/aggregates/index.ts:18` |
| other | `packages/domain/identity/src/aggregates/index.ts:19` |

The same list appears as a zod enum at `packages/shared-kernel/src/schemas/index.ts:115`.

Two things are wrong with that list and are reported, not worked around:

- `other` is not a business type. Nothing in the code branches on it; it is a hole
  that lets a shop be created with no trade at all.
- The master panel writes `retail` when a company has no type
  (`apps/backend/src/app/api/platform-admin/accounts/route.ts:66`), and `retail` is
  not a value the enum defines.

The types the owner named that the code does not define (restaurant/cafe,
wholesale/distributor, butcher, fuel station, laundry, workshop/services) are
being added to the enum and given the behaviour that makes each one different,
then run here.

## Running the loop

```
node scripts/qa/loop.mjs grocery            # zero, migrate, seed, provision, drive
```

`scripts/qa/loop.mjs` drops the database, runs the migrations and seeds the way an
install does, provisions one tenant per type through the product's own
`ProvisionTenant` use case, then drives the named types. `scripts/qa/drive.mjs` is
the driver: every step is recorded as ok or failed with the server's own message,
which is what the defect lists below quote.

## Known gaps by trade, reported and not yet built

Written down so they are known gaps rather than surprises. Each was checked against
the model and the routes, not guessed.

**Butcher: a carcass is a batch, and its cuts are products that consume it.** That is
the owner's ruling of 12 December 2026, recorded here before any code exists. What is
missing today: nothing links a stock lot to the lot it came from, nothing records a
yield, and every quantity in the system is an integer (`order_lines.quantity`,
`stock_items.quantity_on_hand`, `batches.quantity_remaining`, purchase and transfer
lines), so a carcass cannot be received or sold by weight yet. Weight is the
decimal-quantity lane's work; the carcass-to-cut link is unbuilt and needs a design
before code.

**Mobile: serial numbers are not stored anywhere.** `products.is_serialized` can be
set and read, but there is no serials collection, no serial field on `stock_items`,
`batches` or `order_lines`, no capture at receipt or sale, no warranty, and stock is a
count rather than a row per physical unit. This is a lane of its own, with a plan
before code.

**Pharmacy: batches exist and nothing can create one.** `batches` (with
`expiry_date`), the `Batch` entity, `BatchExpiryGuardService` and the sale's expired
batch guard all exist; `ReceiveGoodsCommand` is wired without a batch repository and no
route accepts a batch number or expiry, so a batch-tracked item cannot record its lot.
Being closed in the catalog lane.

**Clothing: closed.** A variant now carries its size and colour and its own price
(`POST` and `PATCH /api/v1/products/{id}/variants`).
