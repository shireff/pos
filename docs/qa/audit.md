# QA audit — Smart Retail OS (POS)

Branch `fix/diagnostic-and-build`, tip `3e77a56`. Audit run: 12 December 2026.
Everything below was measured on that tip in a clean clone, not recalled.

## 0. What a shop could have hit

Plain language, one line each, for the defects that are fixed. Nothing here is
theoretical: every line is the reproduction that was run before the fix.

- **A stranger on the network could change a shop's prices and stock.** Sending
  a conflict id to `POST /api/v1/sync/conflicts/<id>/resolve` with no login at all
  wrote the chosen value back into that shop's data. (QA-001)
- **One shop could rename another shop's warehouse.** A user of shop A with the
  inventory permission sent shop B's warehouse id to `PATCH /api/v1/warehouses/<id>`
  and the name changed. (QA-002)
- **The warehouse dropdowns in a stock transfer were blank lines.** The list
  endpoint sent `_name` instead of `name`, so the transfer wizard showed empty
  options: a choice the cashier could not read. (QA-003)
- **The digital receipt was missing the shop's notes and the closing line.**
  When the printer was unavailable the cashier read a receipt on screen that
  lacked the notes, the payment lines and the "thank you" box that the paper
  carries. (QA-004)
- **Resolving a sync conflict from the desktop always failed.** The screen sent
  a body the server rejects, so the action was answered 400 every time. (QA-005)
- **The desktop build gate was red.** `npm run typecheck --workspace @apps/desktop`
  failed on the same missing block handling as the receipt. (QA-006)
- **An expired session looked like a server crash.** The sync status indicator
  got a 500 with the driver's message instead of a 401, and the till had nothing
  to tell the cashier. (QA-007)
- **One shop could move another shop's stock.** A user of shop A with the stock
  adjustment permission put shop B's company id in the body of
  `POST /api/v1/stock` and the adjustment landed on B's stock. (QA-011)
- **One shop could open a purchase order inside another shop, signed as someone
  else.** `POST /api/v1/purchase-orders` took both the company and the requester
  from the body. (QA-012)
- **One shop could list another shop's stock transfers**, and a new transfer
  could be signed with a hardcoded user when the client left the field out.
  (QA-013)

## 1. What was driven, and what was not

| Area | How it was exercised | Result |
| --- | --- | --- |
| Whole monorepo test suite | `npx vitest run` (packages, then apps) | 303 files, 1862 passed, 20 skipped |
| Typecheck, backend | `tsc --noEmit` | clean after the fixes below; **red at the tip** (see QA-006) |
| Typecheck, desktop + ui-components | `tsc --noEmit` | clean after the fixes below |
| Backend route handlers | real handlers called in-process with signed tenant tokens, repositories faked | new tests, see §4 |
| API against a real MongoDB | in-memory `mongod` started, route tests re-run | **19 API tests skip without a database and fail with one** (QA-008) |
| Desktop / Android UI, Tauri, printing hardware | not driven | no emulator, no Tauri runtime and no printer in this environment |
| Live HTTP server (`next dev`) | not started | 1 vCPU / 1 GB box; a Next build was not attempted rather than reported as passing |

Two things the owner asked for therefore stay **UNVERIFIED by driving**: the
desktop and Android screens as a human sees them, and any printer output. The
findings below that live in those layers are proven from code and from unit
tests of the exact functions involved, and are labelled that way.

## 2. Application map

Monorepo, npm workspaces, 21 packages.

- **Backend** — Next.js 15 App Router, 163 route handlers: 124 under `/api/v1`,
  28 platform-admin, 11 auth/licence/health/device/public-menu. MongoDB through
  repositories in `packages/infrastructure/mongodb`; application use cases in
  `packages/application/*`; aggregates in `packages/domain/*`.
- **Desktop** — Vite + React + Tauri (`apps/desktop`), 11 feature areas:
  ai-insights, categories, customers, discounts, inventory, notifications,
  pricing, purchasing, reports, settings, suppliers.
- **Android** — Capacitor shell over a Next app (`apps/android`), 53 source files.
- **Platform admin** — separate Vite app with its own auth realm and signing key.
- **Printing** — one flow model (`packages/infrastructure/printing/render/flow.ts`)
  rendered to ESC/POS, PDF, HTML and the on-screen digital receipt.
- **Auth** — HS256 tenant tokens (15 min) carrying the user's permission codes;
  a separate platform-admin key and audience; refresh tokens stored hashed per
  device; offline PIN with lockout.
- **Authorisation** — 156 permission codes, 16 system roles in
  `packages/shared-kernel/src/permission-matrix.ts`; each API area has an
  `assert*Permission` helper that reads codes from the verified token only.
- **Tenancy** — company id comes from the token (`getCompanyId`), never from a
  query parameter or body.

