# Printing.md — The Print Service

**Depends on:** Hardware.md §2 (printer), Design System.md (typography/RTL), Architecture.md §2 (layer rule)
**Owns:** the printable document model, the four output paths, and the Arabic decisions behind them
**Consumed by:** POS Register, Reports, the master panel (print settings), the persistence lane

## 0. What this replaces

Before this lane, printing was three unrelated things:

- `packages/infrastructure/hardware/printer/escpos.ts` sent UTF-16 code units masked to a byte and asked the printer to interpret an Arabic code page (`ESC t 32`). Firmware does not shape Arabic, so that path printed isolated letters in the order the bytes arrived.
- `DigitalReceiptModal` built its own receipt markup, so the screen and the paper could say different things.
- The report "PDF" export called `renderPdf` in `packages/infrastructure/reports`, which returned **HTML bytes under a PDF content type**. No PDF was ever produced.

All three are gone. Every printable output now comes from one document model, and the Arabic is drawn by this service rather than hoped for from the printer or the viewer.

## 1. The document model

`@packages/domain-printing` owns it. One type, `PrintDocument`, covers all four outputs:

| Field | Meaning |
| --- | --- |
| `kind` | `receipt-80mm`, `invoice-a4`, `invoice-a5`, `report` |
| `paper` | Derived from `kind`. **The document owns its paper**, not the settings |
| `direction` / `locale` | `rtl`/`ar` by default; `ltr`/`en` supported |
| `numerals` | `arabic-indic` (٠١٢) or `latin` (012) |
| `company` | Company name, licence name, branch, address, phone, tax registration number |
| `title`, `reference`, `issuedAt`, `timeZone`, `meta[]` | Header block |
| `body` | `items` (with totals), `table` (report), or `text` |
| `footer` | Notes, closing line, licence line |

Builders (`buildReceiptDocument`, `buildInvoiceDocument`, `buildReportDocument`) are the only way a document is made, so the totals order, the footer and the digits are decided once.

### 1.1 Money and dates

Money is piasters (integer), never a float EGP. `formatAmount` groups thousands and keeps the cents exact with integer arithmetic. With `arabic-indic` numerals the **separators switch too**: `١٢٬٣٤٥٫٦٧` uses U+066C (٬) and U+066B (٫). Printing `١٢,٣٤٥.67` mixes two numeral systems in one number.

`formatDocumentDateTime` builds `DD/MM/YYYY HH:mm` from `formatToParts`, so the same instant prints the same digits on every device instead of depending on the host's locale data.

### 1.2 The flow

`buildFlow` turns a document into an ordered list of blocks (`text`, `row`, `rule`, `table`, `totals`, `spacer`). All three renderers walk that list, which is what stops the receipt and the invoice from drifting apart. Items become a real table on A4/A5 and a stacked list on 80mm, where columns would be unreadable.

### 1.3 Screens

No screen builds receipt markup. `DigitalReceiptModal` renders the flow; the POS screens build a `PrintDocument` and hand it to the print service.

### 1.4 When the totals do not reconcile

The print layer prints the four figures the sale states; it does not recompute the
money. That is only safe if the four agree, so `checkInvoiceTotals` (in
`totals.ts`) checks them before anything is laid out. The order of operations it
encodes is the order the printed rows follow:

1. the discount comes off the items total,
2. tax is charged on the discounted taxable amount, not on the subtotal,
3. an exempt line is not in the taxable amount, though it is still paid for,
4. the grand total is the items total minus the discount plus the tax.

**A check that only throws is not enough for the person at the counter.** The
check returns a result instead: either a pass, with the rounding it absorbed, or a
problem that says which figure is wrong, what the right value would be, the size
of the difference, and what to do next, in Arabic and English. A caller branches
on `problem.code` and shows `problem.message[locale]`; nobody parses a string.

Published codes, for the sale-completion lane and the register alike:

| Code | Meaning |
| --- | --- |
| `discount-exceeds-subtotal` | The discount is larger than the items total |
| `negative-total` | The grand total is below zero |
| `exempt-line-in-taxed-invoice` | Tax was worked out on a total that includes an exempt line |
| `tax-rate-mismatch` | The tax does not match the configured rate on the taxable amount |
| `figures-do-not-reconcile` | The four figures disagree by more than the rounding allowance |

