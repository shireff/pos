# Tenant_Isolation.md — the client link, the three roles, and the master contract

**Depends on:** Security.md §4 and §11, Permission_Matrix.md, Architecture.md §3.1, API.md §2.2
**Feeds into:** the master panel's add-client screen, the tenant admin screens, the licensing lane's offline licence
**Governing rule:** a tenant is a slug, and nothing else. The slug is the left-most label of the client's web link, the identifier a desktop or offline install is licensed for, and the value every token carries. There is no second notion of "tenant" in the system.

## 1. One identifier

| Where | What it is |
|---|---|
| `companies.slug` | The tenant. Unique across the platform, 3–32 characters, lowercase letters, digits and single hyphens, never a reserved label (`admin`, `api`, `www`, `pos`, …). |
| The web link | `<slug>.<TENANT_BASE_DOMAIN>`, derived from the slug at read time. Never stored beside it. |
| The offline licence | `payload.tenantSlug` in the signed Ed25519 file. The install names its tenant with it on every request. |
| The token | `tenantSlug` claim, alongside `companyId`. Required: a token without one is not a tenant token. |

`TenantSlug` (packages/domain/identity) is the only place the format rules live. `Company.create` refuses a slug that does not parse, so a tenant whose link would not resolve cannot be created.

## 2. How isolation is enforced

1. **Resolve.** The tenant comes from the request: the left-most host label on a client link, or `X-Tenant-Slug` for a desktop/offline install. The link wins over the header, so a caller cannot override the link it arrived on.
2. **Match.** `getAuthContext` compares the resolved tenant with the token's `tenantSlug` and refuses a mismatch (`TENANT_MISMATCH`, 403) before any handler reads a company id.
3. **Scope.** Every query is filtered by the company id the token carries, which was minted from the resolved tenant. A tenant id in a body or a query string is never used — `?companyId=` is ignored, and a body that names a different tenant is refused.

What this buys: identical credentials on two clients cannot cross. Same email, same password, different link, different token, refused. The password is not the boundary; the link is.

What it deliberately does not do: a request on a bare API host (no tenant label, no header) has no second opinion to compare the token against, so the token's own tenant stands. That is not a cross-tenant read — the scope is still the token's tenant — and it is why the apex domain serves the master console rather than tenant routes.

## 3. The three roles

Expressed as permission codes in Permission_Matrix.md, not as role checks in screens.

| Role | Matrix name | Holds |
|---|---|---|
| Cashier | `Cashier` | sell, take returns, open/close a shift, add and edit items, build the menu's sub-groups, take payment |
| Admin | `Company Administrator` | everything a Cashier holds, plus the back office: users, catalog structure, purchasing, reports, settings |
| Owner | `Owner` | everything inside that one tenant, including its users, its passwords and its receipt settings |

Invariants held by tests (`packages/shared-kernel/src/tenant-roles.test.ts`): Admin ⊇ Cashier, Owner ⊇ Admin, and no tenant role holds a `platform.*` code. Owner is built from `TENANT_PERMISSION_CODES`, not from the whole catalog — it used to include the platform codes, which is exactly the escalation the realm split exists to prevent.

Ceilings: a role may never hold a permission the person composing it does not hold, and never a platform code. That makes "a role above Owner" impossible to express rather than merely discouraged.

## 4. Master panel contract

Everything below is the platform-admin realm (`Authorization: Bearer <platform-admin token>`). A tenant token is refused.

### 4.1 Add a client

`POST /api/platform-admin/accounts`

```json
{
  "name": "Abu Tarek Market",
  "slug": "abu-tarek",
  "businessType": "grocery",
  "defaultCurrency": "EGP",
  "defaultLanguage": "ar",
  "timezone": "Africa/Cairo",
  "branchName": "Main Branch",
  "owner": {
    "name": "Tarek",
    "email": "tarek@example.com",
    "phone": "+201000000000",
    "password": "the password the master sets for this client"
  }
}
```

Only `name`, `slug`, `owner.name`, `owner.email` and `owner.password` are required. `slug` is required on purpose: the master chooses the link, and the platform refuses a duplicate rather than inventing one. The password is hashed with scrypt and never stored in the clear, echoed back, logged or audited.

`201 Created`

