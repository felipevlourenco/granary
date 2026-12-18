# Granary

Granary is an offline desktop finance app in development.

## Run the desktop demo

Build on Apple Silicon macOS with Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm package
```

Open `out/Granary-darwin-arm64/Granary.app`. The development bundle includes Electron, Next.js, PGlite, and its font. It runs without a Node.js or PostgreSQL installation.

Create an empty profile or choose synthetic demo data in the profile picker. Use the profile button in the header to switch profiles. Granary reopens the last active profile, including the demo from Phase 1 if it already exists.

Each profile has its own PGlite database under `granary/profiles` in Granary's macOS application support directory. To test with a separate registry and profile directory, launch the bundle's executable with `--user-data-dir=/absolute/path/to/empty-directory`.

The profile picker can import a legacy Numbers export into a new profile. Select the folder containing the monthly CSVs, `plano-de-contas.csv`, `real.csv`, and `previsto.csv`. Use Settings to import a Previsto CSV for a year with no budget or export the active profile's finance data.

## PDFs and reminders

Attach PDFs from a transaction’s paperclip or from an invoice. Open **Documents** to create and manage invoices and find receipts. Planned invoices appear in the budget, and due reminders appear in the header bell using the active profile’s time zone.

Granary keeps PDF bytes in each profile’s `documents` directory and keeps the metadata, links, and reminder read state in its PGlite database. Preview and download work offline. The PDF limit is 10 MiB per file and 200 MiB per profile.

## Back up and restore a profile

In **Settings → Profile backup**, choose **Save backup** and select where to save the `.granarybackup` file. It includes the profile’s ledger, preferences, invoices, reminder read state, and ready PDF attachments. The archive is readable by anyone who has the file.

In the profile picker, enter a new name, select **Restore from a Granary backup**, and choose the file. Granary validates it offline and adds a separate profile. You can open the restored profile from the list.

## One-time transfer from Granaflow

Run the exporter from this repository on an operator machine with Node.js 24 and the locked dependencies from `pnpm install --frozen-lockfile`. Use a synthetic Granaflow database for the first run. The exporter expects the Granaflow ledger schema through migration `0031_notification_reads`.

Set `GRANAFLOW_TRANSFER_DATABASE_URL` to a direct PostgreSQL connection for a read-only role. For hosted PDFs, set `GRANAFLOW_TRANSFER_S3_ENDPOINT` to the HTTPS origin and supply `GRANAFLOW_TRANSFER_S3_BUCKET`, `GRANAFLOW_TRANSFER_S3_ACCESS_KEY_ID`, and `GRANAFLOW_TRANSFER_S3_SECRET_ACCESS_KEY` for read-only access. `GRANAFLOW_TRANSFER_S3_REGION` defaults to `auto`. For a synthetic or already-downloaded fixture directory, pass `--pdf-dir` pointing to the directory containing `ready/<storage-key>` files.

```sh
pnpm transfer:export --owner synthetic-amber --dataset rehearsal --out /path/to/rehearsal.granarybackup --pdf-dir /path/to/fixture-pdfs
```

Pass the exact Granaflow owner ID and a stable dataset label. The exporter takes a repeatable-read snapshot and reports its cutoff, scoped counts, verified PDF inventory, and skipped upload states. It preserves ledger IDs and transaction order, records transaction provenance, and generates fresh PDF storage keys. The archive excludes web auth data and unfinished uploads and is readable by anyone who has the file.

In Granary’s profile picker, enter a new name, select **Restore from a Granary backup or transfer**, and choose the archive. Granary checks the restored records, month-end balances by account and currency, investment values, budget totals, invoice allocations, and PDF hashes before adding the profile. Keep the export until reconciliation is complete. A production run requires agreement on the owner and cutoff.

## Read-only Granaflow mirror

In the profile picker, start a new profile with **Read-only Granaflow mirror**. Enter the source HTTPS origin and an owner-scoped read-only token. Choose **Sync now** to check for a newer snapshot. The last verified snapshot opens offline. **Access…** lets you replace or forget the local token. The finance and document screens in the mirror are read-only, and the standalone profile remains independently editable.

The client uses `GET /api/granary-sync/v1/snapshot` with a bearer token. A successful response provides:

- `Content-Type: application/vnd.granary.snapshot` and an exact `Content-Length` for the uncompressed archive.
- `Granary-Revision`, a positive, strictly increasing integer per source owner, and `Granary-SHA256`, the lowercase SHA-256 of the entire archive. A revision must always return the same bytes.
- A complete Phase 5 transfer archive for that owner, including the cutoff and all ready PDFs. Use a stable dataset label and transaction identities across revisions. Granary checks the owner binding, records, balances, and PDFs before publishing the new generation.

The production Granaflow endpoint and token issuer are pending. To run the synthetic sync and isolation test, use `pnpm test tests/granaflow-sync.test.ts`.

## Contributing

Open changes as pull requests against `main`. Use a Conventional Commit title such as `feat: add a profile picker` and squash-merge after the **PR checks** job passes. Keep the validated title in the squash commit.

Every squash merge creates a Git tag and GitHub Release. A breaking marker such as `feat!:` or a `BREAKING CHANGE:` footer increments the major version. Features increment the minor version. Fixes, performance changes, docs, and other changes increment the patch version. The first release starts from the virtual baseline `v0.0.0`.

New releases include a `Granary-<version>-macOS-arm64.dmg` for Apple Silicon Macs. Open the image and drag Granary into Applications. The release workflow signs the app and image with Developer ID and publishes the DMG after Apple notarizes it and the ticket is stapled. Local packages built without signing credentials are development builds.
