# Tax exemptions: the vendored schedules and what the software decides

**Depends on:** Configuration_System.md, Business_Rules.md, Printing.md, Security.md
**Feeds into:** the exemption picker (product screen), the tax engine, the invoice, the tax report

## 1. What this feature is

A shop can mark a product as not carrying VAT, choosing the category from the
schedule its own tax authority publishes. The choice is stored on the product,
applied by the tax engine at the moment of sale, printed on the invoice with the
provision it relies on, and counted separately in the tax report.

Exemption is a switch in the settings system, off by default. The platform has to
allow it for a tenant before the tenant's owner can turn it on. Until it is on,
no product can be marked exempt and the tax engine behaves exactly as it did
before this feature existed.

## 2. What the software decides, and what it does not

The software applies the category the shop picks. It does not decide whether a
particular item falls under that category. Classification is the business owner's
liability under both tax regimes; the product states that plainly on the screen
where the choice is made, in Arabic and English, and does not bury it in terms.

That position is deliberate. A category list that looks authoritative invites a
shopkeeper to stop thinking about the classification, which is the one thing the
law puts on them. So the picker shows the statutory wording next to each entry,
the law and item it comes from, and says in one line: you are responsible for
this choice; the software applies what you choose and does not rule on whether
an item is exempt.

## 3. Where the lists come from

Both lists are vendored into the build
(`packages/domain/tax/src/exemptions/`). Nothing is fetched at runtime, because a
shop with no internet must still be able to pick a category, and a list that
changes under a shop's feet is worse than one that is a release behind.

### 3.1 Egypt

Source of law: the schedule **قائمة السلع والخدمات المعفاة من الضريبة على القيمة
المضافة** annexed to **Law No. 67 of 2016**, as consolidated after:

| Instrument | Gazette | What it changed in the schedule |
| --- | --- | --- |
| Law No. 3 of 2022 | No. 3 bis (e), 26 January 2022 | Reworded items 5, 12, 14, 15, 17, 24, 25, 29, 31, 41, 55, 57; repealed item 52 |
| Law No. 157 of 2025 | No. 29 bis, 17 July 2025 | Reworded item 20; repealed items 18 and 48 |
| Law No. 149 of 2026 | No. 30 bis (a), 28 July 2026 | Reworded items 19, 20, 28, 32, 35, 36 |

Official pages read:

- Law 67/2016: <https://eta.gov.eg/sites/default/files/2024-03/vat-law_no.67-2016.pdf>
- Law 157/2025: <https://eta.gov.eg/sites/default/files/2025-07/vat-law_no.157.of_.2025.pdf>
- Law 149/2026: <https://eta.gov.eg/sites/default/files/2026-08/law.no_.149.of_.2026.pdf>
- The Tax Authority's index of VAT instruments, which is where the current
  amendment set is found: <https://eta.gov.eg/ar/content/qwanyn-aldrybt-ly-alqymt-almdaft>

Exports are not in the exempt schedule: Article 3 of the Law taxes exported goods
and services at **zero**, and Article 6 does the same for free zones and special
economic zones. That is a different treatment from exemption and is not offered
in the exemption dropdown.

Items 18 (crude petroleum), 48 (news agency services) and 52 (medically equipped
cars for disabled drivers) were repealed and are not offered.

### 3.2 Saudi Arabia

The VAT Law (Royal Decree M/113, as amended) does not carry the lists itself.
Article 10 provides that the Implementing Regulations determine the exempt
supplies and the zero-rated supplies. The Regulations then split them:

| Chapter | Article | Subject | Treatment |
| --- | --- | --- | --- |
| Five | 29 | Financial services | exempt |
| Five | 30 | Sale of real estate; lease or licence of residential real estate | exempt |
| Six | 31 | Zero-rated supplies (general) | zero-rated |
| Six | 32 | Exports of goods from the Kingdom | zero-rated |
| Six | 33 | Services supplied to non-GCC residents | zero-rated |
| Six | 34 | International transport and related supplies | zero-rated |
| Six | 35 | Medicines and medical equipment | zero-rated |
| Six | 36 | First supply of investment metals | zero-rated |

Official pages read:

- VAT Law: <https://zatca.gov.sa/en/RulesRegulations/Taxes/Pages/VATLaw.aspx>
- Implementing Regulations (English translation published by ZATCA):
  <https://zatca.gov.sa/en/RulesRegulations/Taxes/Documents/Implmenting%20Regulations%20of%20the%20VAT%20Law_EN.pdf>

**Zero-rated is not exempt.** A zero-rated supply is taxable at 0%: the invoice
shows a tax line reading zero with the category stated, and input tax is
recoverable. An exempt supply carries no tax and input tax is not recoverable.
The two are stored and printed as different things, because a ZATCA invoice that
shows one as the other is wrong on its face.

## 4. Where the official wording is too broad to pick from

The Egyptian schedule is written for a legislator, not for a shopkeeper. Three
items are offered as their recognisable slices, each quoting the item's wording
and pointing back at the item number:

| Item | Offered as | Codes |
| --- | --- | --- |
| 28 (land, homes, non-residential buildings) | bare/agricultural land; residential units; non-residential buildings | `eg-exempt-28-land`, `-residential`, `-nonresidential` |
| 32 (assistive devices) | wheelchairs; prosthetics and implants; hearing aids; dialysis; blood products and family planning | `eg-exempt-32-wheelchairs`, `-prosthetics`, `-hearing`, `-dialysis`, `-blood` |
| 55 (medicines) | medicines; inputs into manufacturing medicines | `eg-exempt-55-medicines`, `-inputs` |

A split entry carries `splitOf`, and the parent item is not offered alongside its
slices: picking both the whole paragraph and a slice of it would be two answers
to one question. A test enforces that.

## 4a. Where the warning and the caveats appear

The picker carries the owner-responsibility warning itself, permanently, in
Arabic and English, on the control that makes the choice. It is not a link to a
terms page and it cannot be dismissed: it says that the classification is the
owner's responsibility, that the software applies the chosen entry, and that it
does not rule on whether an item is exempt.

Each entry's caveat (`noteAr` / `noteEn`) is shown under the entry in the picker,
not only here. That covers the 2016 one-year sunset on landline internet, the
Ministry of Health qualification for Saudi medicines, the producer-or-refiner
limit on investment metals, and the fact that hotel accommodation is not
residential real estate. A caveat that only lives in this file is a caveat the
person choosing will never read.

## 5. How the list is kept current

1. Open the Tax Authority's index page (Egypt) or ZATCA's regulations page
   (Saudi Arabia) and look for a new amending instrument.
2. Read the amending article: it names the item numbers it replaces or repeals.
3. Edit the market's file, quoting the new wording verbatim and setting
   `reference.amendedBy` to the instrument and its gazette issue.
4. Run `npx vitest run packages/domain/tax`. The suite fails on a missing source
   URL, a duplicate code, a split whose parent is still offered, or a repealed
   item that came back.

Codes are stable and are never renumbered: a stored exemption keeps pointing at
the entry the shop actually chose, even if the law renumbers the item around it.

## 6. What the engine does with a category

- **Sale**: an exempt line records zero tax and the entry's code; a zero-rated
  line records a zero tax line with the category stated. The treatment is
  snapshotted onto the order line.
- **Return**: a return refunds the tax that the original line recorded, not the
  tax today's rules would produce.
- **Tax report**: exempt and zero-rated totals are reported apart from standard
  rated turnover.
- **Invoice**: the exemption is printed with the category and its provision.
  Silence would print a zero-tax line that looks like an error.
- **Issued invoices are never rewritten.** Turning the feature on, changing a
  product's category, or turning the feature off changes what happens next; an
  invoice that recorded tax keeps it.

## 7. What this delivery does not do

- It does not file anything with the Tax Authority or ZATCA. The schedules are
  reference data for the shop's own choice, not a submission.
- It does not decide classification, and it does not warn that a chosen category
  is implausible for the product. That is the owner's call, stated on screen.
- It does not cover the GCC intra-community rules, customs suspension regimes,
  or the Saudi military and diplomatic supplies in Chapter Six, which no shop
  sells across a counter.
- The Egyptian schedule's item 44 (landline internet) has a one-year sunset from
  2016; it is offered with that caveat attached rather than silently dropped.