**Rounding.** A difference of up to one piaster (`TOTALS_ROUNDING_TOLERANCE_PIASTERS`)
is absorbed deliberately rather than reported: 14% of a basket lands on fractions
of a piaster and the line-level rounding that produces a one-piaster gap is
correct behaviour. The absorbed amount comes back on the result so it can be
logged. Two piasters or more is a real disagreement and is reported.

**Nothing is destroyed.** Building a document is pure, and the check runs before
any layout, so a sale whose totals disagree produces no document, no bytes and no
paper, and the sale and basket are exactly as they were. `tryBuildReceiptDocument`
and `tryBuildInvoiceDocument` return the problem; `buildReceiptDocument` and
`buildInvoiceDocument` keep their fail-fast signature and throw a
`TotalsDoNotReconcileError` that carries the same structured problem.

A zero-total sale is legitimate, a giveaway is a sale, and no minimum-value rule
blocks it.

## 2. The four output paths and the Arabic decision on each

### 2.1 The font

One family, vendored: **Amiri** (SIL Open Font License 1.1, `fsType 0` = installable embedding), Regular + Bold, in `packages/infrastructure/printing/src/fonts/`. It is never fetched at runtime, because the desktop install is offline and a receipt that needs the network to draw Arabic fails in the shop.

Amiri was chosen after checking coverage, not by reputation: it carries the **complete Arabic Presentation Forms-B block**, so every isolated/initial/medial/final shape is a real drawn glyph in the font. Almarai was the first candidate and was rejected: it maps only the *joined* forms, so `ا ب ت ة د ر ز س …` in isolation have no glyph at all. A test asserts every code point the shaper can emit exists in the font, so a font swap fails loudly instead of printing blanks.

### 2.2 Shaping (`text/arabic-shape.ts`)

Arabic letters change shape with their neighbours. The shaper walks the logical string, finds each letter's neighbours (skipping combining marks, which are transparent), and selects the presentation form the font provides: isolated / initial / medial / final. Lam-alef is emitted as the required ligature (لا), because its two components never print separately. ZWJ forces a connection and ZWNJ breaks one.

This is contextual *selection of the font's own forms*, not a synthesised approximation: the glyphs drawn are the ones the type designer drew for those positions.

### 2.3 Bidi (`text/bidi.ts`)

A printer and a PDF content stream both draw strictly left to right. The order therefore has to be resolved before the first glyph is placed. The module implements the parts of the Unicode Bidirectional Algorithm a receipt exercises: weak types (W1–W7, which keep `12,345.67` together), neutral resolution (N1/N2), implicit levels (I1/I2) and reordering (L2). Brackets are mirrored in RTL runs.

Shaping runs first, so classification recognises the presentation forms (U+FE70–U+FEFC) as Arabic letters. Reordering happens at **cluster** granularity, so a combining mark can never separate from its letter.

**Limitations, deliberate:** explicit embedding controls (LRE/RLE/PDF/isolates) are treated as invisible, and rule N0 bracket pairing is not applied. Documents that need them would be mis-ordered, so this is documented rather than approximated.

### 2.4 A4 / A5 — HTML through the platform print path (`render/html.ts`)

The browser's own text stack shapes Arabic correctly, so this path does not shape anything. Its job is to hand the browser correct input: `dir` and `lang`, logical-order text, and the font embedded as a base64 `@font-face` so no system Arabic font is required. `@page size` comes from the document's paper.

`printHtmlViaIframe` prints it from a hidden iframe rather than `window.open`, because popup blockers reject a new window opened outside a click.

**Verified by printing it.** The HTML is printed through real Chrome (`--headless --print-to-pdf`), which is the print path itself, and the resulting PDFs are rendered and inspected at A4 and A5, twelve lines and thirty lines. Three defects were found that way and none of them by an assertion:

1. Only the title carried the centre class, so the branch line, the address, the closing line and the licence line came out right-aligned while the printed receipt centred them. The same document looked different depending on which path printed it.
2. An A5 invoice ran to a second page whose only content was the footer.
3. A thirty-line A5 invoice paginated correctly but the continuation page showed only column headings, so a detached page did not say which invoice it belonged to.

**Pagination, decided rather than fudged.** A5 type is scaled by `A5_TYPE_SCALE = 0.86`, which is a fit-a-typical-invoice scale, not shrink-to-fit. A long invoice is *allowed* to run to a second page: the type never shrinks to force a fit, because unreadable print in a busy shop is worse than a second page. What the second page guarantees, verified at thirty lines:

- the document identity (company · document title · reference) repeats in the table head, so a detached page is identifiable;
- the column headings repeat;
- no table row is split across the break (`tr { break-inside: avoid }`);
- the totals and the footer travel together in one unbreakable group (`break-inside: avoid`), so the footer is never alone on a page.

The one redundancy this creates: on page one the identity line sits under the letterhead that already carries the same information. It is small and quiet, and it is the price of page two being identifiable at all.

**Not achievable in HTML print:** page numbers. Chromium does not implement `@page` margin boxes or `string-set`, so there is no standards route to "page 2 of 3". The PDF path can do it; the browser path cannot, and pretending otherwise with a fixed-position element would be a layout trick that breaks on other engines.

### 2.5 PDF — produced in code with the font embedded (`render/pdf.ts`)

The PDF is generated in code rather than by driving a browser's print dialog, because the fallback must work with no browser, no network and nothing to click: the shop prints the file from the OS afterwards.

- The font is embedded as `FontFile2` and addressed by `Identity-H` with `CIDToGIDMap /Identity`, so a character code *is* the glyph id this service chose. A viewer cannot re-shape the text with its own engine, which is how a PDF that merely *names* a font ends up drawing boxes.
- The font program is **subsetted** (`pdf/subset-font.ts`) to the outlines the document draws: 858 KB → 148 KB, 17% of the original. The subsetter deliberately keeps the glyph id space intact and empties unused glyphs instead of renumbering them, because `Identity-H` addresses glyphs by id and a renumbered glyph would draw the wrong letter. Composite components are pulled in so a built glyph does not print as a hole.
- The subset is verified by rendering the same invoice with and without it and comparing the pixels at 150dpi: `compare -metric AE` reports **0** differing pixels. A smaller file that drew something different would be worthless.
- Each line is written in visual order (the order the paper shows) and carries an `/ActualText` span with the logical string, so copy-and-paste returns readable Arabic rather than presentation forms.
- `ToUnicode` maps the glyphs the document used back to characters.

**Pagination.** The renderer paginates by item height. A table row is one item whose cells share a baseline, so a row can never be torn across a break, and the totals and footer form one group that moves together — the same rule the HTML path applies, for the same reason. This was not right at first: cells were pushed as separate items, which stacked a row vertically and let the break fall between its cells. A five-line A5 invoice grew to two pages with a row split across them. Only rendering the file showed it.

The writer is ~150 lines: header, objects, xref, trailer. `qpdf --check` reports no syntax errors, and `pdftoppm` renders it.

### 2.6 80mm thermal — ESC/POS raster (`render/escpos-raster.ts`)

**Decision: rasterise the receipt and send it with `GS v 0`, and do not use the printer's Arabic code page.**

The reasoning, from the hardware's actual capability:

- ESC/POS text mode sends one byte per glyph; the printer looks it up in a code page. The firmware has no joining engine and no bidirectional algorithm, so it prints isolated letters in byte order. Code page 864 exists but carries **unjoined letterforms only**.
- `ESC { 1` (RTL direction) flips line order. It does not join letters or place a number correctly inside a line.
- Raster is the one path every ESC/POS printer understands regardless of its code pages or firmware language, and it draws exactly the shaped, reordered text this service computed.

So the receipt is laid out on a 576-dot grid at 203dpi, the font's outlines are filled into a 1-bit bitmap with the nonzero winding rule (so counters stay open), and the bitmap goes out in **bands** — printers with a small receive buffer drop the tail of a tall image, and a dropped tail on a receipt is a missing total.

A test asserts the stream contains no `ESC t` and no `ESC {` at all, which is what makes "we do not rely on the printer for Arabic" checkable rather than aspirational.

## 3. Path selection (`capabilities.ts`, `service.ts`)

| Runtime | WebUSB | Web Serial | Thermal path |
| --- | --- | --- | --- |
| Tauri on Windows (WebView2, Chromium) | yes | yes | WebUSB |
| Tauri on macOS/Linux (WKWebView, WebKitGTK) | no | no | none — PDF fallback |
| Capacitor Android (Android WebView) | not relied on | not relied on | PDF fallback |
| Chrome/Edge tab, secure context | yes | yes | WebUSB |

