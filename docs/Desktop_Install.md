# Desktop install: offline, self-contained, one folder

The desktop app ships as one Windows installer that needs nothing on the machine
beforehand: no Node, no MongoDB, no download during install. A shopkeeper runs it
and ends with a working till.

## What the installer carries

| Component | Version | Why |
| --- | --- | --- |
| `mongod.exe` | MongoDB Community 7.0.14 (SSPL-1.0) | the local database engine |
| `node.exe` | Node.js 22.24.0 (MIT) | runs the provisioning bundle |
| `provision.cjs` + `migrations/` + `schema/` + `schemas/` | built from this repo | creates the instance, database, collections, indexes and encryption key, and installs the licence |

`scripts/desktop/fetch-vendor-binaries.mjs` pins both binaries by version and
SHA-256 and refuses anything else. `scripts/desktop/build-provisioner.mjs` builds
the provisioning bundle. Both run before `tauri build`; the installer build fails
if their output is missing, rather than shipping an installer that cannot
provision.

## Where the data lives

```
C:\SmartRetailOS\
  data\            mongod --dbpath: the database files
  logs\            mongod.log, mongod-start.log
  backups\         encrypted local backups
  config\          desktop.json, provisioning-state.json, mongod.cfg, master.key
```

That folder is the whole shop. Copy it and you have moved the shop; back it up and
you have backed up everything, including the encryption key without which the
encrypted fields cannot be read.

The default is defined once, in `packages/infrastructure/desktop-provisioning/src/paths.ts`
(`DEFAULT_DATA_ROOT`), mirrored in the Rust gate in `apps/desktop/src-tauri/src/main.rs`.
`SMART_RETAIL_DATA_ROOT` overrides it for a future variant. Nothing branches on
other drives, and the installer never creates, resizes or repartitions a disk.

## What happens during an install

1. **Pre-flight (nothing written).** The path must be an absolute folder that is
   not a drive root; the folder (or its nearest existing parent) must be writable;
   the volume must have the computed free space. On failure the installer stops
   with the exact message and no partial install.
2. **Folders and configuration.** `desktop.json` records the database URI, name,
   port and service name. A 96-byte encryption master key is generated once and
   never regenerated.
3. **Instance.** `mongod.exe` starts on `127.0.0.1:27017` (journaling on, bound to
   loopback only) and is registered as the Windows service `SmartRetailOS-MongoDB`
   so the till works after a reboot with nobody logged in.
4. **Schema.** Every migration in `packages/infrastructure/mongodb/migrations` runs
   in registry order through the same `MigrationRunner` the repo uses: 73
   collections and 133 indexes today.
5. **Verification.** The live database is compared with
   `schema/expected-schema.json`, which is generated from the migrations. A missing
   collection or index fails the install instead of shipping a half-made database.
6. **State.** `provisioning-state.json` records what was applied, so the app can
   tell an installed machine from an empty folder.

The free-space number is computed, not chosen: engine baseline (measured: an empty
`dbpath` is 314,829,640 bytes on this mongod build, rounded up to 320 MiB) +
documents + indexes from the schema + 25% headroom, for one branch trading a year.
The installer prints the breakdown.

## Starting, upgrading, uninstalling

- **Start.** The Rust shell checks the data folder before showing a window; the
  frontend repeats the check through `data_root_status`. If the folder, the
  database files or the permissions are gone, the app stops with a message and
  does not create a second, empty database.
- **Upgrade.** Run the new installer. It runs the same pre-flight, keeps the
  existing configuration and encryption key, applies only new migrations, and
  never drops a collection. Re-provisioning over live data is exercised by the
  offline proof.
- **Uninstall.** Removes the program and stops the service. The data folder is
  kept and the uninstaller says so. Deleting it is a deliberate act by the owner,
  after a backup.

## The licence file

A shop with no internet must be able to sell on the first day, so the signed
licence travels with the installer.

- Format: `OfflineLicenseFile` from `packages/domain/billing/src/licensing/offline-license.ts`
  (Ed25519 over the canonical JSON of `payload`). The provisioning code does not
  define a second format; it calls `verifyOfflineLicense` from that package.
- Supply it as `license.json` next to the setup executable, or pass
  `--license <path>` to the provisioner. It is verified against the platform
  public key the build carries (`SMART_RETAIL_LICENSE_PUBLIC_KEY` /
  `SMART_RETAIL_LICENSE_KEY_ID`), then copied byte for byte to
  `C:\SmartRetailOS\config\license.json` with owner-only permissions.
