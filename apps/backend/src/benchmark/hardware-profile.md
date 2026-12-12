# NFR-1 Reference Hardware Profile

The machine that defines "low-end hardware" for the POS sale performance gate, plus the procedure
for producing a measurement that is allowed to count as evidence for it.

**Phase:** 19 — Performance Optimization.
**Gate:** NFR-1 — POS sale completion (scan-to-receipt) under **300ms**; `CHECKLIST.md` writes the
gate as **p99 < 300ms** on this profile.

---

## 1. Where this profile comes from

| Source | What it fixes |
| --- | --- |
| `docs/PRD.md` (NFR-1) | POS sale completion (scan-to-receipt) under 300ms on target low-end hardware |
| `plan/phase-19-performance-optimization/TODO.md` | "Define low-end hardware profile: Intel Celeron equivalent, 4GB RAM, HDD (not SSD)" |
| `docs/Testing.md` §10 | Benchmarks run against the baseline device profile, not the developer's machine |
| `docs/Configuration_System.md` (`performance.lowEndHardwareProfile`) | The profile is build/test-time reference configuration, "defined against NFR-1" |
| `docs/PRD.md` (NFR-5) | Desktop targets Windows at launch |
| `docs/Database.md`, `apps/*/package.json` | Local MongoDB, Tauri desktop shell, Capacitor Android app |
| `docs/Reports.md` §7, `docs/Implementation_Pipeline.md` | The low-end NFR also governs export streaming and report generation |

The numeric profile below is the concrete machine those sources point at. The phase specifies the
class (Celeron, 4 GB, HDD); this document pins the rest so two runs can be compared.

---

## 2. The reference machine (desktop — the NFR-1 target)

| Component | Specification | Why it is specified |
| --- | --- | --- |
| CPU | Intel Celeron N4020-class: 2 cores / 2 threads, ~1.1 GHz base, ~2.8 GHz burst | The phase's "Intel Celeron equivalent". Any Celeron-class 2-core part is an acceptable stand-in if the exact model is recorded with the result. |
| RAM | 4 GB DDR4 (~3.5 GiB usable after firmware/OS reservations) | Phase TODO. The OS, the Tauri shell, the backend and MongoDB all share it. |
| Storage | 500 GB 5400 rpm 2.5" SATA HDD (not SSD) | Phase TODO. Random I/O is the dominant difference from a developer laptop; do not substitute an SSD for a "close enough" run. |
| GPU | Intel UHD Graphics 600 (shared system memory) | Integrated, no discrete GPU. |
| Display | 1366×768 | The resolution the cashier UI is expected to render at on this class of machine. |
| OS | Windows 10 or Windows 11, 64-bit, Home edition | PRD NFR-5: Windows at launch. |
| App shell | Tauri desktop build; WebView2 | `apps/desktop` is a Tauri + Vite app. |
| Backend runtime | Node.js 22 LTS | Matches the runtime the repository is developed and tested against. |
| Local database | MongoDB 6.x, single node, on the same HDD, default configuration (not tuned) | `docs/Database.md`: MongoDB is the local, offline-first store on Desktop. Tuning the cache or moving the data directory to a faster device changes the measurement. |
| Network | No LAN or internet dependency for the sale path | The POS must complete a sale offline (PRD offline-first requirement). |
| Peripherals | ESC/POS thermal printer over USB; USB HID barcode scanner; printer-triggered cash drawer | The receipt and drawer are part of "scan-to-receipt"; see §5 for what the harness covers. |

**Android baseline:** `TESTS.md` also names a low-end Android target. This phase's TODO defines
only the desktop machine, and no Android baseline is recorded anywhere in the repository. Until a
product decision pins one, Android performance numbers are indicative only. This is an open item,
not a completed one.

---

## 3. Indicative only: what a non-reference machine may and may not say

This sandbox, a CI container, and a developer laptop are **not** the reference machine. A run on
any of them produces **indicative numbers only**:

- they may be reported as "how the code behaves on this machine";
- they may **not** be presented as NFR-1 evidence, as a passed or failed performance gate, or as a
  regression baseline;
- a comparison across machines is not meaningful unless both are the reference profile.

The harnesses enforce the labelling, not just the documentation: every result prints
`INDICATIVE ONLY` together with the environment it ran on, and when the machine does not match the
profile the NFR-1 verdict is reported as **not evaluable** rather than "met" or "missed"
(`apps/backend/src/benchmark/benchmark-environment.ts`, `INDICATIVE_ONLY_NOTICE`).