Both browser APIs are Chromium-only and need a secure context; Tauri has no equivalent of its own. Detection probes the runtime instead of assuming, and **always names a working path**: when thermal is unavailable the PDF fallback is used and the reason is reported.

`PrintService.print()` returns an outcome with `delivered`, `transport`, `printerLabel`, `fileName`, `fallbackReason` and `missingCodePoints`. A dismissed device picker, a paper-out printer and an unreachable runtime all produce a **reason**. A silent fallback is the failure mode that matters: the cashier believes the receipt printed and the customer leaves without one.

`missingCodePoints` is surfaced for the same reason — a glyph the font cannot draw is reported, never dropped quietly.

## 4. Print settings — the shape the master panel needs

Defined in `@packages/domain-printing` (`settings.ts`), ported by `@packages/application-printing` (`PrintSettingsRepository`).

```ts
interface PrintSettings {
  thermalWidthDots: number;   // 384 (58mm) … 832 (112mm); default 576 for 80mm @203dpi
  thermalDpi: number;         // default 203
  numerals: 'arabic-indic' | 'latin';
  locale: 'ar' | 'en';
  copies: number;             // 1 … 5
  marginMm: number;           // 0 … 40, A4/A5
  headerLines: string[];
  footerLines: string[];
  showTaxRegistration: boolean;
  showSku: boolean;
  transport: 'auto' | 'webusb' | 'web-serial' | 'pdf';
  rasterBandHeight: number;   // 16 … 256 rows per GS v 0 band
  fontScale: number;          // 0.75 … 2
  serialBaudRate: number;     // 1200 … 921600; default 9600
}
```

**Paper is not a setting.** A document's kind decides its paper; two sources of truth would let a branch print an A5 document onto an A4 page with the wrong margins.

Per-branch record, layered `system default → branch defaults → branch per-document override → call-site`:

```ts
interface BranchPrintSettings {
  branchId: string;
  defaults: Partial<PrintSettings>;
  byDocument: Partial<Record<DocumentKind, Partial<PrintSettings>>>;
  updatedAt?: string;
}
```

`validatePrintSettingsPatch` rejects values outside the physical range before they are stored, because a wrong head width prints a garbled receipt rather than raising an error.

### 4.1 Storage the persistence lane should create

Not created in this lane (see §6). Proposed collection `branch_print_settings`:

```
_id              string   // branchId
company_id       string
defaults         object   // PrintSettingsPatch
by_document      object   // { [DocumentKind]: PrintSettingsPatch }
updated_at       date
updated_by       string
```

Index: `{ company_id: 1 }`. One document per branch, so `_id` is the branch id and there is no duplicate-branch case to police.

## 5. Tests

| File | What it pins |
| --- | --- |
| `text/ttf.test.ts` | every shaped code point has a glyph; every glyph parses to finite geometry; fsType permits embedding |
| `text/arabic-shape.test.ts` | initial/medial/final selection, lam-alef ligatures, marks staying attached, ZWJ/ZWNJ |
| `text/bidi.test.ts` | paper order for Arabic, Latin runs inside RTL, numbers not reversed, bracket mirroring |
| `text/layout.test.ts` | RTL alignment at the right edge, wrapping, missing-glyph reporting |
| `render/escpos-raster.test.ts` | no code-page or direction commands in the stream; band framing valid; ink hugs the right edge; copies; missing glyph reported |
| `render/pdf.test.ts` | valid PDF structure; font embedded twice; **glyph run reversed relative to logical order**; ActualText carries the logical string; Arabic-Indic money |
| `render/html.test.ts` | `dir`/`lang`, both weights embedded, no network, page size from the document, escaping |
| `capabilities.test.ts` | the runtime matrix above, and that a reason always exists |
| `service.test.ts` | thermal success, printer failure → PDF with reason, dismissed picker → PDF with reason, no transport → PDF with reason, browser print fallback |
| `printing.domain.test.ts` | money formatting (both numeral systems), totals order, document ids, footer content |

## 6. Deliberately not done