- Never edited afterwards. An install or upgrade that finds a valid licence keeps
  it; replacing one is deliberate (`--replace-license`), which is what a renewal
  is.
- A file whose payload was edited, or that is signed by another key, is refused
  and nothing is written. A licence supplied without a public key in the build is
  also refused: an unverifiable licence is worse than none.

## Cloud is configuration, not code

The desktop runs with no account anywhere. `desktop.json` has an optional `cloud`
section; when `atlasUri`, `supabaseUrl` and `supabaseKey` are absent, no cloud
variable is set and the offline proof fails if anything reaches the network. When
they are present they are additive: the local database stays authoritative, and
backup upload and realtime sync use them.

## Verification: what runs where

Verified in the repository (no Windows needed): the provisioning bundle provisions
a real instance (73 collections, 133 indexes); the offline proof sells, prints,
queues, reconciles, upgrades and refuses a missing data folder with every
non-loopback connection blocked; the schema manifest matches a fresh recording of
the migrations; the gate, footprint, guard and configuration have tests.

**Not verified anywhere yet: everything below needs a real Windows machine.**
This is the checklist, with what success and failure look like.

### Running the check on a real machine

`scripts/desktop/verify-windows-install.ps1` is the tester's script. It runs the
app's own installation check (`doctor.cjs`, shipped in the installer) against the
installed machine and prints one verdict line.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\desktop\verify-windows-install.ps1
```

It checks, in order: the program and bundled engine are present, the database
service is running, no network adapter is up (refuses to run with the network on,
because then the offline claim is untested), and then the installation check reads
the company row from the local database and prints the currency, language and
timezone it found. It ends with `RESULT: PASS` or `RESULT: FAIL`, and names the
step that failed and what to do. The last step, what the till header actually
shows, is printed as a MANUAL instruction because a script cannot read the
screen.

### Checklist for a tester (clean Windows 10 and 11 VM, no Node, no MongoDB, network cable out)

1. **Install.** Run `Smart Retail OS_0.1.0_x64-setup.exe`.
   - Success: elevation prompt, then a normal install; the last page shows the app.
   - Failure to watch for: any request to install Node or MongoDB, or a download.
     There must be none.
2. **Gate refusal.** Before installing, fill the disk so less than ~1.2 GB is free
   (or deny write access to `C:\`). Run the installer.
   - Success: a message naming the required size and the free size, and the
     install stops with no `C:\SmartRetailOS` created.
   - Failure: the folder exists afterwards, or the install continues.
3. **Provisioned state.** After a successful install, `C:\SmartRetailOS` contains
   `data`, `logs`, `backups`, `config`; `config\desktop.json`,
   `config\provisioning-state.json` and `config\master.key` exist.
   - Failure: `data` is empty, or `provisioning-state.json` is missing.
4. **Service.** `sc query SmartRetailOS-MongoDB` reports `RUNNING`.
   - Failure: the service is absent (elevation or path problem) or stopped.
5. **Reboot without a login.** Reboot, do not log in, wait, then log in and start
   the app.
   - Success: the app starts and the database answers without a manual start.
   - Failure: the app shows the "cannot start" message; check
     `C:\SmartRetailOS\logs\mongod-start.log`.
6. **Offline sale.** With the network cable out: log in, sell an item, take cash.
   - Success: the sale completes, the receipt prints (or the digital fallback
     appears), the stock count drops.
   - Failure: an error mentioning `Document failed validation` means a validator
     and a repository disagree; capture the message.
7. **Data survives uninstall.** Uninstall.
   - Success: the uninstaller says the data folder was kept, and
     `C:\SmartRetailOS\data` still holds the database files.
   - Failure: the folder is gone. Stop and report; that is data loss.
8. **Upgrade keeps data.** Install an older build, sell something, install the new
   build.
   - Success: the sale is still there and the app starts normally.
   - Failure: an empty product list or a re-run migration error.
9. **Missing data folder refuses to start.** Rename `C:\SmartRetailOS` to
   `C:\SmartRetailOS.bak`, start the app.
   - Success: a message saying the data folder is missing, the app does not open a
     window into an empty shop, and no new database folder appears.
   - Failure: the app starts with zero products, or silently creates `data` again.
10. **Printer.** Print a receipt on the shop's actual printer.
    - Success: Arabic and English render correctly and the drawer opens.
    - Failure: bytes reach the spooler but the paper is blank (wrong driver or
      code page); capture the printer model.
