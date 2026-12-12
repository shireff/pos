# ZATCA e-invoicing (Fatoora)

The Saudi Zakat, Tax and Customs Authority's e-invoicing platform, integrated as a
**per-tenant option the platform enables and a tenant configures**. A tenant with
it enabled prints the QR of every signed invoice and submits invoices to Fatoora; a
tenant without it is untouched.

Everything in this document was decided against a published ZATCA document, not
from memory. The versions are named in §9 because a future reader has to be able
to defend each decision.

## 0. The unit is the branch

The switch is per tenant; the **chain is per branch**, and that decides the data
model. The invoice counter value (ICV) and the previous-invoice hash form a
sequence that has to be monotonic, and two branches sharing one sequence collide
the moment either is offline — which, for this product, is the normal state
rather than the exception. So each branch has its own sequence, its own
certificate and its own previous hash, and a branch that loses connectivity
cannot corrupt another's chain.

**Gaps in the sequence are expected and allowed.** More than one till submits
against one branch's chain, so numbers are handed out and some are never used: a
sale voided before it was recorded, a terminal that took a number and died.
ZATCA tolerates a gap; what it does not tolerate is a repeat or a step backwards.
So the rule is *monotonic*, not *gapless*, and nothing in this implementation
tries to enforce gaplessness. A reader who assumes otherwise will try to close
the gaps and will break the next invoice.

## 1. The shape of the feature

| Layer | Where | What it owns |
| --- | --- | --- |
| Domain | `packages/domain/e-invoicing` | The invoice tree, the hash transform, the QR payload, the submission rules, verification. No I/O, no `node:crypto`. |
| Crypto + transport | `packages/infrastructure/e-invoicing` | `node:crypto` signing (secp256k1), certificate description, the Fatoora HTTP client. |
| QR symbol | `packages/shared-kernel/src/qr` | The one QR encoder in the repository. Printing draws it; e-invoicing does not own a copy. |
| Paper | `packages/infrastructure/printing` | The `qr` block in the document flow, drawn on thermal, PDF and HTML. |
| Console + API | `apps/backend` | The platform toggle, the tenant's settings and onboarding, submission, the send-unsent action. |

**The QR is required on the paper, and it is built only from a signed document.**
Where an invoice exists and is signed, an enabled tenant prints its code on both
the 80mm receipt and the A4/A5 sheet: the Security Features Implementation
Standards (v1.2, chapter 4 §4.1) says it is "mandatory to generate and print QR
code" for electronic tax invoices, with no qualification by document type, and
Table 3 there makes tags 1-5 enforceable from 4 December 2021 and tags 6-8 from
1 January 2023.

What that means in practice, and this corrects an earlier version of this
document:

- The payload is built **after** the invoice is hashed and stamped, because tags
  6 and 7 are the hash and its signature. There is no code to print before there
  is something signed to encode.
- A branch with the integration enabled but no certificate, or no submission
  configured, therefore has **no QR to print**. It prints the invoice without a
  code and the submission queue shows the invoice as unsent. An unsigned
  five-tag code is not a Phase 2 code: it would read as a valid ZATCA code to a
  scanning app while carrying no hash, no stamp and no proof the document exists
  on Fatoora's side.
- Standard invoices carry tags 1-8; simplified invoices and their associated
  notes carry 1-9, because tag 9 is the CA's signature on the stamping key and
  ZATCA defines it for simplified documents only.

## 2. The platform toggle (contract for the master panel lane)

The flag is platform-owned. A tenant can read it and configure everything else,
but cannot set it: the integration carries a cost the platform carries. The API
refuses a tenant attempt with `EINVOICING_NOT_TENANT_CONTROLLED` rather than
silently ignoring the field.

### Enable or disable for one branch

`POST /api/platform-admin/companies/:companyId/branches/:branchId/e-invoicing`
Platform-admin bearer token. Records the acting admin as `enabledBy`.

Request:

```json
{ "enabled": true, "environment": "simulation", "note": "approved on the call" }
```

- `enabled` (boolean, required) — the switch.
- `environment` (`"simulation" | "production"`, optional, default `simulation`) —
  which Fatoora environment this tenant onboards to. A tenant starts in
  simulation; production is a separate, deliberate change.
- `note` (string, optional) — free text kept on the audit entry.

Response `200`:

```json
{
  "success": true,
  "data": {
    "companyId": "cmp_123",
    "branchId": "br_9",
    "enabled": true,
    "environment": "simulation",
    "enabledAt": "2026-12-12T10:00:00.000Z",
    "enabledBy": "admin_42",
    "updatedAt": "2026-12-12T10:00:00.000Z"
  }
}
```

### Read it for one branch

`GET /api/platform-admin/companies/:companyId/branches/:branchId/e-invoicing`
returns the same `data` object, with `enabled: false` and `null` timestamps when
the branch has never had the integration.

### Every branch of one client, with its onboarding state

`GET /api/platform-admin/companies/:companyId/e-invoicing/branches`

Onboarding is per branch, so the master panel needs a list rather than one flag:
a client whose second branch never finished onboarding is a client whose second
branch cannot submit, and that has to be visible before an inspector finds it.

```json
{
  "success": true,
  "data": {
    "branches": [
      {
        "branchId": "br_9",
        "branchName": "Al Olaya",
        "enabled": true,
        "environment": "simulation",
        "onboarding": "production-issued",
        "live": true,
        "lastInvoiceCounter": 412,
        "pendingInvoices": 3,
        "rejectedInvoices": 0
      },
      {
        "branchId": "br_10",
        "branchName": "Malaz",
        "enabled": true,
        "environment": "simulation",
        "onboarding": "csr-generated",
        "live": false,
        "lastInvoiceCounter": 0,
        "pendingInvoices": 0,
        "rejectedInvoices": 0
      }
    ]
  }
}
```

`onboarding` is one of `not-started`, `csr-generated`, `compliance-issued`,
`compliance-checked`, `production-issued`.

### Errors

| Code | Status | Meaning |
| --- | --- | --- |
| `EINVOICING_COMPANY_NOT_FOUND` | 404 | No such company |
| `EINVOICING_INVALID_ENVIRONMENT` | 400 | Environment is not `simulation` or `production` |
| `EINVOICING_NOT_TENANT_CONTROLLED` | 403 | A tenant token tried to change `enabled` |
| `EINVOICING_NOT_ENABLED` | 403 | A tenant called an e-invoicing route the platform has not enabled |

Envelope: `{ "success": false, "error": { "code", "message", "requestId" } }`, the
same shape the licensing routes use.

## 3. The tenant's own API

All routes below answer `EINVOICING_NOT_ENABLED` unless the platform has enabled
the integration for the caller's company. The owner (and only the owner) sees the
settings panel; the submission status list and the send-unsent action are open to
every user of the tenant, because a cashier is who notices an invoice stuck.