The harness can only check two things about the machine it runs on:

| Checked automatically | Must be confirmed by hand |
| --- | --- |
| CPU core count (≥ 2) | Storage type (HDD, not SSD) |
| Installed RAM (≥ 3.5 GiB usable) | Operating system and edition |
| CPU model, Node version, platform, load average (recorded with the result) | MongoDB version and configuration |

A run that passes the two automatic checks is still not gate-grade until the manual column is
recorded next to it.

---

## 4. Producing a gate-grade measurement

1. Provision the machine in §2. Do not substitute an SSD, extra RAM or a tuned database.
2. Fresh OS image, only the application, MongoDB and the Node runtime installed.
3. Seed a realistic dataset: a full product catalog, stock across the branch warehouses, and at
   least 12 months of completed orders. (The repository ships no such seed; see §6.)
4. Run the harnesses:

   ```
   RUN_BENCHMARKS=1 npx vitest run apps/backend/src/benchmark
   ```

5. Record the whole harness output verbatim with the result — it carries the environment, the
   dataset shape, both passes and the gate verdict.
6. The gate is met only when p99 is under 300ms in both the cold and the warm pass, on a machine
   whose profile checks pass and whose manual column is filled in.

---

## 5. What the harness measures, and what it does not

`pos-sale-benchmark.ts` times `CreateSaleCommand.execute()` until the `OrderCompleted` event is
returned, with in-memory adapters and a realistic catalog, stock and order history.

Covered: idempotency lookup, tender validation, per-line stock deduction, order persistence, event
emission, tax-rule evaluation.

Not covered, and therefore not evidence for the rest of the NFR-1 budget: MongoDB round trips, the
HTTP route, the cashier UI, barcode scan handling, receipt rendering and the printer. A gate-grade
number needs the full scan-to-receipt path measured on the reference machine; this harness covers
the backend half of it and says so in its own output.

---

## 6. Recorded indicative run (not NFR-1 evidence)

One run of both harnesses on the development sandbox, recorded here so the shape of the output is
known and so nobody mistakes it for a gate result.

**Machine:** 1 vCPU (Intel Xeon 6975P-C), 1.9 GiB RAM, Linux 7.3.4 x64, Node v22.24.0.
**Profile check:** fails — 1 core against 2, 1.9 GiB against 4 GB. Storage, OS and database
unconfirmed by hand, because they are the reference profile's (HDD, Windows, local MongoDB) and
this machine is none of them.
**Verdict printed by the harness:** NFR-1 gate NOT EVALUABLE.

POS sale path, 100 measured iterations per pass, 5,000 SKUs, 12,000 prior orders, 14% VAT:

| Pass | min | p50 | p95 | p99 | max | mean |
| --- | --- | --- | --- | --- | --- | --- |
| cold (fresh store per sale) | 0.073ms | 0.122ms | 0.394ms | 3.205ms | 3.409ms | 0.265ms |
| warm (one store, 20 warm-up sales) | 0.015ms | 0.027ms | 0.051ms | 0.057ms | 0.061ms | 0.030ms |

Report query path (in-memory read models, targets from `TESTS.md`):

| Report | target | p50 | p95 | p99 |
| --- | --- | --- | --- | --- |
| Daily sales summary, 1 branch, 1 month | 500ms | 1.411ms | 3.043ms | 5.540ms |
| Profit & loss, 12 months × 3 branches (36 calls) | 2000ms | 0.027ms | 0.032ms | 0.296ms |
| Branch comparison, 5 branches | 1000ms | 0.150ms | 0.913ms | 2.105ms |

**What these numbers may be used for:** showing that the harness runs, that it attributes time
per repository call, and that the sale path costs about 11 sequential adapter calls per sale
(6 fixed + 3 per basket line) — which is the shape a real MongoDB-backed run would pay network
round trips for. **What they may not be used for:** any claim about NFR-1, any comparison with the
reference machine, or any conclusion that the report targets are met. The absence of MongoDB from
the measurement is the difference between these numbers and the gate.

## 7. Known gaps in the profile itself

- No 12-month production-like dataset exists in the repository, so step 3 of §4 cannot be
  completed from what is committed. Until it exists, a reference-machine run measures the sale
  path against synthetic data, which understates index pressure on large collections.
- No Android baseline is defined (§2).
- No automated bundle-size or memory-profile harness exists in this phase's scope; those
  checklist items are separate from this profile.