- **No `branch_print_settings` collection or migration.** The shape is above; the persistence lane owns the adapter and the schema manifest.
- **No print job log adapter.** The port exists (`PrintJobLogRepository`); no storage implementation.
- **Bidi explicit embedding controls and rule N0** are not implemented (§2.3).
- **The old hardware printer adapters remain.** `packages/infrastructure/hardware` still exposes `ReceiptPrinter` with the code-page template. Nothing in the POS screens uses it any more, but it is still exported and its tests still assert the broken behaviour. Removing it is a follow-up that should delete `templates/arabic-codepage.ts`, `arabic-rtl-receipt.template.ts` and the `PrinterNotAvailableError` paths that only served it.

## 7. The fiscal code on the paper

Every invoice that carries a fiscal code prints it, on the thermal receipt and on
the sheet, from one payload. Printing does not build that payload.

### 7.1 Who builds the payload

Not printing. Which tags a code carries depends on what the document is: a
standard invoice stops at tag 8, a simplified one at tag 9, and the tags that make
either of them compliant are the invoice hash and the signature the fiscal lane
produces when it signs. A code assembled from the five local tags is not a
compliant code for any of the four printed kinds, so building one here would be
the printer making a fiscal claim of its own.

The payload is built where the invoice is signed, by the one encoder in the
repository: `packages/domain/e-invoicing/src/qr.ts`, `encodeQrPayload`. The fiscal
use case hands printing the finished string, the same way it hands over the totals
and the tax number. The encoder's own rules live with it in `docs/Zatca.md`; the
two that bite are that the length byte is the **UTF-8 byte** length rather than
the string length, and that amounts are Latin digits with a dot whatever numeral
system the document prints.

Printing's side is one function: `withFiscalQr(document, payload, caption?)` in
`packages/domain/printing/src/fiscal-qr.ts`. It attaches the string unchanged and
prints nothing when it is handed nothing.

### 7.2 The encoder

Vendored, not fetched: `qrcode-generator` 1.4.4 (MIT, Kazuhiko Arase) at
`src/qr/vendor/qrcode-generator-1.4.4.js`, with its licence beside it.
`src/qr/encode.ts` wraps it. The ZATCA payload of the reference sale is pinned by
a golden test: sha256 `bca9a77f…`, 45×45 modules, version 9, error correction M.
A change to the payload builder or the encoder that alters those bytes fails the
test.

### 7.3 Where it is drawn

| Output | Medium | Size |
| --- | --- | --- |
| 80mm thermal | raster modules | module 5–8 dots, 4-module quiet zone |
| PDF | vector rectangles | 90pt (about 32mm) |
| HTML (A4/A5) | inline SVG | 106px A4, 84px A5 |
| Digital receipt preview | inline SVG | 132px |

Thermal module size is the one that matters physically: at 203dpi a 5-dot module
is 0.63mm, the floor at which a shop scanner reads the code off a receipt. The
quiet zone is four modules in every output; a QR without one is harder to find
and the failure looks like a bad code rather than a missing margin.

### 7.4 Gating, and the caption

Whether a tenant qualifies is decided where the payload is built: e-invoicing
enabled, a VAT number, a licensed name, and a signed invoice to take the hash and
signature from. Printing never asks. No payload, no code — a document with no
payload prints no box, no placeholder and no code of the printer's invention.

The caption under the code is plain: `رمز الاستجابة السريعة` or `QR code`, from the
dictionary. A caption is the one thing a person reads before scanning, so the
printer does not write one that claims verification, names a tax authority, or
says anything else the fiscal lane did not say. A caller that has its own caption
can pass it; the default is the plain one, and a test holds the default to it.

### 7.5 How it is proven

Assertion is not evidence that a scanner can read a code. `tools/render-zatca.ts`
renders all four outputs and prints the exact payload it expects; the rendered
images are then decoded by an independent decoder (`zxing-cpp`) reading the
pixels. Every output must decode to the expected string character for character.
This runs over the final samples after any design change, because a layout change
can move or shrink the code even when the encoder is untouched.

The tools build their sample payload with the fiscal lane's encoder, standing in
for the use case that does it in production. Both papers were last decoded
together from one payload: the 80mm receipt raster and the A4 sheet each read back
the same 272 characters.

## 8. The page compositions

Two compositions ship, and a branch picks one:

- **centred** — shop stationery. Letterhead, title and footer on the centre line,
  fiscal code under the totals it summarises.
- **split** — corporate. Letterhead on the reading edge, title on the opposite
  edge, footer on the reading edge, same quiet rules.