Every route is scoped to a branch: `?branchId=` on reads, `{ "branchId": … }` in
bodies.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/v1/e-invoicing/settings?branchId=` | The branch's configuration and onboarding state |
| PUT | `/api/v1/e-invoicing/settings` | Company data: VAT number, name, branch, national address |
| POST | `/api/v1/e-invoicing/onboarding/csr` | Generate the key pair and the CSR |
| POST | `/api/v1/e-invoicing/onboarding/compliance-csid` | Exchange the CSR and the OTP for a compliance certificate |
| POST | `/api/v1/e-invoicing/onboarding/compliance-check` | Run ZATCA's compliance checks against a sample invoice |
| POST | `/api/v1/e-invoicing/onboarding/production-csid` | Exchange the compliance certificate for the production one |
| GET | `/api/v1/e-invoicing/invoices?branchId=&state=` | Every invoice and where it stands |
| POST | `/api/v1/e-invoicing/invoices/:id/submit` | Submit one invoice now |
| POST | `/api/v1/e-invoicing/send-unsent` | Send everything still unsent for that branch |

Onboarding is **resumable**: each step checks the one before it and stores the new
state, so a branch that generated a CSR and stopped can come back with the OTP
tomorrow and continue. Nothing is reissued to continue, and a branch that changes
its VAT number is sent back to `not-started`, because the certificate carries the
VAT number in its subject and would no longer match the seller printed on the
invoice.

`POST /api/v1/e-invoicing/send-unsent` is the button every user gets. Its answer
distinguishes "sent some" from "there was nothing to send":

```json
{ "success": true, "data": { "attempted": 3, "sent": 2, "rejected": 1, "stillQueued": 0, "alreadySent": false } }
```

```json
{ "success": true, "data": { "attempted": 0, "sent": 0, "rejected": 0, "stillQueued": 0, "alreadySent": true } }
```

`alreadySent: true` is the "everything is already sent" case, and the UI says so
rather than retrying.

Company data (`PUT /api/v1/e-invoicing/settings`):

```json
{
  "vatNumber": "310975123400003",
  "companyName": "Nady Market",
  "branchName": "Al Olaya",
  "nationalAddress": {
    "buildingNumber": "1234",
    "streetName": "King Fahd Road",
    "district": "Al Olaya",
    "city": "Riyadh",
    "postalCode": "12211",
    "additionalNumber": "5678",
    "countryCode": "SA"
  }
}
```

The VAT number is validated on write (15 digits, starts with 3, ends with 3). A
number that fails is refused here, not at Fatoora after a sale.

## 4. The invoice

UBL 2.1, built as a tree in the schema's own element order
(`packages/domain/e-invoicing/src/ubl.ts`), because the schema's `sequence` groups
reject a document whose children are out of order.

| Field | Value |
| --- | --- |
| `cbc:ProfileID` | `reporting:1.0` for a simplified invoice, `clearance:1.0` for a standard one |
| `cbc:InvoiceTypeCode` | `388`, with `name="0200000"` (simplified) or `name="0100000"` (standard) |
| `cac:AdditionalDocumentReference` `ICV` | Invoice counter value, strictly increasing per EGS unit |
| `cac:AdditionalDocumentReference` `PIH` | Base64 SHA-256 of the previous invoice from this unit |
| `cac:AdditionalDocumentReference` `QR` | The Base64 TLV payload |
| `ext:UBLExtensions` | The XAdES signature block |

Totals are checked before the document is returned: lines sum to the tax-exclusive
total, line VAT sums to the tax total, the inclusive total is the two added, and
the payable amount equals it (BR-CO-13 to BR-CO-16). A sale that does not add up
throws in the domain instead of becoming an invoice ZATCA rejects.

**The first PIH.** For an EGS unit's first invoice the value is
`X+zrZv/IbzjZUnhsbWlsecLbwjndTpG0ZynXOif7V+k=`, the Base64 of the raw SHA-256 of
`"0"`. ZATCA's own sample invoices use the Base64 of the *hex* digest instead
(`NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==`);
ZATCA confirmed on its developer forum in January 2025 that the raw-digest form is
correct and that both have been accepted. This implementation uses the confirmed
form.

## 5. The hash, the stamp and the QR

### 5.1 The hash

1. Remove `ext:UBLExtensions`, any `cac:Signature`, and the
   `cac:AdditionalDocumentReference` whose `cbc:ID` is `QR`.
2. Canonicalise the rest with XML C14N 1.1.
3. SHA-256, Base64.

Step 1 is why the QR is excluded from the signature: ZATCA replaces it during
clearance, and the stamp must survive that.

The canonicaliser in `src/xml.ts` was checked byte for byte against an independent
implementation (Python `lxml`, C14N with the same three removals) on a signed
invoice; the two produce identical bytes and therefore identical hashes. Two
details it gets right, both found by that comparison rather than by reasoning: a
namespace declaration is written where it is declared even when the stripped
subtree no longer uses it, and a subtree is canonicalised with every namespace
that was in scope above it.

### 5.2 The stamp

ECDSA over **secp256k1** with SHA-256, XAdES enveloped (`B-B` level), with the
certificate chain in `ds:KeyInfo/ds:X509Data` up to the trust anchor.

| Element | Value |
| --- | --- |
| `ds:CanonicalizationMethod` | `http://www.w3.org/2006/12/xml-c14n11` |
| `ds:SignatureMethod` | `http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256` |
| Reference 1 | `Id="invoiceSignedData"`, `URI=""`, three XPath transforms (drop `UBLExtensions`, drop `cac:Signature`, drop the `QR` reference) then C14N 1.1, digest = the invoice hash |
| Reference 2 | `URI="#xadesSignedProperties"`, digest over the signed properties |
| `ds:SignatureValue` | Base64 **DER** signature |

Two encodings are needed and they are not interchangeable: the XML signature
carries DER, the QR carries IEEE P1363 (`r‖s`, 64 bytes).

**The signed-properties digest quirk.** ZATCA's sample invoices carry the Base64
of the *hex* SHA-256 of the canonicalised `SignedProperties` — 88 characters
where the invoice digest is 44. This implementation matches the sample, because a
validator that recomputes it expects that form.