## 3. Findings

Severity: **Critical** = unauthenticated or cross-tenant write; **High** = a
documented or core flow that cannot work; **Medium** = wrong response, leak or
missing coverage; **Low** = drift.

| ID | Sev | Finding | State |
| --- | --- | --- | --- |
| QA-001 | Critical | `POST /api/v1/sync/conflicts/:id/resolve` ran **no authentication at all**. Resolving writes the winning value back into the replica, so an anonymous caller could change a shop's stock and price values by conflict id. It also took the acting user from the client's `x-actor-id` header, so the audit trail named whoever the caller wanted. | Fixed |
| QA-002 | Critical | `PATCH /api/v1/warehouses/:id` loaded the warehouse **by id alone**. Any user of any tenant holding `inventory.batch.manage` could rename another company's warehouse. | Fixed |
| QA-003 | High | `GET /api/v1/warehouses` and the create/update routes returned the `Warehouse` **entity** to `NextResponse.json`. Its state sits in private fields behind getters, so the payload carried `_name` and no `name`. The desktop transfer wizard renders `w.name`, so both warehouse dropdowns were blank lines. | Fixed |
| QA-004 | High | The digital receipt preview and its copy-to-clipboard text handled neither `section` (the shop's notes and payment lines) nor `thanks` (the closing box). Both block kinds were added when the A4 sheet was rebuilt, so the digital receipt was **missing two parts of the document** the paper prints. Same class as the PDF/HTML split the owner raised earlier. | Fixed |
| QA-005 | High | `resolveConflict` in the desktop sync slice posted `{ resolution: 'keep_local' }` to a route whose schema accepts `{ winner: 'local' }`, and typed the conflict as `localPayload` / `remotePayload` while the route answers `localValue` / `remoteValue`. Every resolution from the desktop was answered 400. | Fixed |
| QA-006 | High | `npm run typecheck --workspace @apps/desktop` **fails at the tip**: `DigitalReceiptModal.tsx:237` lacks a return for the two unhandled block kinds. The desktop build gate was red before this audit started. | Fixed |
| QA-007 | Medium | `GET /api/v1/sync/status` and `/sync/conflicts` caught every error into a `500` carrying the raw driver message. A missing or expired session answered **500, not 401**, in a non-standard envelope. Neither route enforced its own permission code (`sync.status.view`, `sync.conflicts.view`) although the catalogue defines them. | Fixed |
| QA-008 | Medium | The 19 API-level route tests (`products/*`, `auth/login`) called `skipWithoutDatabase`, so they never ran in CI. With a real MongoDB they **failed**: they queried tenant `company-1` and a `product-1` that nothing created (the demo seed makes `demo-company-001`), and two of them asserted different names for that same id. The API layer had no working contract tests. | Fixed |
| QA-009 | Low | `packages/infrastructure/desktop-provisioning/schema/expected-schema.json` was stale against the migrations (entries `049`/`050` out of order). Regenerated here; a `--check` in CI would have failed. | Fixed |
| QA-011 | Critical | `POST /api/v1/stock` (also served at `/stock/adjustments`) validated a `companyId` in the body and handed it to `AdjustStockCommand`. A user of one tenant holding `inventory.adjust` could move **another tenant's stock** by sending that tenant's id. The `GET` on the same route already took the company from the token, so only the write was exposed. | Fixed |
| QA-012 | Critical | `POST /api/v1/purchase-orders` did the same with `companyId` **and** `requestedByUserId`: a caller could open a purchase order in another tenant and sign it with somebody else's user id. | Fixed |
| QA-013 | Critical | `GET /api/v1/stock/transfers` filtered by warehouse only, so naming another tenant's warehouse id returned **that tenant's transfers**. The create path signed the transfer with the body's `requestedByUserId`, falling back to a hardcoded `'user-1'`. | Fixed |
| QA-014 | — | Coverage, not a defect: a structural test now walks every tenant route and fails when an identity field is read from the request, when a record is signed with a literal user id, or when a write handler reaches no gate. Its ability to fail was proven by adding a deliberately bad route, watching it fail on both rules, and removing it. | Added |
| QA-010 | Low | `POST /api/v1/purchase-orders/:id/ocr` checks `purchasing.create` but never checks the purchase order belongs to the caller's company. Nothing is read or written today (the OCR is a stub), so the exposure is latent. | Documented |

Notes on findings that are **not** defects, so nobody re-opens them:

- `sync/pull` and `sync/push` appear only in a comment explaining why they were
  removed; no client calls them. Not a bug.
- `sync.conflicts.view` / `sync.conflicts.resolve` are defined in the catalogue
  but assigned to no system role, so after QA-001 only Owner and Company
  Administrator can resolve conflicts. That is a product decision for the owner,
  not something this audit changed.

## 4. Fixes and how each was verified

| ID | Change | Verification |
| --- | --- | --- |
| QA-001 | Gate the route with `sync.conflicts.resolve`, take the actor from the token, load the conflict first and answer 404 when it belongs to another company, 400 when it is already resolved | New `route.test.ts`: 5 cases — anonymous → 401 and nothing written; wrong permission → 403 with the permission code; other company → 404, no save, no replica write; own conflict → 200 and the audit entry names the token user, not the `x-actor-id` header; second resolution → 400 |
| QA-002 | Company from the token; a warehouse of another company answers 404 and is never saved | New `warehouses/[id]/route.test.ts`: other company → 404 and `save` not called; own → renamed; missing → 404 |
| QA-003 | New `serializeWarehouse()`; list, create and update return it | Same test file: `data.name` present, `_name` absent, on GET, POST and PATCH |
| QA-004 | Handle `section` and `thanks` in both the preview and the copy text, and make both switches exhaustive (`const unreachable: never`) so a future block kind is a type error instead of a silent omission | New `digital-receipt-blocks.test.ts`: section with lines and rows, thanks, and the blocks that already worked. `tsc` for ui-components and desktop now pass |
| QA-005 | Slice sends `{ winner, resolvedValue }` and types the conflict as the route returns it | New `syncSlice.test.ts`: drives the thunks through a real store and asserts the posted body, the merge value, and the field names |
| QA-006 | Same change as QA-004 | `npm run typecheck --workspace @apps/desktop` clean |
| QA-007 | `handleApiError` on both routes; `sync.status.view` and `sync.conflicts.view` enforced | Covered by the sync route test (401 envelope, 403 code) and the status route's shared handler |
| QA-011 | Company from the token; the body's `companyId` is accepted and ignored | New `stock/route.company.test.ts`: body naming `company-2` with a `company-1` token executes as `company-1`; body without a company works; empty reason is refused |
| QA-012 | Company and requester from the token | New `purchase-orders/route.company.test.ts`: body naming another company and another user executes as the token's company and user |
| QA-013 | The list is filtered to the token's company; the requester is the token's user | New `stock/transfers/route.tenant.test.ts`: another company's transfer is never returned; the transfer is signed by the caller even when the body names someone else |
| QA-008 | A shared fixture (`test-support/tenant-fixture.ts`) seeds exactly what those tests read — the tenant, the shared product with its variant and a stock movement, one product per mutating test, and the login tenant with a real scrypt hash. Mutating tests own their ids so they cannot fight over one product. Two expectations were wrong and were fixed: the create test sent a bare string where the route reads a localized name pair, and the stock test called a route that reads the company from the token with no session | Proven against a real database: `MONGODB_URI` set, whole apps suite **365 passed / 10 skipped** (the 10 are benchmark and schema-seam suites that skip by design), where before the same run had 19 skipped and 3 failing. Without a database the same files still skip cleanly: 8 passed, 9 skipped, no failures |
| QA-009 | Regenerated both catalogues: `node scripts/generate-audit-catalog.mjs` (35 codes, up to date) and `node scripts/desktop/generate-schema-manifest.mjs` (86 collections, 156 indexes) | Generator output committed |

Suite after the fixes: **307 files, 1878 passed, 20 skipped** (the 20 are QA-008's
database-gated tests plus two benchmark suites that skip by design). Typecheck
clean for backend, desktop and ui-components.

## 4b. The structural rule

Six of the seven route defects were the same mistake: a session value taken from
the request instead of the token. `apps/backend/src/app/api/tenant-identity.test.ts`
now enforces the rule over the whole tenant API tree:

1. no write handler reads `companyId` / `tenantId` / `requestedByUserId` /
   `createdByUserId` / `actorId` off the body, a parsed body or the query string;
2. no record is signed with a literal user id, and no actor falls back to one;
3. every write handler a route declares reaches a gate.

One route is allowlisted with its reason (`v1/products/route.ts`: its hit is a
guard that refuses a body company id disagreeing with the token). The test also
asserts it walked more than a hundred route files, so it cannot pass by finding
nothing, and the allowance table is checked for a written reason.

**The test was proven able to fail.** A deliberately bad route
(`v1/__probe/route.ts`, a POST with `companyId: body.companyId` and no gate) was
added, the suite failed on both `identity-from-request` and `ungated-write`
naming that file and line, and the route was removed; the suite then passed.
That is the difference between a guard and a green tick.

## 5. Coverage measured against docs/Testing.md

`docs/Testing.md` sets the bar; these are the measurements.

| Requirement (Testing.md) | Measured |
| --- | --- |
| §3 every endpoint in API.md has a contract test | 163 route handlers; 12 have a route-level test, and the 19 database-gated ones now run and pass against a real database (QA-008). Coverage is still far from "every endpoint in API.md" |
| §8 every permission code has a 403-without / 200-with test across all system roles | 156 codes; the 403 path is exercised for a handful (customers, inventory, sales, sync after this patch). No matrix-wide test exists |
| §8 audit tables reject UPDATE/DELETE | not verified here — needs a live database and the migration triggers |
| §4 ten critical E2E flows | 5 flows have simulation harnesses in `packages/infrastructure/sync`; the rest are not automated |

## 6. Files changed

- `apps/backend/src/app/api/v1/sync/conflicts/[id]/resolve/route.ts` — QA-001
- `apps/backend/src/app/api/v1/sync/conflicts/[id]/resolve/route.test.ts` — new, QA-001
- `apps/backend/src/app/api/v1/sync/conflicts/route.ts` — QA-007
- `apps/backend/src/app/api/v1/sync/status/route.ts` — QA-007
- `apps/backend/src/app/api/v1/warehouses/[id]/route.ts` — QA-002, QA-003
- `apps/backend/src/app/api/v1/warehouses/route.ts` — QA-003
- `apps/backend/src/app/api/v1/warehouses/serialize.ts` — new, QA-003
- `apps/backend/src/app/api/v1/warehouses/[id]/route.test.ts` — new, QA-002, QA-003
- `packages/ui-components/src/pos/DigitalReceiptModal.tsx` — QA-004, QA-006
- `packages/ui-components/src/pos/digital-receipt-blocks.test.ts` — new, QA-004
- `apps/desktop/src/lib/store/syncSlice.ts` — QA-005
- `apps/desktop/src/lib/store/syncSlice.test.ts` — new, QA-005
- `apps/backend/src/app/api/v1/stock/route.ts` — QA-011
- `apps/backend/src/app/api/v1/stock/route.company.test.ts` — new, QA-011
- `apps/backend/src/app/api/v1/purchase-orders/route.ts` — QA-012
- `apps/backend/src/app/api/v1/purchase-orders/purchases.schemas.ts` — QA-012
- `apps/backend/src/app/api/v1/purchase-orders/route.company.test.ts` — new, QA-012
- `apps/backend/src/app/api/v1/stock/transfers/route.ts` — QA-013
- `apps/backend/src/app/api/v1/stock/transfers/route.tenant.test.ts` — new, QA-013
- `apps/backend/src/app/api/tenant-identity.test.ts` — new, QA-014
- `apps/backend/src/test-support/tenant-fixture.ts` — new, QA-008
- `apps/backend/src/app/api/v1/products/route.test.ts`, `route.post.test.ts`, `[id]/route.test.ts`, `[id]/route.get.test.ts`, `[id]/stock/route.test.ts`, `[id]/variants/route.test.ts`, `[id]/archive/route.test.ts`, `[id]/barcode/route.test.ts`, `apps/backend/src/app/api/auth/login/route.test.ts` — QA-008
- `packages/infrastructure/desktop-provisioning/schema/expected-schema.json` — QA-009

## 7. Remaining risks

1. **Most of the API layer is still untested in practice.** QA-008's fixture
   turned the 19 gated tests on, and they pass, but 151 of the 163 handlers still
   have no route-level test, so a regression in a Mongo query outside the product
   and login paths ships silently.
2. **Permissions live in the token for 15 minutes.** Revoking a role or a
   permission takes effect at the next refresh, and a disabled user keeps a
   working access token until it expires. Device revocation is handled through
   the refresh path, so this is a deliberate trade-off, but it should be a
   written one.
3. **Nothing on screen was driven.** The desktop and Android shells, RTL layout,
   viewport behaviour and keyboard access are unverified in this audit.
4. **Printing was not driven.** The flow model is shared and now covered by a
   test at the block level, but no printer, PDF or paper was produced here.
5. **Two authorisation mechanisms coexist**: the `assert*Permission` helpers read
   codes from the token, while `rbac.requirePermission` reads roles from the
   database. Both are correct on their own; a route that uses neither is exactly
   how QA-001 happened. A lint rule or a test that every route imports a gate
   would close that hole structurally.

## 8. Quality assessment

The domain and application layers are in good shape: 1535 tests pass, the money
paths are integer-piasters with reconciliation tests, and the tenant rule (company
from the token) is written down and mostly followed. The weak layer is the edge
where those layers meet the network: of the four defects that could hurt a shop
today, three were at a route boundary — one unauthenticated write, one
cross-tenant write, one payload the client could not read — and the fourth was a
renderer that had quietly stopped drawing part of a document. The tests that
would have caught them are the ones that never run.

With this patch the four are closed and covered. The single change that would
raise confidence most is QA-008: make the database-gated route tests run and pass
against a seeded tenant.
