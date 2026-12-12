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

## How a shop actually gets licensed

1. The shop opens **License** in its settings and sends a request. The license is
   `pending`, it sells nothing, and the screen says so in words: waiting on
   approval, nothing to do. That is a different thing from broken, and it must
   look different.
2. He approves it in the master panel. Approval is a single conditional write, so
   a double click cannot approve twice, and it writes one audit entry.
3. The till picks it up by itself. While the license is pending the app re-reads
   `GET /api/license` every minute and whenever the network returns; on approval
   the signed file arrives, is stored, and from then on the device verifies it
   offline against its own clock until `validTo`. Nobody at the shop presses
   anything, and the till is not left unusable waiting for someone to notice.
4. A shop that has never had internet, or lost it at the wrong moment, is covered
   by the installed signed file (`provision --license`, or `install-license`).
   That is the fallback, not the default.

## Did the shop pick it up?

The master panel can tell the difference between "I approved it" and "the shop can
sell". Platform license responses carry:

```json
"delivery": {
  "lastFetchedAt": "2026-12-12T09:14:03.000Z",
  "deliveredFingerprint": "9f2c…",
  "matchesApproved": true,
  "lastDeviceId": "device-1"
}
```

`matchesApproved` compares the fingerprint of the license the client last fetched
with the license as it stands now — the content, not the signed bytes, so
re-signing the same license does not look like a new one. `false` with a
`lastFetchedAt` means the shop holds an older copy and will pick the new one up on
its next fetch. `null` `lastFetchedAt` means it has never fetched.

## Renewal needs nobody at the shop

When the license row moves on — a later `validTo`, a new name, new limits — the API
re-signs the file and replaces the installed copy before serving it, so the device
picks up the fresh one on its next read. If the data folder cannot be written the
API still serves a verified file rather than failing. When the license stops being
active (suspended, revoked, expired) the installed file is removed and no offline
file is served, so a taken-away license stops working offline too; the device
drops its stored copy the next time it can reach the API.

## Development

`npm run seed` seeds an active license for the demo company, so a fresh database
sells from the first minute instead of every developer hand-issuing one. It is a
seed, not a fallback: production code never invents a license.
