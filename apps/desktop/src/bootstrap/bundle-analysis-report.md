# Desktop Bundle Analysis — Phase 19

Initial bundle size for the Tauri desktop app, measured before and after route-level code
splitting, with what each change bought and what is still outstanding.

**Measured on:** the development sandbox (1 vCPU, 1.9 GiB RAM), `vite build` in `apps/desktop`,
Node v22.24.0, vite 5.4.21. Sizes are the build's own report, not an estimate. They are
reproducible with the command in §5 on any machine; only the build time would differ.

---

## 1. What changed

`apps/desktop/src/app/App.tsx` imported every feature page eagerly, so the whole application —
catalog, purchasing, customers, suppliers, discounts, pricing, reports, notifications, settings,
platform admin — was in the initial chunk before a cashier could ring up a sale.

Now:

- **The POS register stays eager.** `PosRegisterPage` is the cashier's whole job, and the phase
  requires that the POS route never waits on a chunk fetch.
- **Every other route is `React.lazy` + `Suspense`**, with a `RouteSkeleton` fallback
  (`apps/desktop/src/app/route-skeleton.tsx`, styled from the design tokens in
  `styles/components.css`, no inline styles, announced with `role="status"`).
- Each feature barrel is imported once per route, so vite emits one chunk per feature group.

---

## 2. Before / after

**Before** (single entry chunk, everything eager):

| Asset | Size | gzip |
| --- | --- | --- |
| `index-*.js` | 602.60 kB | 166.24 kB |
| `index-*.css` | 52.14 kB | 8.89 kB |
| `tauri-*.js` | 0.61 kB | 0.37 kB |

**After** (entry + 10 split route chunks):

| Asset | Size | gzip | Loaded |
| --- | --- | --- | --- |
| `index-*.js` (entry: React, app shell, POS, design system) | 475.86 kB | 141.25 kB | at startup |
| `index-*.css` | 49.74 kB | 8.63 kB | at startup |
| `CatalogPage-*.js` | 22.02 kB | 5.78 kB | on first visit |
| `PurchasingPage-*.js` | 19.53 kB | 4.99 kB | on first visit |
| `SupplierListPage-*.js` | 15.42 kB | 3.34 kB | on first visit |
| `CustomerListPage-*.js` | 15.16 kB | 3.80 kB | on first visit |
| `BackupRestorePage-*.js` | 10.30 kB | 2.99 kB | on first visit |
| `PlatformAdminPanel-*.js` | 7.74 kB | 2.00 kB | on first visit |
| reports group `index-*.js` | 15.36 kB | 3.41 kB | on first visit |
| discounts group `index-*.js` | 11.04 kB | 2.51 kB | on first visit |
| pricing group `index-*.js` | 9.21 kB | 2.27 kB | on first visit |
| `NotificationsPage-*.js` | 2.21 kB | 0.83 kB | on first visit |
| `NotificationPreferencesPage-*.js` | 2.70 kB | 1.09 kB | on first visit |
| shared `StatusBadge-*.js`, `format-*.js`, `tauri-*.js` | 0.35–0.97 kB | 0.25–0.39 kB | with the chunk that needs them |

**Initial JavaScript: 602.60 kB → 475.86 kB (−126.74 kB, −21.0%). Gzipped: 166.24 kB → 141.25 kB
(−25.0 kB, −15.0%).** CSS also splits: the catalog stylesheet (2.40 kB) now loads with the catalog
route.

The entry chunk is still 475.86 kB because React, React DOM, Redux Toolkit and the shared
`@packages/ui-components` design system are genuinely needed to render the shell and the POS
screen. Route splitting removes the feature pages from the startup payload; it cannot remove the
framework.

---

## 3. Against the phase's targets

