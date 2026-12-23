<div align="center">
  <img src="docs/assets/granary-icon.png" width="88" height="88" alt="">
  <h1>Granary</h1>
  <p><strong>Offline personal finance for Mac</strong></p>
  <p>Track spending, plan budgets, and keep receipts on your Mac.</p>
  <p>
    <a href="https://felipevlourenco.github.io/granary/#download"><strong>Download for Mac</strong></a>
    · <a href="https://felipevlourenco.github.io/granary/">Website</a>
    · <a href="https://github.com/felipevlourenco/granary/releases">Release notes</a>
  </p>
  <p>Apple Silicon · macOS 13 Ventura or later · English and Brazilian Portuguese</p>
</div>

![Granary dashboard with demo spending totals, category breakdowns, and account balances](docs/assets/dashboard.webp)

## Install Granary

1. Get the latest disk image from the [Granary download page](https://felipevlourenco.github.io/granary/#download).
2. Open the `.dmg` and drag Granary into Applications.
3. Launch Granary and create a profile, or choose the demo to explore with synthetic data.

Release installers are signed with Developer ID and notarized by Apple.

## What you can do

- **Follow your money.** Track income, expenses, transfers, credit cards, and account balances.
- **Plan ahead.** Build monthly and yearly budgets and compare planned spending with what you spent.
- **Track investments.** Follow investment balances and work with EUR, BRL, and USD.
- **Keep the paperwork.** Attach PDF receipts and invoices, follow due dates, and see planned bills in your budget.
- **Work offline.** Use separate local profiles and save a backup you can restore on another Mac.

## Profiles and imports

Create an empty profile or choose synthetic demo data in the profile picker. Use the profile button in the header to switch profiles. Granary reopens the last active profile.

Each profile has its own PGlite database under `granary/profiles` in Granary's macOS application support directory.

The profile picker can import a legacy Numbers export into a new profile. Select the folder containing the monthly CSVs, `plano-de-contas.csv`, `real.csv`, and `previsto.csv`. Use Settings to import a Previsto CSV for a year with no budget or export the active profile's finance data.

## PDFs and reminders

Attach PDFs from a transaction’s paperclip or from an invoice. Open **Documents** to create and manage invoices and find receipts. Planned invoices appear in the budget, and due reminders appear in the header bell using the active profile’s time zone.

Granary keeps PDF bytes in each profile’s `documents` directory and keeps the metadata, links, and reminder read state in its PGlite database. Preview and download work offline. The PDF limit is 10 MiB per file and 200 MiB per profile.

## App updates

The signed Apple Silicon app checks GitHub Releases in the background and downloads updates when a connection is available. Granary applies a downloaded update when you quit normally. Open Granary again to use the new version. You can keep using the current version offline.

Updates replace the app bundle. Your local profiles and PDF files stay in Application Support. If the new version needs to upgrade a profile database, Granary uses its existing checkpoint and recovery process.

If you installed Granary before automatic updates were added, replace it once from the latest [signed DMG](https://github.com/felipevlourenco/granary/releases).

## Automatic exchange rates

In **Settings → Automatic exchange rates**, save your own ExchangeRate-API key to enable updates for all profiles on this installation. Granary protects the key using macOS Keychain-backed storage and requests EUR rates for BRL and USD from 06:00 UTC each day while running. Profiles use their saved rates offline, including after you remove the key.

## Back up and restore a profile

In **Settings → Profile backup**, choose **Save backup** and select where to save the `.granarybackup` file. It includes the profile’s ledger, preferences, invoices, reminder read state, and ready PDF attachments. The archive is readable by anyone who has the file.

In the profile picker, enter a new name, select **Restore from a Granary backup**, and choose the file. Granary validates it offline and adds a separate profile. You can open the restored profile from the list.

Before a database schema upgrade, Granary saves a checkpoint of the profile’s database and PDFs in Application Support. It upgrades a separate copy and checks that it opens before switching to it. If the upgrade fails, the original profile can still be opened with the previous app version. Granary retains the most recent checkpoint.

## Run the desktop demo

Build on Apple Silicon macOS with Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm package
```

Open `out/Granary-darwin-arm64/Granary.app`. The development bundle includes Electron, Next.js, PGlite, and its font. It runs without a Node.js or PostgreSQL installation.

To test with a separate registry and profile directory, launch the bundle's executable with `--user-data-dir=/absolute/path/to/empty-directory`.

Run `pnpm test` for the unit and profile database checks. Run `pnpm build` followed by `pnpm test:e2e` to exercise the app in the bundled Electron with a disposable demo profile.

## One-time transfer from Granaflow

Run the exporter from this repository on an operator machine with Node.js 24 and the locked dependencies from `pnpm install --frozen-lockfile`. Use a synthetic Granaflow database for the first run. The exporter supports Granaflow ledgers with `0031_notification_reads` or `0032_category_paid_once`. It preserves monthly payment settings when present.

Set `GRANAFLOW_TRANSFER_DATABASE_URL` to a direct PostgreSQL connection for a read-only role. For hosted PDFs, set `GRANAFLOW_TRANSFER_S3_ENDPOINT` to the HTTPS origin and supply `GRANAFLOW_TRANSFER_S3_BUCKET`, `GRANAFLOW_TRANSFER_S3_ACCESS_KEY_ID`, and `GRANAFLOW_TRANSFER_S3_SECRET_ACCESS_KEY` for read-only access. `GRANAFLOW_TRANSFER_S3_REGION` defaults to `auto`. For a synthetic or already-downloaded fixture directory, pass `--pdf-dir` pointing to the directory containing `ready/<storage-key>` files.

```sh
pnpm transfer:export --owner synthetic-amber --dataset rehearsal --out /path/to/rehearsal.granarybackup --pdf-dir /path/to/fixture-pdfs
```

Pass the exact Granaflow owner ID and a stable dataset label. The exporter takes a repeatable-read snapshot and reports its cutoff, scoped counts, verified PDF inventory, and skipped upload states. It preserves ledger IDs and transaction order, records transaction provenance, and generates fresh PDF storage keys. The archive excludes web auth data and unfinished uploads and is readable by anyone who has the file.

In Granary’s profile picker, enter a new name, select **Restore from a Granary backup or transfer**, and choose the archive. Granary checks the restored records, month-end balances by account and currency, investment values, budget totals, invoice allocations, and PDF hashes before adding the profile. Keep the export until reconciliation is complete. A production run requires agreement on the owner and cutoff.

## Contributing

Open changes as pull requests against `main`. Use a Conventional Commit title such as `feat: add a profile picker` and squash-merge after the **PR checks** job passes. Keep the validated title in the squash commit.

Every squash merge creates a Git tag and GitHub Release. A breaking marker such as `feat!:` or a `BREAKING CHANGE:` footer increments the major version. Features increment the minor version. Fixes, performance changes, docs, and other changes increment the patch version. The first release starts from the virtual baseline `v0.0.0`.

New releases include a `Granary-<version>-macOS-arm64.dmg` for Apple Silicon Macs. Open the image and drag Granary into Applications. The release workflow signs the app and image with Developer ID and publishes the DMG after Apple notarizes it and the ticket is stapled. Local packages built without signing credentials are development builds.

The workflow also publishes an update ZIP containing the signed, notarized app and a feed with its version, download URL, size, and SHA-256 digest. The installer, ZIP, and feed are uploaded before GitHub makes the release public.

To check an automatic update, start with the previous updater-enabled build installed in Applications. Open a test profile while online so Granary can download the release in the background. Quit normally, reopen Granary, and check the version in **Granary → About Granary**. Open the same profile offline and confirm that its ledger and PDFs are still available.

## GitHub Pages

The [live Granary site](https://felipevlourenco.github.io/granary/) publishes from `main` → `/docs`. Edit [docs/index.html](docs/index.html) to update the product page. The site picks up the macOS installer from the latest GitHub Release.
