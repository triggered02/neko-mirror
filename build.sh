#!/usr/bin/env bash
# Build a signed WGT. Requires Tizen Studio CLI and an active signing profile.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
TIZEN="${TIZEN_CLI:-tizen}"
PROFILE="${1:-neko6}"
"$TIZEN" package -t wgt -s "$PROFILE" -- "$DIR/app"
echo "Built: $DIR/app/NekoMirror.wgt"