```json
{
  "success": true,
  "data": {
    "tenant": {
      "companyId": "0193…",
      "slug": "abu-tarek",
      "link": "https://abu-tarek.retail.example.com",
      "name": "Abu Tarek Market",
      "businessType": "grocery",
      "defaultCurrency": "EGP",
      "defaultLanguage": "ar",
      "timezone": "Africa/Cairo",
      "createdAt": "2026-12-12T09:00:00.000Z"
    },
    "owner": {
      "userId": "0193…",
      "name": "Tarek",
      "email": "tarek@example.com",
      "signInAt": "https://abu-tarek.retail.example.com"
    },
    "branch": { "branchId": "0193…", "name": "Main Branch" },
    "roles": [
      { "roleId": "0193…", "name": "Cashier", "key": "cashier", "permissionCount": 12 },
      { "roleId": "0193…", "name": "Company Administrator", "key": "admin", "permissionCount": 30 },
      { "roleId": "0193…", "name": "Owner", "key": "owner", "permissionCount": 120 }
    ]
  }
}
```

`link` is built from `TENANT_BASE_DOMAIN`. When that is unset the link reads `https://<slug>.<tenant-domain>` — the panel shows it as a placeholder to be filled by the deployment rather than guessing a domain.

Failures:

| Status | Code | Meaning |
|---|---|---|
| 409 | `TENANT_SLUG_TAKEN` | another client already has that link |
| 400 | `INVALID_TENANT_SLUG` | the slug breaks a format rule (too short/long, bad characters, reserved label) |
| 400 | `VALIDATION_ERROR` | missing name, invalid owner email, or a password under 8 characters |
| 401 | `TENANT_TOKEN_ON_PLATFORM_ROUTE` | a tenant session was used |

The creation is recorded as `account_created` in `platform_admin_actions`.

### 4.2 List clients

`GET /api/platform-admin/accounts` — each account carries `slug` and `link` beside the existing fields.

### 4.3 One client, read live

`GET /api/platform-admin/accounts/:companyId` — adds to the existing account shape:

```json
{
  "slug": "abu-tarek",
  "link": "https://abu-tarek.retail.example.com",
  "receiptSettings": {
    "fontFamily": "A",
    "fontSize": 1,
    "updatedAt": "2026-12-12T09:30:00.000Z",
    "updatedByUserId": "0193…"
  }
}
```

`receiptSettings` is read from the tenant's own `receipt_settings` row on every request. There is no platform-side copy and no synchronisation job: an Owner's change is in the next response by construction.

## 5. Tenant API (inside one client)

All of these take the tenant's own token and are scoped from it.

| Endpoint | Permission |
|---|---|
| `GET /api/v1/users` | `users.view` |
| `POST /api/v1/users` | `users.create` + `roles.assign` |
| `PATCH /api/v1/users/:id` | `users.edit` |
| `POST /api/v1/users/:id/password` | `users.reset_password` (Owner by default) |
| `GET /api/v1/roles` | `roles.view` — roles plus the assignable code catalog |
| `POST /api/v1/roles` | `roles.create_custom` + `security.roles.manage` |
| `PATCH /api/v1/roles/:id` | `roles.edit` — custom roles only; a system role is the tenant's baseline |
| `GET /api/v1/settings/receipt` | any signed-in user (the till prints) |
| `PUT /api/v1/settings/receipt` | `settings.receipt.edit` (Owner) |

A role id or user id from another tenant resolves to nothing here, because every lookup is filtered by the caller's company.

## 6. Receipt font and size

`ReceiptSettings` (packages/domain/identity): `fontFamily` `A`|`B` (ESC/POS face) and `fontSize` `1`–`3` (character height multiplier; width stays 1 so narrow paper does not wrap every line). The print service applies them as `ESC !` and `GS !` before any text; `ReceiptPayload.format` carries them from the client.

One row per tenant in `receipt_settings`. The tenant reads it, the print service applies it, the master reads the same row.

## 7. Known gaps

- The two permission storage shapes (`roles.permission_ids` and `role_permissions`) are both written so neither reader sees a different grant. That is duplication with a drift risk and is a separate change.
- `MongoTenantProvisioning` writes both shapes; collapsing them must also migrate existing tenants.
- A tenant created before migration 029 is given a slug by that migration's backfill; those links were never chosen by anyone and should be reviewed in the master console.
- The role builder has an API and no screen yet.