Both share one visual language: a single hairline weight instead of boxes,
generous margins, tabular figures aligned in columns, totals directly under the
table they summarise, and nothing that costs legibility on thermal paper.

`design` is an option on all three renderers today. Persisting it as a branch
print setting is the next step; the `branch_print_settings` shape is unchanged by
this work.

### 8.1 A5 needs a spacing scale, not just a type scale

The type on A5 scales by `A5_TYPE_SCALE`. So must the vertical rhythm. Shrinking
the type alone left an A5 page carrying A4's padding, rule margins and row
heights, which came out taller than the paper and pushed the totals onto a second
page. Every vertical millimetre in the stylesheet now goes through `sp()`.

### 8.2 The footer

A fixed footer band is repeated by Chromium on every printed page, which is what
a multi-page invoice wants: each sheet carries the shop and its VAT number. It
costs the flow the height of the band, so A4 pins it and reserves that height,
and A5 lets it flow under the totals instead. A pinned footer is a nicety; a
second page carrying the totals is a defect.

## 9. The tenant's own layout

Every shop wants its invoice to say its own words. Until now the document said
what the builders said, and changing "فاتورة ضريبية" to "فاتورة مبدئية" was a
deployment. A layout is now a per-tenant model the owner edits, and the renderers
walk it.

### 9.1 The model

`packages/domain/printing/src/template.ts` holds it: an ordered list of blocks
(`identity`, `title`, `meta`, `items`, `totals`, `fiscal-qr`, `footer`), each with
fields that carry `visible`, the static `text` they print where they print one,
a `scale` multiplier and `bold`. It is the same list for A4, A5, the 80mm receipt
and the editor's preview; `buildFlow` reads it and nothing else decides what an
invoice contains.

Edits are one operation at a time (`applyTemplateEdit`): show or hide a field,
rewrite its static text, resize it, bold it, show or hide a block, move a block,
change the composition. Each returns a new template and, when it refuses, the
reason.

### 9.2 What cannot be removed

Enforced in the model, not in a screen: the grand total and the tax line always;
the tax registration number and the fiscal QR code for a tenant with e-invoicing
enabled. A stored layout that hides one is repaired on the way in and the repair
is returned as a violation, so the editor can say what it did rather than silently
overruling the owner. `buildFlow` also refuses to drop a QR the document carries,
for a caller that built a document without going through the store.

### 9.3 The file, and why this format

On a desktop install the layout is a file: `<root>/templates/<document>.print-template.xml`.
A shop opens it in any text editor, changes a word, saves it back, and the app
picks it up. The format is a plain documented XML dialect of the model:

```xml
<print-template version="1.0" document="invoice-a4" composition="centred" shipped="1.0.0" revision="0">
  <block id="title" visible="true">
    <field id="title-document" visible="true" text="فاتورة مبدئية" />
  </block>
  <block id="totals" visible="true">
    <field id="total-grand-total" visible="true" scale="1.8" />
  </block>
</print-template>
```

Chosen over the alternatives for four reasons. It is readable and editable in
anything (Notepad, a browser, an XML editor, a phone) with no runtime, no licence
and no vendor. One element per block and one per field means the file *is* the
model, so reading it back cannot lose a choice and a visual XML editor has no
structure to re-invent. The edit an owner makes is one attribute, so no program
that reformats the file can destroy it. And comments inside the file explain the
placeholders to the person holding it.

Rejected: Crystal Reports' format, which is proprietary, readable only by Crystal,
and would lock every shop into paid software, the one thing ruled out everywhere
else. JRXML and BIRT were both considered and both need their Java engine to draw
a page, which a self-contained Windows install does not have; a template nobody can
render is worse than a documented one we render ourselves.

### 9.4 Versioning, upgrade and fallback

The standard layout carries `SHIPPED_TEMPLATE_VERSION`; a tenant's layout records
the version it started from. An upgrade that ships a new standard *offers* it and
keeps the shop's layout (`resolveTenantPrintTemplate(...).upgrade`). A layout
saved before a field existed gains that field; a field the build no longer has is
dropped; neither is an error the shop must fix.

Installing the files (`installPrintTemplates`) is where the rule that matters is
kept: an absent file is written, a file identical to the shipped one is left alone,
a file identical to what the previous install wrote is upgraded, and anything else
is the shop's: kept, with the new standard written beside it as `<name>.new`. A
fresh install needs no network.