The signature is over **the exact bytes that are submitted**: `verifyInvoice`
re-reads the stored XML, recomputes the hash, checks it against the digest inside
the signature, verifies the signature value against the certificate in the
document, and checks the QR against the same hash. Editing an amount in a stored
invoice fails that check, and a test proves it.

### 5.3 The QR

TLV, one tag byte, one length byte (**UTF-8 byte count, not characters**), then
the value. Then Base64. The whole payload must stay inside 700 characters.

| Tag | Field | Present |
| --- | --- | --- |
| 1 | Seller name | always |
| 2 | VAT number | always |
| 3 | Issue timestamp, ISO 8601 | always |
| 4 | Total with VAT | always |
| 5 | VAT total (BT-110) | always |
| 6 | Invoice hash | once stamped |
| 7 | ECDSA signature of the hash | once stamped |
| 8 | ECDSA public key | once stamped |
| 9 | CA's signature on the stamp | simplified invoices only |

The Arabic name is the trap: `سوق ندى` is 7 characters and 13 bytes, so its length
byte is 13. Using the character count shifts every later field and the code reads
as different fields with no error anywhere. A test pins the payload byte for byte for exactly that reason.

**Where the ZATCA documents disagree.** The Security Features standard says tag 6
is 32 raw bytes and tag 7 is a raw signature; the Technical Guideline's published
nine-tag sample encodes tags 6, 7 and 8 as Base64 *text* and tag 9 as raw DER.
This implementation follows the published sample, because that is what ZATCA's own
SDK emits and what the ZATCA app has been tested against. If a future spec
revision makes the literal reading mandatory, `encodeTlv` in `src/qr.ts` is the
single place that changes.

Tag 9 is left off a standard invoice: ZATCA stamps those itself during clearance.

## 6. Submission: offline first

A sale completes and prints with no network. Submission is a queue, never in the
path of the sale.

- Every invoice is written locally with state `queued`, its ICV and its PIH, and
  the signed XML it will send.
- The drain attempts what is due, in ICV order. Backoff is 1, 2, 4, 8, 15, 30
  minutes then hourly — bounded, so an outage does not become a request storm.
- `sent` and `rejected` are terminal. A rejection keeps ZATCA's own error codes
  and messages and is shown to the shop; it is never retried in a loop.
- A 401/403/429/5xx keeps the invoice `queued` with the reason: credentials,
  throttling and outages are not the invoice's fault.

States a shop can see: `queued`, `submitting`, `sent`, `rejected` (with the
reason). The list is what makes a rejected invoice visible rather than silently
retried forever.

**Clearance versus reporting.** A standard invoice (B2B) is *cleared* before it
reaches the buyer, so it must be accepted at issue time. A simplified invoice
(B2C) is *reported* within 24 hours and is valid the moment the shop stamps it.
A POS sells to consumers, so its sales are simplified; a shop billing a company
issues a standard one. The endpoint follows the document type, not a setting.

## 7. Onboarding

1. The owner enters the company data in the settings panel (§3).
2. `POST /onboarding/csr` generates a secp256k1 key pair (stored locally, never
   exported) and a PKCS#10 CSR.
3. The owner generates an OTP in the Fatoora portal (valid one hour) and enters it.
4. `POST /onboarding/compliance-csid` exchanges CSR + OTP for a compliance
   certificate and its secret.
5. `POST /onboarding/compliance-check` runs ZATCA's compliance checks against a
   generated sample invoice.
6. `POST /onboarding/production-csid` exchanges the compliance certificate for the
   production one.
7. Simulation is used first: the tenant's `environment` stays `simulation` until
   the platform moves it, so a shop cannot go live by accident.

### The CSR

| RDN | Value |
| --- | --- |
| `C` | `SA` |
| `O` | The taxpayer's name |
| `OU` | The branch name |
| `CN` | The asset tracking number the taxpayer gives the unit |

`subjectAltName` (directory name) carries the EGS identity and the address:

| Name | OID | Value |
| --- | --- | --- |
| `SN` | 2.5.4.5 | `1-<solution>\|2-<model>\|3-<serial>` |
| `UID` | 0.9.2342.19200300.100.1.1 | The 15-digit VAT number |
| `title` | 2.5.4.12 | `1100` — the TSCZ flags: tax invoice and simplified both supported |
| `registeredAddress` | 2.5.4.26 | The national address |
| `businessCategory` | 2.5.4.15 | The taxpayer's industry |

