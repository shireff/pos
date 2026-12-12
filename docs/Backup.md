# Backup

One file, replaced, plus the one it replaced. This document describes that file,
the second generation beside it, the three moments it is written, how a shop gets
its data back from it, and the copy the master panel holds for each client.

The multi-file backup lane (`packages/application/backup`, `_backup_manifests`,
retention, cloud upload queue) still exists and is unchanged. This is the other
thing: the backup a shop actually relies on day to day.

## The file

```
<data root>/backups/clients/<companyId>/shop-backup.posbak          the current backup
<data root>/backups/clients/<companyId>/shop-backup.posbak.prev     the one it replaced
```

Two files, not a pile. The previous generation exists so that a mistake shipped
in tonight's data still has yesterday, and so a restore can be pointed at the
older one.

On a desktop install the data root is the product folder (`C:\SmartRetailOS`), so
the file sits next to the database it protects: one folder is the whole shop. On
the server every client has its own folder under the same root, which is also
what the master panel reads.

The company is in the path on purpose. The same code runs in both places, and one
rule that is right in both is worth more than a shorter path on the desktop.

### Format

```
"SROSBK01" (8 bytes) | header length (4, big endian) | header JSON | body
```

- The header is plain JSON and is readable **without the key**: when it was
  written, why, which company, the backup key id, the collections and their row
  counts, the body length, and the SHA-256 of the body.
- The body is `AES-256-GCM(gzip(snapshot))` stored as `iv(12) | tag(16) | ciphertext`.

So the screen can say "last night, because of the daily run, 12,345 rows" even if
the key file has gone missing, and a truncated or edited file is caught by the
length check and the checksum before anything is decrypted.

### Replaced, never appended

Every write goes to `shop-backup.posbak.writing`, is fsynced, and is then renamed
over the target. Before the rename, the file being replaced is moved into
`.prev`: a hard link where the filesystem has them (same bytes, no copy), a copy
through a temporary name where it does not, so a FAT stick still gets its previous
generation. A power cut mid-write leaves the current file in place and at most one
abandoned temporary, which the next run deletes.

Each successful run therefore ends with the new file current and the file it
replaced as the previous generation. A third run pushes the second into that slot
and lets the first go: exactly one step back, by design.

### Every run is a full snapshot

An incremental file makes sense only as part of a chain. A single file that is
replaced cannot be a chain: restoring an incremental file alone would bring back a
fraction of the shop and say nothing about the rest. The rolling file is therefore
always complete.

### The key

`BackupKeyProvider` derives the AES key from a passphrase kept beside the database
(`<data root>/config`, override with `BACKUP_KEY_DIR`), never from the live
database key, and never generated fresh per process: a random key per boot would
make every previous backup unreadable. Rotating it makes older files unopenable,
which the restore path reports as "this backup cannot be opened with the key on
this machine" rather than as a damaged file.

## When it is written

| Trigger | Where it comes from |
| --- | --- |
| `daily` | The API's timer, at the shop's own daily time (default 02:00, `backup_settings.daily_at`) |
| `catch-up` | A daily backup that was missed because the app was closed at the scheduled time; taken when the app next opens |
| `settings-change` | After any successful settings write (`/api/v1/settings/...`), debounced in the app and coalesced in the API |
| `app-close` | The app sends one last request as the window closes |
| `manual` | "Back up now" on the backup screen |
| `restore` | Recorded in the run log when a restore happens |

The daily rule is "has the last scheduled time passed since the last good backup",
not "has it been 24 hours". A shop that shuts at six and opens at nine missed 2am
entirely; on the 24-hour rule it would never be backed up.

### One writer

Runs are serialised. A trigger that arrives while a run is in flight is
remembered once, and runs as soon as the current one finishes: three triggers
within a second produce two runs, not three, and never two writers over one file.
The process-wide service instance is what makes this hold across routes.

A failed run is recorded, not thrown: the caller is usually a lifecycle event
(a settings save, the app closing) that must not fail because the disk was busy.
The screen reads the run log and says what went wrong, and the previous good file
is still there.

### The run log

`backup_runs`: one row per attempt (trigger, started, finished, ok, rows, size,
checksum, error), the newest 50 kept per company. This is what the screen reads to
show "the last attempt failed" next to "last good backup".

## Restoring

`POST /api/v1/backups/rolling/restore` with `{"confirmText":"RESTORE","generation":"current"}`,
where `generation` is `current` or `previous`. The screen offers a button per
generation, each with the timestamp it would put back, and the confirmation dialog
names which one.

- The word is checked in the application layer, not only in the route.
- A missing file and a damaged file are refused before the shop's data is touched.
- The checksum and the GCM tag must both agree, and the key must be this machine's.
- The app must be restarted afterwards (`requiresRestart: true`).
- Restore stays available while the account is locked (data-safety carve-out,
  BR-BAK-004).

## The master panel

`GET /api/platform-admin/clients/:companyId/backup` shows the client's backup as
the server holds it, plus its recent runs. `POST .../backup` writes one now;
`.../backup/download` hands over the encrypted file; `.../backup/restore` puts it
back, and needs a written reason and the client's id typed into the confirmation.

**What that copy is.** It is the client's data as it has reached the server: the
server runs the same rolling backup over that client's synced data. It is not the
shop's disk. Rows that have not synced are not in it, and the panel says so
instead of implying a completeness it does not have. The shop's own file remains
the complete copy.

The downloaded file is encrypted with the client's own key, which the server does
not hold: a download is a file to keep safe or hand back to the shop, not something
the master can read.

## Permissions

| Action | Code |
| --- | --- |
| Read the file's facts and the run log | any signed-in user of the tenant |
| Back up now (the button) | `backup.trigger_manual` |
| Change the daily time or the toggles | `backup.configure_schedule` |
| Restore | `backup.restore` |

The lifecycle triggers (session catch-up, settings change, app close) need only a
signed-in user: they are the terminal taking care of its own shop, not a user
asking for a privilege. A cashier's till must still be able to back the shop up on
the way out.

## Known limits

- **Closing the app is a request, not a guarantee.** The last backup on close is a
  `keepalive` request from the window; the API runs in its own process and finishes
  the write. If the machine loses power, that run does not happen and the previous
  good file is what remains.
- **One step back.** Two files: the current backup and the one before it. A restore
  recovers either, and nothing older. If a shop needs a deeper history, that is a
  decision to take deliberately, not something to grow by accident.
- **The master copy depends on sync.** See above.
- **No push from the shop to the server.** The server's copy is the server's own
  run over synced data; the shop does not upload its file.
