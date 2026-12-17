# Granary

Granary is an offline desktop finance app in development.

## Run the desktop demo

Build on Apple Silicon macOS with Node.js 24 and pnpm.

```sh
pnpm install --frozen-lockfile
pnpm package
```

Open `out/Granary-darwin-arm64/Granary.app`. The development bundle includes Electron, Next.js, PGlite, and its font. It runs without a Node.js or PostgreSQL installation and opens a synthetic demo profile with Dashboard and Transactions.

The local database lives in Granary's macOS application support directory under `granary/profiles/demo/db`. Edits persist after quitting. To test with a separate demo database, launch the bundle's executable with `--user-data-dir=/absolute/path/to/empty-directory`.

## Contributing

Open changes as pull requests against `main`. Use a Conventional Commit title such as `feat: add a profile picker` and squash-merge after the **PR checks** job passes. Keep the validated title in the squash commit.

Every squash merge creates a Git tag and GitHub Release. A breaking marker such as `feat!:` or a `BREAKING CHANGE:` footer increments the major version. Features increment the minor version. Fixes, performance changes, docs, and other changes increment the patch version. The first release starts from the virtual baseline `v0.0.0`.
