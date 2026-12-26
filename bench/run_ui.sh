#!/bin/sh
# sh bench/run_ui.sh <steps file> [how many made-up transcripts]: the real app from source on a made-up library, off-screen.
root=$(cd "$(dirname "$0")/.." && pwd); work=$(mktemp -d)
node "$root/bench/make_library.js" "$work/data" "${2:-24}" > /dev/null
electron=${ELECTRON:-$(cd "$root" && node -p "require('electron')" | tail -n 1)}          # the first time it says that it downloads
env -u ELECTRON_RUN_AS_NODE WHALE_OLD=0 WHALE_USERDATA="$work/data" WHALE_DATA="$work/data" WHALE_CLAUDE_HOME="$work/home" WHALE_STEPS="$1" "$electron" "$root/bench/app_test.js" 2>&1 | grep -v "Security Warning\|^ *$"
result=$?; rm -rf "$work"; exit $result
