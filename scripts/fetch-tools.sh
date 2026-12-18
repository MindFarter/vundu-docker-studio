#!/usr/bin/env bash
# Downloads the pinned open-source CLI tools into tools/bin and verifies every SHA-256.
# To upgrade a tool: change its version + hash below, then update CHANGELOG.md and THIRD_PARTY_NOTICES.md.
set -euo pipefail
cd "$(dirname "$0")/.."
DEST=tools/bin; mkdir -p "$DEST"

case "$(uname -m)" in
  x86_64|amd64) A=amd64 ;;
  aarch64|arm64) A=arm64 ;;
  *) echo "Unsupported CPU: $(uname -m)"; exit 1 ;;
esac

DECOMPOSE_V=1.11.8; LSTAGS_V=1.2.23; PUSHRM_V=1.9.0; KOOL_V=3.11.0
declare -A SHA=(
  [decompose-amd64]=428fcd3866af2b318a8dde8e968185c5cd59a1acdc6415e03d624873038b4a69
  [decompose-arm64]=c75db2a4907266592a2967529ec61773fa118970a560b31e60ec383e11b20b5d
  [lstags-amd64]=7603585398d0237b30ccffccd8db2c83290cd7bbe6e08648406b3272a3bfd662
  [pushrm-amd64]=2f48649ce6c6aba1656a0fb3fc7a82971caf8ece7d86e6eed3d10c106d20fac8
  [pushrm-arm64]=4509cbc5b25c2ca60d2287048265ba21247a5b01bbd16d88546ecf1db53f143a
  [kool-amd64]=2d0d884616d4ef89d0674c63db59dd2f932973ce9b89327104dfb654cb4a6441
  [kool-arm64]=168500917370c91452d66651fd81d226cfe05567fd8bb76423907d14190a407c
)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

get() { # name url
  local key="$1-$A" url="$2" out="$TMP/$1.dl"
  [ -n "${SHA[$key]:-}" ] || { echo "SKIP $1: no $A build is pinned"; return 1; }
  curl -fsSL --retry 4 --retry-all-errors --retry-delay 2 "$url" -o "$out" || { echo "DOWNLOAD FAILED for $1 ($url). Check your internet connection and try again."; exit 1; }
  [ "$(sha256sum "$out" | cut -d' ' -f1)" = "${SHA[$key]}" ] || { echo "CHECKSUM MISMATCH for $1. Not installing."; exit 1; }
  echo "ok  $1"
}

D=https://github.com
if get decompose "$D/s0rg/decompose/releases/download/v$DECOMPOSE_V/decompose_v${DECOMPOSE_V}_linux_$([ $A = amd64 ] && echo x86_64 || echo arm64).tar.gz"; then
  tar xzf "$TMP/decompose.dl" -C "$TMP" decompose && install -m755 "$TMP/decompose" "$DEST/decompose"; fi
if get lstags "$D/ivanilves/lstags/releases/download/v$LSTAGS_V/lstags-linux-v$LSTAGS_V.tar.gz"; then
  tar xzf "$TMP/lstags.dl" -C "$TMP" lstags && install -m755 "$TMP/lstags" "$DEST/lstags"; fi
if get pushrm "$D/christian-korneck/docker-pushrm/releases/download/v$PUSHRM_V/docker-pushrm_linux_$A"; then
  install -m755 "$TMP/pushrm.dl" "$DEST/docker-pushrm"; fi
if get kool "$D/kool-dev/kool/releases/download/$KOOL_V/kool-linux-$A"; then
  install -m755 "$TMP/kool.dl" "$DEST/kool"; fi
echo "Tools ready in $DEST"
