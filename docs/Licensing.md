# Licensing

A company sells under one license. The license carries the number, the issuing
authority, the validity window and a status, and it decides two things: whether
the company may sell at all, and what it is called.

## The contract

```ts
interface License {
  id: string;
  companyId: string;
  licenseNumber: string;      // `LIC-<year>-<8 chars>`, unique
  issuedBy: string;           // platform admin id, or the requester for a request
  issuedAt: string;           // ISO 8601
  validFrom: string;          // ISO 8601
  validTo: string;            // ISO 8601
  status: 'pending' | 'active' | 'suspended' | 'expired' | 'revoked';
  licenseName: string | null; // the tenant's display name once active
  pointsOfSaleLimit: number;  // int, >= 1
  allowMultiplePos: boolean;
  approvedAt: string | null;
  approvedBy: string | null;
  notes: string | null;
}
```

`status` in every response is the **derived** status. `expired` is never written
to storage: it is computed from `validTo` against the current time, so a license
expires on time with no scheduled job, on a server and on an offline device
alike. `suspended` and `revoked` outrank the calendar; a license whose
`validFrom` is still ahead reads `pending`.

Only `active` unlocks anything.

## Tenant side

### `POST /api/license/requests`

Creates a **pending** license from the company's own settings (its name becomes
the proposed `licenseName`). Body has nowhere to put a status, a number, a limit
or an approval field — those are platform-owned. Idempotent: a second request
while one is pending returns the pending license with `created: false`.

Request: `{ "notes": "optional" }`

```json
{
  "success": true,
  "data": {
    "created": true,
    "license": { "...": "License" }
  }
}
```

### `GET /api/license`

```json
{
  "success": true,
  "data": {
    "displayName": "Nady Market",
    "companyName": "Shireff Trading",
    "license": { "...": "License" },
    "offlineLicense": { "...": "OfflineLicenseFile, null unless active" }
  }
}
```

## Platform side

All platform routes require a platform-admin bearer token (separate realm) and
record the acting admin id as `approvedBy` / the audit actor.

| Method | Path | Body |
| --- | --- | --- |
| GET | `/api/platform-admin/licenses?status=&companyId=` | — |
| POST | `/api/platform-admin/licenses` | `{ companyId, licenseName, validFrom?, validTo?, pointsOfSaleLimit?, allowMultiplePos?, notes?, licenseNumber? }` |
| GET | `/api/platform-admin/licenses/:id` | — |
| POST | `/api/platform-admin/licenses/:id/approve` | `{ licenseName?, validFrom?, validTo?, pointsOfSaleLimit?, allowMultiplePos?, notes?, reason? }` |
| POST | `/api/platform-admin/licenses/:id/suspend` | `{ reason }` |
| POST | `/api/platform-admin/licenses/:id/revoke` | `{ reason }` |
| PATCH | `/api/platform-admin/licenses/:id` | `{ pointsOfSaleLimit?, allowMultiplePos?, validFrom?, validTo?, notes?, reason? }` |

- `POST /licenses` creates the license **directly as active**: no request, no
  approval step.
- `POST /licenses/:id/approve` is the master panel's approve action. Pending →
  active; a suspended license is reinstated the same way. The approved
  `licenseName` becomes the tenant's display name.
- `suspend` and `revoke` both require a reason; `revoke` is terminal.
- `PATCH` changes limits and validity; a revoked license is frozen.

Responses: `{ "success": true, "data": { "license": License } }` (list:
`{ "licenses": License[] }`).

`GET /api/platform-admin/accounts` and `/accounts/:companyId` now also return
`displayName` and `license` alongside the subscription, so the panel can show the
licensed name without a second call.

## Error codes

| Code | Status | Meaning |
| --- | --- | --- |
| `LICENSE_NOT_FOUND` | 404 | No license with that id |
| `LICENSE_ALREADY_ACTIVE` | 409 | The company already has an active license |
| `LICENSE_ALREADY_REVOKED` | 409 | A revoked license cannot change |
| `LICENSE_INVALID_TRANSITION` | 409 | e.g. suspending a pending license |
| `LICENSE_INVALID_TERMS` | 400/409 | Bad dates, bad limit, number already used |
| `LICENSE_NOT_ACTIVE` | 403 | Selling (or registering) without an active license |
| `LICENSE_POS_LIMIT_EXCEEDED` | 403 | Over `pointsOfSaleLimit` |
| `LICENSE_MULTIPLE_POS_NOT_ALLOWED` | 403 | Second terminal on a single-POS license |
| `LICENSE_COMPANY_SETTINGS_MISSING` | 404 | No company record to build from |

Envelope: `{ "success": false, "error": { "code", "message", "requestId" } }`,
Arabic by default, `Accept-Language: en` for English.

## Enforcement

- **Selling** — `POST /api/v1/orders` refuses with `LICENSE_NOT_ACTIVE` unless the
  license is active.
- **POS registration** — `POST /api/devices/register` checks the limit before the
  device row is written: over `pointsOfSaleLimit`, or a second terminal when
  `allowMultiplePos` is false, is refused with `LICENSE_POS_LIMIT_EXCEEDED` /
  `LICENSE_MULTIPLE_POS_NOT_ALLOWED`. Re-registering an existing terminal never
  consumes a seat. A company with no license at all is refused.

## Offline use

`GET /api/license` returns `offlineLicense` when the license is active: an
Ed25519-signed snapshot of the license (`{ algorithm, keyId, payload, signature }`).
The device stores it and, with no network, verifies the signature against the
platform's public key and derives the status from `payload.validTo` and its own
clock. Editing `validTo` in the local file breaks the signature instead of
extending the license. Verification fails closed: an unverifiable or tampered file
never permits selling.

Key material is the platform's: `LICENSE_SIGNING_PRIVATE_KEY` (base64 PKCS#8) and
`LICENSE_PUBLIC_KEY` (base64 raw 32-byte). Both unset means the development key
pair, which makes a local install work out of the box and proves nothing in
production. No paid KYC, no paid API, no per-call SDK: Node's built-in `crypto`.

## The name

`resolveDisplayName` (shared kernel) is the only place that decides what a tenant
is called: the license name once the license is active, otherwise the company's
own name. The API resolves it through `getTenantDisplayName`; the UI resolves it
through `useTenantDisplayName()` from `TenantBrandProvider`. The header, the
receipt and the report all read that one hook, so a screen added later inherits
the rule instead of having to remember it.