Extensions: `certificateTemplateName` (1.3.6.1.4.1.311.20.2) as a PrintableString,
`ZATCA-Code-Signing` in production and `PREZATCA-Code-Signing` in simulation;
`basicConstraints` `CA:FALSE`; `keyUsage` digitalSignature, nonRepudiation,
keyEncipherment. The CSR is signed with the private key as proof of possession.

### The endpoints

| Purpose | Production | Simulation |
| --- | --- | --- |
| Compliance CSID | `/e-invoicing/core/compliance` | `/e-invoicing/simulation/compliance` |
| Compliance checks | `/e-invoicing/core/compliance/invoices` | `/e-invoicing/simulation/compliance/invoices` |
| Production CSID | `/e-invoicing/core/production/csids` | `/e-invoicing/simulation/production/csids` |
| Reporting (simplified) | `/e-invoicing/core/invoices/reporting/single` | `/e-invoicing/simulation/invoices/reporting/single` |
| Clearance (standard) | `/e-invoicing/core/invoices/clearance/single` | `/e-invoicing/simulation/invoices/clearance/single` |

Host `gw-fatoora.zatca.gov.sa`. Every call sends `Accept-Version: V2`. The
compliance call sends the OTP in an `OTP` header; every later call authenticates
with HTTP Basic, the `binarySecurityToken` as the username and the `secret` as the
password. Submission bodies are `{ invoiceHash, uuid, invoice }` where `invoice`
is Base64 of the signed XML.

## 8. Deliberately not done

- **The routes and the sale hook are not built yet.** The use cases they call
  exist and are tested (`packages/application/e-invoicing`), and the contracts are
  in §2 and §3, but `apps/backend` has no `/api/v1/e-invoicing` route and the sale
  path does not call `RecordInvoiceForSale` yet.
- **No owner settings screen.** The master panel lane is landing the three-layer
  settings system that owns the enable flag, and the tenant configure screens will
  hang off it rather than duplicating it.

- **No PDF/A-3 hybrid.** ZATCA accepts XML; a PDF/A-3 with the XML embedded is an
  alternative representation, not a requirement. The PDF this product prints is
  for the customer, and the XML is what is submitted.
- **No CRL/OCSP check before stamping.** The standard expects it before a
  certificate is used. This implementation relies on the certificate's validity
  window and on ZATCA rejecting a revoked certificate at submission.
- **No credit or debit notes yet.** The builder accepts a `billingReference`, but
  no route issues a note from a return.
- **No second EGS unit per till.** One EGS unit per branch, shared by that
  branch's tills. Per-till units would remove the counter contention entirely,
  but they multiply certificates and onboarding again, and the branch-level
  sequence with tolerated gaps is what ZATCA's own guidance describes.
- **The settings panel is not built yet**, by agreement with the master panel
  lane: it owns the settings system the enable flag will live in.

## 9. What this was built against

| Document | Version / date | Used for |
| --- | --- | --- |
| Security Features Implementation Standards (`20230519_ZATCA_Electronic_Invoice_Security_Features_Implementation_Standards_vF.pdf`) | v1.2, 2023-05-19 | Hash transform, XAdES profile, QR TLV structure, CSR profile |
| Electronic Invoice XML Implementation Standard (`20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_vF.pdf`) | v1.2, 2023-05-19 | UBL structure, invoice type codes, validation rules BR-CO/BR-KSA |
| Fatoora Portal User Manual (English) | v3, May 2023 | The five endpoints, the simulation and core base paths |
| Developer Portal Manual | v3, Nov 2022 | Request and response shapes, `Accept-Version: V2`, secp256k1 per the SDK note, the P1363 signature note |
| E-invoicing Detailed Technical Guidelines | v2, Nov 2022 | Clearance versus reporting, the nine-tag QR sample |

Two places where the documents disagree, and the reading taken:

1. **The curve.** The Security standard's certificate profile table says
   `SubjectPublicKeyInfo ... Key length: P-256`. The Developer Portal manual says
   the SDK runs on secp256k1 "as per ZATCA security regulations". secp256k1 is
   what ZATCA's own tooling uses and what was implemented.
2. **QR tag byte formats**, as recorded in §5.3.

A third, smaller one: the QR's tag 3 timestamp is the invoice's local (Riyadh)
date and time with a trailing `Z`, which is what ZATCA's own samples carry, rather
than a UTC instant converted from it.

## 10. The compliance invoice, and the six checks