| Target | Status |
| --- | --- |
| All non-POS routes lazy-loaded, POS eager | Done |
| No single chunk exceeds 500 kB gzipped | Met — largest is 141.25 kB gzipped |
| Initial bundle reduction ≥ 30% vs baseline | **Not met** — 21.0% raw, 15.0% gzipped. Route splitting alone cannot reach 30%; see §4 |
| Vendor chunk separated from feature chunks | Not done here — see §4 |
| Unused icon sets tree-shaken | Not done — see §4 |
| Locale data limited to ar-EG and en-US | Not done — see §4 |

---

## 4. What is left, and why it is not in this change

- **Vendor chunk split (react, react-dom, redux).** `manualChunks` would move those modules into a
  named chunk, but the browser still downloads them at startup, so the startup payload would not
  shrink — it improves cache reuse across releases, not first load. Worth doing together with the
  Android build so both apps share one chunking policy, and worth measuring as a separate change.
- **Icon tree-shaking and locale data.** Both live under `packages/ui-components` and its i18n
  layer, which another lane is actively working in. They are untouched here by instruction, and
  they are the most likely source of the remaining gap to the 30% target: the design system is the
  largest single contributor to the entry chunk.
- **`secureStorage` is imported both statically and dynamically** (`lib/api/client.ts` and
  `lib/store/authSlice.ts`), so vite warns that it cannot be moved into its own chunk. Not changed
  here: it is one of the security lane's files.

---

## 5. Reproducing

```
cd apps/desktop && npx vite build
```

The command prints one line per emitted asset with raw and gzip sizes. To reproduce the "before"
column, `git stash push -- apps/desktop` first and build the pre-split tree.

## 6. Android

`apps/android` has the same eager-import shape in `src/app/App.tsx` and was not changed: it is a
separate Capacitor app with its own build, and the phase's Android baseline is still undefined
(see `apps/backend/src/benchmark/hardware-profile.md` §2). Its audit should follow once the desktop
chunking policy is settled, so both apps share one approach instead of two.

---

## 8. The shared-slice experiment: measured, not adopted

Moving the ten duplicated domain slices from `apps/*/src/lib/store` into
`packages/ui-components/src/store` (so both shells import one implementation)
was attempted twice and measured twice. Both attempts cost the same initial
payload, so the cost is the relocation itself, not the import style.

| Variant | Initial JS (raw) | Initial JS (gzipped) | Route chunks |
| --- | --- | --- | --- |
| Tip 45fff43, slices in each shell | 491.48 kB | 145.61 kB | 10 |
| Slices in shared package, shell files re-export them | +18.2 kB | +7.1 kB | 10 |
| Slices in shared package, shells import the package subpath directly (no re-export layer) | +18.2 kB | +7.1 kB | 10 |

Each route chunk was byte-identical across the three variants, and the POS
register stayed in the entry chunk in all of them. The first hypothesis was
that the package `exports` map gave one module two resolvable specifiers and
the bundler kept both copies; the second variant removes the re-export layer
entirely, and the delta did not move, so that hypothesis is wrong. The extra
weight is the slices themselves ending up in the entry chunk in addition to
being reachable from the lazy feature chunks once they cross the package
boundary.

Decision: the slices stay where they are for now. 18.2 kB raw / 7.1 kB gzip on
the entry of a till that must open on a shop counter is not worth saving source
duplication. The consolidation should happen when the screens move, because
then the slice and its screen land in the same chunk and the duplication is not
paid twice. Re-measure against this table at that point.

---

## 10. The pos domain moved into the shared package

One screen, one implementation: `packages/ui-components/src/screens/pos/PosScreen.tsx`
plus `packages/ui-components/src/store/salesSlice.ts`. Both shells route to
`<PosScreen />`; `apps/*/src/features/pos` and both shell copies of
`salesSlice` are gone. The print service and the licensed tenant name stay:
the screen builds the `PrintDocument` exactly as the print lane wrote it,
takes the shop name from `useTenantDisplayName()`, and reaches the service
through the platform context instead of importing a shell module.

| Measurement | Same tip, before | After the move |
| --- | --- | --- |
| Initial JS (raw) | 538.95 kB | 563.67 kB |
| Initial JS (gzipped) | 164.73 kB | 173.65 kB |
| Route chunks | 10 | 10 |
| POS in the entry chunk | yes | yes |

