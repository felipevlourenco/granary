#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $1 != *.dmg ]]; then
  echo "Usage: bash desktop/make-dmg.sh /path/to/Granary.dmg" >&2
  exit 2
fi
destination=$1
bundle=out/Granary-darwin-arm64/Granary.app
if [[ ! -x "$bundle/Contents/MacOS/Granary" ]] || [[ "$(uname -m)" != arm64 ]]; then
  echo "Run pnpm package on Apple Silicon before creating the DMG." >&2
  exit 1
fi

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/volume"
/usr/bin/ditto "$bundle" "$scratch/volume/Granary.app"
ln -s /Applications "$scratch/volume/Applications"
/usr/bin/hdiutil create -srcfolder "$scratch/volume" -volname Granary -format UDZO "$scratch/Granary.dmg"
/usr/bin/hdiutil verify "$scratch/Granary.dmg"
mv "$scratch/Granary.dmg" "$destination"