ZATCA issues a production certificate only after a unit passes its compliance
checks. Those checks run against a document, so the document has to be built by
the same code a sale goes through: `complianceInvoiceInput` feeds
`buildSignedInvoice`, exactly as `RecordInvoiceForSale` does.

### 10.1 What ZATCA actually requires here

The Detailed Technical Guidelines v2, §3.3.4: for an EGS unit whose CSR declares
the simplified invoice type (`0100`), the unit must submit **three** documents —
a simplified tax invoice, a simplified debit note and a simplified credit note.
For `1000`, the three standard equivalents. This codebase declares `1100` (both),
so the full pass is six documents. The builder today produces the tax invoice and
the two note types are not implemented: they are the next piece of work, and
until they exist a compliance run cannot be complete for any unit.

### 10.2 The six checks, and what can be proved locally

ZATCA does not publish one numbered list of six. The rules are spread across the
XML Implementation Standard, the Security Features Implementation Standards and
the Detailed Technical Guidelines. The decomposition below is ours; every line
names the document its rule comes from, and says how much of it this machine can
decide without ZATCA.

| # | Check | Source | Locally provable |
|---|-------|--------|------------------|
| 1 | XML well-formedness and UBL 2.1 structure | XML Implementation Standard v1.2 §4, step 1 | Partial: parses, is a UBL Invoice, has every mandatory element. The XSDs are not vendored, so schema validity is not proved. |
| 2 | Content rules: EN 16931 subset and KSA business rules | XML Implementation Standard v1.2 §4, step 2; rules BR-KSA-06/-27/-33/-40/-60 and BR-CO-15 | Partial: the rules this codebase implements. ZATCA's schematron is not run, so the remaining KSA rules are unchecked. |
| 3 | Invoice hash | Detailed Technical Guidelines v2 §5.1–5.2 | Full: recomputed from the stored XML and compared with the digest the signature commits to. |
| 4 | Cryptographic stamp (XAdES) | Security Features Implementation Standards v1.2 §2.3.3 and requirement 17 | Partial: the ECDSA signature verifies with the certificate's key and the certificate names the seller's VAT number. Issuer trust and revocation need ZATCA. |
| 5 | QR code fields | Security Features Implementation Standards v1.2 chapter 4 (§4.1, Table 3); Developer Portal Manual FAQ 5–6 | Full: every tag the document type requires - 1-8 on a standard invoice, 1-9 on a simplified one - decoded and compared field by field with the invoice. |
| 6 | Previous invoice hash and invoice counter | Security Features Implementation Standards v1.2 chapter 3; Detailed Technical Guidelines v2 §3.3.4 | Partial: the document carries the hash and counter this branch expects. Whether ZATCA accepts the chain is their answer. |

A check that cannot run is reported as not checked and makes the report fail. It
is never reported as passed.

### 10.3 Sending it

`POST /api/v1/e-invoicing/compliance-invoice` builds the invoice, runs the six
checks, and only then sends. Three things stop it before the network, each with
its own error code and its own sentence:

- `EINVOICING_COMPLIANCE_CSID_MISSING` — the branch has no compliance
  certificate. The message says where it comes from: generate the request, take
  the OTP from the Fatoora portal, submit it.
- `EINVOICING_COMPLIANCE_PRECHECK_FAILED` — a local check failed; the message
  names which and why.
- `EINVOICING_OUTBOUND_DISABLED` — `ZATCA_OUTBOUND_ENABLED` is not `true`. Empty
  by default, so no test run or developer machine can post to ZATCA by opening a
  screen.

When it does send, the request and the response are written verbatim to
`ZATCA_EVIDENCE_DIR` (default `.zatca-evidence/`). The token and the secret are
never written.

One command, once the OTP has been used to get the certificate:

```
ZATCA_TOKEN=<tenant token> ZATCA_BRANCH_ID=<branch> node scripts/zatca-compliance-run.mjs
```

### 10.4 Where this stands

Nothing has been sent to Fatoora's simulation environment. The compliance
invoice builds and passes all six local checks; the call itself has never been
made, because it needs a compliance certificate from the portal on the taxpayer's
own tax account.

## 11. Credit and debit notes

A return against an e-invoiced sale is a credit note, not a negative invoice:
ZATCA reads the UBL type code (381 credit note, 383 debit note) and refuses a
negative amount. `RecordCreditNoteForReturn` builds one with the sale path's
builder, names the original by number and UUID in `cac:BillingReference`, and
splits the refund into net and VAT instead of applying a rate to a rounded total.

