#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 || $1 != *.dmg ]]; then
  echo "Usage: bash desktop/make-dmg.sh /path/to/Granary.dmg" >&2
  exit 2
fi
destination=$1
identity=${GRANARY_SIGNING_IDENTITY:-}
keychain=${GRANARY_SIGNING_KEYCHAIN:-}
if [[ -n "$identity" && -z "$keychain" || -z "$identity" && -n "$keychain" ]]; then
  echo "Developer ID signing requires both a signing identity and its keychain." >&2
  exit 1
fi
bundle=out/Granary-darwin-arm64/Granary.app
if [[ ! -x "$bundle/Contents/MacOS/Granary" ]] || [[ "$(uname -m)" != arm64 ]]; then
  echo "Run pnpm package on Apple Silicon before creating the DMG." >&2
  exit 1
fi

if [[ -n "$identity" ]]; then
  /usr/bin/codesign --verify --deep --strict \
    -R='anchor apple generic and certificate leaf[field.1.2.840.113635.100.6.1.13] exists' "$bundle"
fi

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/volume"
/usr/bin/ditto "$bundle" "$scratch/volume/Granary.app"
ln -s /Applications "$scratch/volume/Applications"
dmg="$scratch/Granary.dmg"
/usr/bin/hdiutil create -srcfolder "$scratch/volume" -volname Granary -format UDZO "$dmg"
/usr/bin/hdiutil verify "$dmg"

if [[ -n "$identity" ]]; then
  /usr/bin/codesign --sign "$identity" --keychain "$keychain" --timestamp "$dmg"
  submit_exit=0
  xcrun notarytool submit "$dmg" --keychain "$keychain" --keychain-profile granary-notary \
    --wait --timeout 1h --output-format json > "$scratch/notary.json" || submit_exit=$?
  status=$(/usr/bin/plutil -extract status raw -o - "$scratch/notary.json" 2>/dev/null || true)
  submission=$(/usr/bin/plutil -extract id raw -o - "$scratch/notary.json" 2>/dev/null || true)
  if [[ "$submit_exit" != 0 || "$status" != Accepted ]]; then
    echo "Apple did not accept the DMG (${status:-no status}, submission ${submission:-unknown})." >&2
    if [[ -n "$submission" ]]; then
      xcrun notarytool log "$submission" --keychain "$keychain" --keychain-profile granary-notary || true
    fi
    exit 1
  fi
  xcrun stapler staple "$dmg"
  /usr/bin/codesign --verify "$dmg"
fi

mv "$dmg" "$destination"
