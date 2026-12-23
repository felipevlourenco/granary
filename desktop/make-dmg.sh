#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 || $# -gt 2 || $1 != *.dmg || ( $# -eq 2 && $2 != *.zip ) ]]; then
  echo "Usage: bash desktop/make-dmg.sh /path/to/Granary.dmg [/path/to/update.zip]" >&2
  exit 2
fi
destination=$1
update_zip=${2:-}
identity=${GRANARY_SIGNING_IDENTITY:-}
keychain=${GRANARY_SIGNING_KEYCHAIN:-}
if [[ -n "$identity" && -z "$keychain" || -z "$identity" && -n "$keychain" ]]; then
  echo "Developer ID signing requires both a signing identity and its keychain." >&2
  exit 1
fi
if [[ -n "$update_zip" && -z "$identity" ]]; then
  echo "A macOS update archive requires Developer ID signing and notarization." >&2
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

notarize() {
  local artifact=$1 submit_exit=0 status submission
  xcrun notarytool submit "$artifact" --keychain "$keychain" --keychain-profile granary-notary \
    --wait --timeout 1h --output-format json > "$scratch/notary.json" || submit_exit=$?
  status=$(/usr/bin/plutil -extract status raw -o - "$scratch/notary.json" 2>/dev/null || true)
  submission=$(/usr/bin/plutil -extract id raw -o - "$scratch/notary.json" 2>/dev/null || true)
  if [[ "$submit_exit" != 0 || "$status" != Accepted ]]; then
    echo "Apple did not accept $(basename "$artifact") (${status:-no status}, submission ${submission:-unknown})." >&2
    if [[ -n "$submission" ]]; then
      xcrun notarytool log "$submission" --keychain "$keychain" --keychain-profile granary-notary || true
    fi
    exit 1
  fi
}

mkdir "$scratch/volume"
staged_app="$scratch/volume/Granary.app"
/usr/bin/ditto "$bundle" "$staged_app"
if [[ -n "$update_zip" ]]; then
  zip="$scratch/Granary.zip"
  /usr/bin/ditto -c -k --sequesterRsrc --keepParent "$staged_app" "$zip"
  notarize "$zip"
  xcrun stapler staple "$staged_app"
  xcrun stapler validate "$staged_app"
  /usr/bin/codesign --verify --deep --strict "$staged_app"
  # Put the stapled app in a fresh archive so it can also be opened offline.
  /usr/bin/ditto -c -k --sequesterRsrc --keepParent "$staged_app" "$scratch/Granary-update.zip"
fi

ln -s /Applications "$scratch/volume/Applications"
dmg="$scratch/Granary.dmg"
/usr/bin/hdiutil create -srcfolder "$scratch/volume" -volname Granary -format UDZO "$dmg"
/usr/bin/hdiutil verify "$dmg"

if [[ -n "$identity" ]]; then
  /usr/bin/codesign --sign "$identity" --keychain "$keychain" --timestamp "$dmg"
  notarize "$dmg"
  xcrun stapler staple "$dmg"
  /usr/bin/codesign --verify "$dmg"
fi

mv "$dmg" "$destination"
if [[ -n "$update_zip" ]]; then
  mv "$scratch/Granary-update.zip" "$update_zip"
fi
