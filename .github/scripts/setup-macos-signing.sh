#!/usr/bin/env bash
set -euo pipefail

for name in MACOS_CERTIFICATE_P12_BASE64 MACOS_CERTIFICATE_PASSWORD APPLE_NOTARY_KEY_P8_BASE64 APPLE_NOTARY_KEY_ID APPLE_NOTARY_ISSUER_ID; do
  if [[ -z "${!name:-}" ]]; then
    echo "::error::Set the $name secret in the macos-release environment."
    exit 1
  fi
done

umask 077
scratch=$(mktemp -d "$RUNNER_TEMP/granary-signing.XXXXXX")
trap 'rm -rf "$scratch"' EXIT
keychain="$RUNNER_TEMP/granary-release-signing.keychain-db"
keychain_password=$(/usr/bin/openssl rand -hex 32)
echo "::add-mask::$keychain_password"

printf '%s' "$MACOS_CERTIFICATE_P12_BASE64" | /usr/bin/base64 -D > "$scratch/identity.p12"
printf '%s' "$APPLE_NOTARY_KEY_P8_BASE64" | /usr/bin/base64 -D > "$scratch/notary.p8"

/usr/bin/security create-keychain -p "$keychain_password" "$keychain"
/usr/bin/security set-keychain-settings -lut 21600 "$keychain"
/usr/bin/security unlock-keychain -p "$keychain_password" "$keychain"
/usr/bin/security list-keychains -d user -s "$keychain"
/usr/bin/security import "$scratch/identity.p12" -k "$keychain" -f pkcs12 \
  -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
/usr/bin/security set-key-partition-list -S apple-tool:,apple: -s -k "$keychain_password" "$keychain" >/dev/null

find_developer_id() {
  /usr/bin/security find-identity -v -p codesigning "$keychain" |
    awk '/"Developer ID Application: / { print $2 }'
}

identity=$(find_developer_id)
if [[ -z "$identity" ]]; then
  # The runner may need Apple's current Developer ID intermediate to validate the leaf.
  curl --fail --silent --show-error --location \
    https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer -o "$scratch/developer-id-ca.cer"
  /usr/bin/security add-certificates -k "$keychain" "$scratch/developer-id-ca.cer"
  identity=$(find_developer_id)
fi
if [[ ! "$identity" =~ ^[[:xdigit:]]{40}$ ]]; then
  echo "::error::The .p12 must provide exactly one valid Developer ID Application identity with its private key."
  exit 1
fi

xcrun notarytool store-credentials granary-notary --keychain "$keychain" \
  --key "$scratch/notary.p8" --key-id "$APPLE_NOTARY_KEY_ID" --issuer "$APPLE_NOTARY_ISSUER_ID"

{
  printf 'GRANARY_SIGNING_IDENTITY=%s\n' "$identity"
  printf 'GRANARY_SIGNING_KEYCHAIN=%s\n' "$keychain"
} >> "$GITHUB_ENV"