A layout that cannot be read at all resolves to the standard one with a plain
sentence saying why. Printing never fails because of a template.

### 9.5 Where it is edited

Two places, one model. The master panel edits the company row over the web
(`GET/PUT/DELETE /api/platform-admin/clients/[companyId]/printing/template`,
stored at `companies.print_template`, revision-checked so two editors cannot
overwrite each other, history kept). A desktop install edits the file. Both go
through the same normalisation, so both produce a layout the other can read.

The editor component (`packages/ui-components/src/printing/PrintTemplateEditor.tsx`)
is shared: it reports one operation per click and draws the preview the caller
renders from the same model, so a panel preview and a shop's print cannot
disagree.

### 9.6 Known gaps

- A connected tenant's layout reaches the shop's machine only if the sync engine
  carries the company document. It carries entity-typed events generically but
  nothing emits one for `companies` today, so this is a scheduled piece of work,
  not a second channel invented here.
- Per-field size applies to text rows, totals rows and table columns; there is no
  free positioning, by design: the file stays a model, not a canvas.

## 9. The reference design (owner-supplied)

The look of every document comes from five reference sheets the owner supplied,
not from a description of them. Read the images before writing a stylesheet: two
attempts were built from adjectives and both were rejected, and the pictures are
the specification.

### 9.1 Structure, top to bottom

1. A thin saturated bar across the very top of the sheet, outside the text
   margins, edge to edge. It is the only element that touches the paper edge.
2. **Header band, two columns.** On the reading edge the shop name in bold navy,
   and under it one line of small grey metadata: licence number, phone, address,
   separated by space rather than punctuation. On the opposite edge a small
   filled chip carrying the document kind (light fill, accent text), and beneath
   it two labelled pairs, number and date: small grey caption above, bold dark
   value below.
3. A hairline rule across the full page width under the header.
4. **Title block.** Large bold navy title, a small grey subtitle under it, and a
   light status chip where the document has a status.
5. **Key/value pairs in two columns.** Small grey caption above, bold dark value
   below, a hairline rule between each row spanning the full content width. Never
   two columns of equal weight.
6. **Section headings** in bold navy with a short accent underline beneath the
   words only, never a full-width rule.
7. **Items table.** The header row is a light fill with small dark centred
   labels. Rows carry hairline separators and nothing else: no vertical rules, no
   zebra.
8. **Money.** The subtotal is a label and value on one line at the reading edge.
   The grand total is a solid navy bar across the full content width, label on the
   reading edge, amount on the other, both white and bold. It is the strongest
   element on the sheet and it earns it.
9. **Thank-you block** in a very light fill, an accent rule on its reading edge,
   its title in the accent colour.
10. **Payment details** as the same caption-above-value rows.
11. **The code** inside its own bordered rounded box with a small caption, sitting
    directly above the footer.
12. **Footer.** Hairline rule, then one small grey line: contact details on one
    side, the verify-with-the-code line and a page chip on the other.
13. A very faint diagonal watermark of the document kind behind the content, light
    enough that it never competes with the text.

Two details that make it read as finished: the currency is one phrase with the
amount ("250 ج.م", "250 EGP") and never a separate field; and every label is a
small grey caption above a bold dark value.

### 9.2 Palette

A strong blue with a navy for text and two very light fills. Sampled from the
reference sheets approximately, so re-sample the images before fixing the values:

| Role | Approximate |
| --- | --- |
| Strong (bars, grand total, section underline) | `#05699D` |
| Text navy | darker than the strong, near `#123A55` |
| Light fill (table head, chips, thank-you) | `#E6EFF6` |
| Page | `#FFFFFF` |

### 9.3 The page chip

The PDF path paginates and prints the true count, because that is the path the A4
leaves on. The HTML path prints the chip only when the layout knows the document
fits one page and omits it when it does not: a footer that lies about the page
count is worse than a footer missing one item, on a document an inspector may
hold.

### 9.4 Three bands, not a stack

The page is a flex column of three bands, and the middle one grows:

- **Top, fixed:** the edge bar, the header band and the title block. They sit at
  the top of the sheet and do not move.
- **Middle, flexible:** the items region. It takes whatever height is left, so a
  three-line invoice has its empty space *below the items* rather than after the
  totals, and a thirty-line invoice consumes that space instead of pushing the
  money off the page.