Same cause as section 9, now measured on the current tip: the entry carries two
`@reduxjs/toolkit` builds (1.9.7 in the shells, 2.12.0 at the root and in the
shared package) the moment a shared slice imports `createSlice`. Unifying the
toolkit version across the workspaces is the reclaim and is the next commit.

---

## 11. One toolkit version, and what it gave back

Sections 9 and 10 blamed a split `@reduxjs/toolkit` for most of the growth when
a slice moved into the shared package: the shells pinned 1.9.7 (nested under
`apps/*/node_modules`) while the repo root and `packages/ui-components` had
2.12.0, so the entry carried `redux-toolkit.esm.js` and
`redux-toolkit.modern.mjs`, plus a nested `immer`.

Fix: every workspace now declares `^2.12.0`. npm resolves a single copy at the
root (2.16.0) and the nested trees are gone:

```
node_modules: 2.16.0
apps/desktop/node_modules: -
apps/android/node_modules: -
packages/ui-components/node_modules: -
```

| Measurement | Before | After |
| --- | --- | --- |
| Initial JS (raw) | 563.67 kB | 544.77 kB |
| Initial JS (gzipped) | 173.65 kB | 166.50 kB |
| Route chunks | 10 | 10 |
| POS in the entry chunk | yes | yes |

Reclaim: 18.9 kB raw / 7.15 kB gzipped. Against the pre-pos baseline of
538.95 kB / 164.73 kB, the pos domain now costs 5.8 kB raw / 1.77 kB gzipped
instead of 24.7 kB / 8.9 kB. The type failure seen while trying to pin the
shared package to 1.9.x ("inferred type of 'store' cannot be named without a
reference to @packages/ui-components/node_modules/@reduxjs/toolkit") was the
same split from the type side; one version fixes both.

---

## 12. The catalog domain moved into the shared package

`packages/ui-components/src/screens/catalog/CatalogScreen.tsx` (desktop's tabbed
catalog, the richer of the two) plus `catalogSlice`, `systemSlice` and the
catalog stylesheet now live in the shared package. Both shells route to it and
`apps/*/src/features/catalog` is gone. The session slice stays shell-owned (it
reads secure storage), so the screen gets `refreshSession` from the platform
context instead of dispatching `fetchMe` itself.

| Measurement | Same tip, before | After the move |
| --- | --- | --- |
| Initial JS (raw) | 544.77 kB | 585.20 kB |
| Initial JS (gzipped) | 166.50 kB | 180.75 kB |
| Catalog route chunk | 22.02 kB | 22.04 kB (its own chunk) |
| Route chunks | 10 | 11 |

The catalog screen is still lazy and still has its own chunk, so the +40.4 kB
raw is not the screen. It is unexplained and is the first thing to diagnose
before the next domain: candidates are the two shared slices now being reachable
through both the package barrel and the package subpath (`./store/*`), or
`systemSlice` being pulled into the entry by the shared store barrel. Do not
move another domain until this is settled.

---

## 13. The quantity box the buying screens now share

The purchase order form and the goods receipt read their quantity through the
shared parser and the stock screens use the shared box, so a decimal quantity is
one implementation instead of four. Measured with `npm run build:desktop` at the
tip before this change and at this one.

| Measurement | eb716cd (before) | After |
| --- | --- | --- |
| Largest chunk (raw) | 785.55 kB | 787.03 kB |
| Largest chunk (gzipped) | 242.41 kB | 242.80 kB |
| Shared package chunk (raw) | 54.41 kB | 54.54 kB |

+1.48 kB raw, +0.39 kB gzipped. Accounted for: `SignedQuantityInput` (new, used
by the stock adjustment) and the two new dictionary strings. `QuantityInput` and
`parseQuantityText` were already in the bundle for the till, so the four screens
that now use them add nothing. No new dependency, no route moved out of its lazy
chunk.
