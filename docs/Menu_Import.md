# Menu_Import.md — importing a menu from a spreadsheet

**Depends on:** Printing.md §1 (document model, money in piasters), Catalog (Product, Variant, UnitOfMeasure), Configuration_System.md §13 (bulk import permission)
**Owns:** the menu sheet's columns, the preview/commit pipeline, and the rule that a cost of zero is unknown
**Consumed by:** the catalog screens (desktop, Android, web), the master panel's settings, reports that read cost

## 1. Why a sheet, and why a preview

A shop opening a new branch has its menu in Excel already: quantities, selling
prices, what it paid per unit. Retyping two hundred items into a form is where a
shop gives up, so the sheet is the input. What it must not do is write anything
before the shop has seen what will happen: a menu import is the one operation in
the product that can touch every price in the catalog at once.

So the flow is three steps and the middle one is the feature:

1. **Template** — `GET /api/v1/catalog/menu-import/template` returns an `.xlsx`.
2. **Preview** — `POST …/preview` uploads the filled sheet and returns a plan:
   every row with its action, and every row that cannot be imported with the
   column and the reason, in the shop's language.
3. **Commit** — `POST …/commit` uploads the same file again with the hash the
   preview returned, and applies it in one transaction.

## 2. The template cannot drift from the importer

`MENU_COLUMNS` in `packages/domain/catalog/src/menu-import/columns.ts` is the only
declaration of a column: key, Arabic header, English header, kind, requiredness,
width, example value. The template is generated from it, the parser matches
headers with it, the second sheet documents it, and the preview's messages name
columns from it. `template.test.ts` asserts that every generated header is
recognised by the same matcher the importer uses, so a change on one side without
the other is a failing test rather than a shop whose file does not import.

The workbook has two sheets:

| Sheet | Contents |
| --- | --- |
| `الأصناف (Items)` | the bilingual header row, and one filled example row |
| `القيم (Values)` | this shop's units, categories and tax categories, then the column list with its required marks |

The second sheet is generated from the shop's own catalog, not from a fixed list:
"the accepted values" means the values this shop has.

**The example row is marked.** Its product name begins with `مثال:` (or
`Example:`), and the importer skips a row that carries that prefix, saying so in
the preview. A shop that uploads the template untouched gets no phantom product
and no silent omission either.

**The line total is a formula.** The example row carries `=H2*J2` (quantity ×
purchase price) with a cached value, so the sheet shows a computed number even in
a viewer that does not calculate. The importer recomputes it and compares: a sheet
whose arithmetic disagrees with its own numbers is flagged per row with both
numbers named, and the computed value is the one used.

## 3. A purchase price of zero is unknown, not free

The normal case for a menu sheet is an item the shop already stocks, so the
purchase price cell is often blank or `0`. Zero is accepted and means **the cost is
not recorded**. It is not a validation error, and it is not "free".

Everything that reads a cost goes through `isCostKnown` / `costState` in
`packages/domain/catalog/src/pricing/cost.ts`, and margin, markup and valuation
return a discriminated result rather than a number:

```ts
computeGrossMargin({ pricePiasters: 10000, costPiasters: 0 })
// { kind: 'unknown', reason: 'cost-unknown' }   — never 100%
```

`pricing.test.ts` pins exactly that, because the failure it prevents shows up
weeks later: a margin report that divides `(price − 0) / price` prints 100% for
every item whose cost nobody filled in, with nothing on the page to say a number is
missing. `inventory-valuation.report.ts` follows the same rule: it sums only the
lines whose cost is known and reports how many lines and how many units it could
not value.

## 4. What a row can do

| Action | Meaning |
| --- | --- |
| `create` | no product matches; the row becomes a product and a variant |
| `update` | a product matches by barcode, item code or name, and at least one value differs |
| `skip` | the example row, or a row whose values already match (`NO_CHANGES`) |
| `error` | at least one blocking issue; the row is not written |

Matching is by barcode first, then item code, then exact name (Arabic letter
variants and spacing normalised). A row whose name differs from the product its
barcode or code belongs to is a **collision**, not a rename: the shop believes it
is adding an item, and the preview says which product already holds that code
(`CODE_TAKEN`, `BARCODE_TAKEN`).

An update touches only the fields the plan says change. A blank purchase price on
an existing item leaves the stored cost alone; a blank cell never blanks a value.

**Quantity.** The sheet's quantity is validated and reported, and this lane does
not write stock: inventory is event-sourced and an import that wrote quantities
without movements would break the ledger. The preview says so on every row
(`QUANTITY_NOT_APPLIED`) unless the caller supplies a stock port, in which case
the quantity is recorded as opening stock for the rows it creates.

## 5. Nothing is written until it is confirmed, and never half

The commit does not accept a plan from the client. It re-reads the uploaded bytes,
re-plans them with the same pure function the preview used, and compares the hash
of the bytes with the one the preview returned. A file that changed in between is
refused with `MENU_IMPORT_SHEET_CHANGED` (409): writing it would import rows nobody
looked at.

The change set is applied through `MenuImportWriter.apply`, which is
all-or-nothing. `MongoMenuImportWriter` runs it in one transaction; on a database
that cannot run transactions (a standalone `mongod`) it refuses with
`MENU_IMPORT_ATOMICITY_UNAVAILABLE` rather than falling back to individual writes.
Importing 120 of 140 products quietly is worse than saying the database is not
configured for an atomic import. Row-level validation is not the same thing: a
row that cannot be imported is skipped and reported, while the valid rows are
written.

## 6. Numbering

Two modes, set in the settings system (§7):

- **automatic** — a row without an item code is given the next `A000001`-style
  code, allocated after the whole sheet is read, past the highest code already in
  use and never reusing one the sheet brought.
- **manual** — the item code column is required (`CODE_REQUIRED`), and a code that
  already belongs to another product is refused with that product's name
  (`CODE_TAKEN`).

## 7. Settings, audit and permissions

The numbering mode and the till's input mode (`scanner` or `manual`) live in the
settings system, layered system default → branch → device, and every change is
audited.

The import itself is audited with `catalog.menu_imported`: who imported, the file
name, and how many rows were created, updated, skipped and failed. The commit
requires `catalog.create`; the template and the preview require `catalog.view`.

## 8. Reading the file

`@packages/infrastructure-spreadsheet` reads and writes `.xlsx` with no
third-party dependency: an xlsx is a ZIP of XML parts and Node ships DEFLATE. It
reads what other applications actually produce — shared strings, cells omitted
because they are empty, and formula cells with or without a cached value — and it
reports a file it cannot read as a `SpreadsheetError` instead of returning a
half-parsed table. A `.csv` upload is accepted as one sheet, which is why the
preview reports `singleSheet: true` and the accepted values are not checked
against a second sheet.

## 9. Deliberately not done

- **No stock movement for the sheet's quantity** unless a stock port is supplied
  (§4). The inventory lane owns that write.
- **No import of images, bundles or serial numbers.** A row is one simple product
  with one variant.
- **No partial-commit fallback** for databases without transactions (§5).
- **No merge of two rows that describe the same product under different names.**
  The second row is an error naming the first, and the shop decides.