- **Bottom, anchored to the foot:** the totals, then the code in its box, then the
  footer rule and the footer line. The grand total bar sits directly under the
  subtotal, the code box directly under the totals, and the footer under the code.
  Nothing in this band floats in the middle of the sheet.

Built as a flex column with a growing middle, never as a stack of blocks with
margins: margins are what produced the void the owner objected to.

When the basket is long enough to reach the bottom band, the items region stops
growing and the document runs to a second page with the totals and the code on the
last one. That is normal behaviour for a long invoice, not a failure.

### 9.5 What sits between the money and the code

The reference sheet reads: totals, then the shop's notes, then the payment
details, then the code. The notes and the payment block are titled sections, in
that order, and each one keeps its heading with its content when the sheet runs
to a second page.

- **Notes** come from `DocumentContext.notes`, in the document's own language:
  return policy, warranty, delivery. The tax registration number is not a note;
  it is its own field, so a tenant that reports cannot lose it while losing the
  return policy.
- **Payment details** come from the sale, not from the renderer. One line per
  tender, then the amount handed over and the change, and neither of the last two
  when the customer paid the exact total: two identical figures read as an error.
  The model carries them as `PrintPaymentLine`, already in the document's
  language and digits, so the receipt and the sheet cannot disagree.

Both are one `section` block in the flow rather than a heading plus loose lines,
which is what lets a renderer hold the heading and its content together across a
page break.

Thermal paper keeps the notes in the footer, where it already printed them: 48
columns have no room for a heading, and the receipt is short enough that the
customer reads to the end.

### 9.6 The customer, the closing box and the mark

**The customer pair.** When the sale was recorded against a customer, the sheet
prints cashier and customer side by side in the two-column pairs grid. When it
was not, the grid falls back to one full-width pair. The name comes from the
order's own customer and is never a placeholder: a shop that records a customer
expects the name on the invoice, and an anonymous sale must print exactly as it
did before.

**The closing box.** On a sheet the closing line prints in its own light-filled
box with an accent rule on the reading edge, above the code, which is where the
reference puts it. Thermal paper keeps the line in the footer: 48 columns have no
room for a box.

**The watermark** is a template block, `watermark`, and it is off in a fresh
layout and off for every stored layout that gains it on upgrade. That is a
business rule rather than a style choice: a mark over a fiscal document is the
shop's decision, and an invoice that has to go to the tax authority stays clean
unless the shop asks for the mark. Its text defaults to the document title and is
editable as `watermark-text`.

The mark is drawn faint and rotated in both render paths: the sheet the browser
prints draws it as a fixed element behind the content, and the code-generated PDF
writes it as one light-grey rotated text run before the first item of each page.
Grey rather than transparency, so both paths show it at the same strength without
extra graphics state.

### 9.7 One sheet, two renderers

The A4 and A5 sheet is drawn twice: by the browser path (HTML plus the print
dialog) and by the code-generated PDF. Both draw the same `SheetModel`, built
once in the flow by `buildSheet`: the two-column header band with its chip and
pairs, the title, the pairs grid, the items table, the money, the sections, the
closing box, the code and the footer line. The colours come from `theme.ts` and
nothing else.

That structure lives in the flow rather than in the HTML stylesheet because the
two paths had drifted: the PDF path printed the grand total as one more plain
row, had no closing box and no section headings, so a shop on the PDF path
handed its customer a different invoice from the one the owner approved. A rule
that only one renderer knows is a rule the other one breaks.

Thermal paper keeps the plain flow: 48 columns have no bands, no chip and no
box, and a receipt is read from the top down.

### 9.8 The editor and the preview speak the product's languages

The layout editor and its preview print words, so their words come from the
product dictionary like every other screen: `printing.editor.*` for the
editor's own labels and buttons, `printing.preview.*` for the sample page the
preview draws. Both key lists are exported from their modules so a test can
prove each key exists in Arabic and in English; a key that is missing renders as
its own dotted name, which is worse than a blank.

The preview draws the client's page, not the operator's screen: its language and
its currency come from the company record through the print-template view
(default_language, default_currency), and the currency label comes from the money
module, which owns that table for the till and for paper. There is no default
currency in the preview: a symbol guessed in the code is wrong in the other
market the product runs in.