It is wired into `POST /api/v1/orders/[id]/returns` and never fails the return:
the money has already gone back, so a branch with no certificate still takes
returns and the outcome is reported in the response as `creditNote`.

One credit note per return, keyed on the return id, so a retried request does not
issue a second document. A return against a sale that was never e-invoiced
records nothing and says so.

The compliance pass now covers the six documents a unit declaring both invoice
types owes: `complianceDocumentPlan('1100')` returns standard and simplified
invoice, credit note and debit note, in that order, each with its own counter and
its own link in the chain.

## 12. Three environments, three CSR templates

ZATCA runs three gateways, and they are not two with a switch. Each demands its
own CSR certificate template in the extension `1.3.6.1.4.1.311.20.2`, encoded as
a PrintableString, and a CSR made for one is refused by the others with a bare
`Invalid Request` that names neither the field nor the environment.

| Environment | Base URL | CSR template | OTP |
|---|---|---|---|
| `sandbox` (developer portal) | `https://gw-api-gov.gazt.gov.sa/e-invoicing/developer-portal` | `TSTZATCA-Code-Signing` | any value; early code only |
| `simulation` (Fatoora Simulation) | `https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation` | `PREZATCA-Code-Signing` | real, from the taxpayer's portal, valid ~1 hour |
| `production` | `https://gw-fatoora.zatca.gov.sa/e-invoicing/core` | `ZATCA-Code-Signing` | real, from the taxpayer's portal |

The mapping is declared once, in `CSR_TEMPLATE_NAMES` in the domain, so the CSR
builder, the refusal message and the tests cannot disagree about it.

Sources: the ZATCA Fatoora Portal User Manual states `ZATCA-Code-Signing` for
Fatoora and `PREZATCA-Code-Signing` for the Simulation Portal; the ZATCA developer
forum answer from ZATCA staff, and every maintained implementation that has had to
satisfy the gateways, put `TSTZATCA-Code-Signing` on the developer sandbox rather
than on simulation. Simulation is the environment that proves an integration: it
takes real facility data and a real OTP, and it carries no tax effect.

### 12.1 What the CSR declares

`invoiceTypeFlags` on the branch settings: `1000` standard only, `0100`
simplified only, `1100` both. It defaults to `1100`, because this product sells
both kinds and a unit that declares one and later needs the other has to
re-onboard. The compliance pass reads the same field, so the number of sample
documents always matches what was promised: three for one type, six for both.

### 12.2 The onboarding calls

```
POST {base}/compliance              {"csr": "<base64 DER>"}   header OTP, Accept-Version: V2
POST {base}/compliance/invoices     {"invoiceHash", "uuid", "invoice"}   Basic auth: token/secret
POST {base}/production/csids        {"compliance_request_id"}            Basic auth: token/secret
```

A document passes when ZATCA returns `REPORTED` (simplified) or `CLEARED`
(standard) with no errors. A 200 with no disposition is not treated as a pass.

The token and the secret are stored per branch and never leave the server: no
route returns them, nothing logs them, and the evidence file records that the
compliance certificate was used and nothing about its value. The OTP is used once
and never stored.

### 12.3 The sandbox host

ZATCA's Developer Portal Manual prints `gw-api-gov.gazt.gov.sa` for the sandbox.
That name does not resolve. The host that answers is
`gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal`, and its reply to a
`POST /compliance` is a business error (`Invalid Request`), which is how the path
was confirmed to exist rather than being a routing fault.

The manual's name is kept in this note rather than in the constant, because a base
URL that does not resolve fails in a way that looks like a rejected request.

### 12.4 The sandbox accepts one CSID per window

Operational fact, learned the hard way: the developer-portal compliance endpoint
issues one compliance CSID and then refuses every later `POST /compliance` with
`400 Invalid Request` - the same CSR that returned `200 ISSUED` minutes earlier,
with the same dummy OTP and with fresh ones. It is not a content refusal, and it
cannot be told apart from one by reading the body, which is the same bare string
either way.

Two consequences for anyone testing here:

- A comparison between two CSRs is only meaningful when the one you care about is
  the *first* request of a window. Anything posted after an acceptance is
  measuring the window, not the request.
- After a refusal that looks like a content refusal, stop for that window. A
  second attempt consumes the next window and leaves you with two worthless
  results instead of one good one.

Record the timestamp, the OTP and the body with every attempt, so a later reader
can tell which of the two it was.
