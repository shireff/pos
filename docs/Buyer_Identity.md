# The buyer on a tax invoice

A standard (B2B) tax invoice is a document about a named buyer. A simplified
(B2C) one is not. That single distinction decides which fields the product asks
for, when it refuses to issue a document, and what the paper and the e-invoice
carry.

Everything below was decided against the authorities' own published documents,
named in §4. Where a rule could not be read from a source, it is not enforced:
a POS that rejects a value the tax authority accepts is a shop that cannot bill
a customer.

## 1. What each market requires

### Egypt — ETA

| Field | Standard invoice | Simplified invoice |
| --- | --- | --- |
| Buyer name (registered) | required | not required |
| Buyer address: country, governorate, city/region, street, building number | required | not required |
| Buyer registration number (tax) — for a business in Egypt | required | not required |
| National ID — for a resident individual | required in place of the tax number | not required |
| Foreign buyer's VAT ID — for a foreign buyer | required in place of the tax number | not required |
| Commercial register number | printed when recorded | not printed |

ETA's SDK describes the receiver's `id`, `name` and `address` as optional only
"if person buyer and invoice amount less than threshold limit defined". A
standard invoice to a business is never that case, so all three are required
here. The registration number's own length is not enforced: the SDK publishes no
fixed length, so only the shape (digits) is checked and the Authority validates
the number on submission.

### Saudi Arabia — ZATCA

| Field | Standard invoice | Simplified invoice |
| --- | --- | --- |
| Buyer name | mandatory (Annex 2 §5.1) | not required |
| Buyer address | mandatory (§5.2) | not required |
| Buyer VAT number, 15 digits starting and ending with 3 | required when the buyer is VAT registered (§5.3) | not required |
| Another registered ID (commercial register, national ID, …) | required when the buyer is not VAT registered (§5.4) | not required |

ZATCA's Detailed Guideline §2.3 says a simplified tax invoice "does not
generally include the buyer's details", which is why a B2C sale asks for nothing.

### Both markets

- The buyer may not be the seller. Both authorities refuse a document whose
  receiver is the issuer; the product refuses it at the counter instead.
- A missing field is never printed as a placeholder. A dash or a blank on a
  fiscal document reads as a number the shop failed to fill in, and the buyer
  cannot deduct tax against it.

## 2. Where the facts live

| Layer | What it holds |
| --- | --- |
| `customers.tax_identity` | The buyer's registered identity, maintained by the shop: name, type, tax registration number, commercial register number, national ID, postal address. |
| `orders.invoice_kind` | Whether the sale was issued as a standard or a simplified invoice. Absent means simplified, which is what a till sells all day. |
| `orders.buyer` | A **copy** of the customer's identity at the moment the sale completed. An invoice issued in March keeps naming the buyer as they were in March, whatever the record says later. |
| `@packages/domain-tax` | The rule: `buyerIdentityProblems(buyer, { market, kind })` returns what is missing, and the sale command refuses before money or stock moves. |
| `@packages/domain-printing` | The block: on a standard invoice the buyer's identity prints in the document's details, in place of the plain customer pair. |
| `@packages/domain-e-invoicing` | The UBL party: the VAT number when there is one, the commercial register number as the party's identification when there is not, and no empty VAT element. |

## 3. What the document shows

A standard invoice prints, under the document's own details: buyer name, buyer
tax number, commercial register, buyer national ID (when recorded), buyer
address as one line. Each row exists only when the sale recorded the value.

A simplified invoice prints no buyer block at all, even when the shop recorded a
customer for loyalty or credit.

The ZATCA Phase 1 QR carries the seller only, by specification; buyer data
travels in the UBL XML for a standard invoice, which is cleared against the
buyer. Egypt's e-invoicing submission is not implemented in this repository
(the ETA module is a dormant flag), so the Egyptian rule currently governs the
paper and the record, not a submitted document.

## 4. Sources

- ETA e-invoicing SDK, *Invoice v1.0*, "Receiver" and "Receiver Address":
  <https://sdk.invoicing.eta.gov.eg/documents/invoice-v1-0/>
- Egypt, Minister of Finance Decision No. 188 of 2023, as reported by the
  Egyptian Tax Authority: buyer identification, national ID or passport number
  when the buyer is not registered and the invoice exceeds the threshold.
- ZATCA, *Controls, Requirements, Technical Specifications and Procedural Rules
  for Implementing the Provisions of the E-Invoicing Regulation* (Decision No.
  62738), Annex (2) §5 "Buyer Identification":
  <https://zatca.gov.sa/en/E-Invoicing/Introduction/LawsAndRegulations/Documents/E-Invoicing%20Implementation%20Resolution_EN.pdf>
- ZATCA, *Detailed Guidelines for E-Invoicing*, v2 (May 2023), §2.3:
  <https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-invoicing_Detailed__Guideline.pdf>
