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

## Contributing

Open changes as pull requests against `main`. Use a Conventional Commit title such as `feat: add a profile picker` and squash-merge after the **PR checks** job passes. Keep the validated title in the squash commit.

Every squash merge creates a Git tag and GitHub Release. A breaking marker such as `feat!:` or a `BREAKING CHANGE:` footer increments the major version. Features increment the minor version. Fixes, performance changes, docs, and other changes increment the patch version. The first release starts from the virtual baseline `v0.0.0`.

New releases include a `Granary-<version>-macOS-arm64.dmg` for Apple Silicon Macs. Open the image and drag Granary into Applications. The release workflow signs the app and image with Developer ID and publishes the DMG after Apple notarizes it and the ticket is stapled. Local packages built without signing credentials are development builds.
