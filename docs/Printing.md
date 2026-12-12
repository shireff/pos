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
