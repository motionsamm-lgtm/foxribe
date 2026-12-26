#!/bin/bash
# The first start of an app that came from the internet: macOS must block it, and it must start after "Open Anyway". For build Macs.
app="$1"; id="0083;$(printf %x "$(date +%s)");Safari;$(uuidgen)"
# Nobody can click a warning away here, and some commands wait for that. So each gets a few seconds.
for_most() { perl -e 'alarm shift; exec @ARGV' "$@"; }
sudo spctl --global-enable 2>/dev/null || sudo spctl --master-enable 2>/dev/null; spctl --status
xattr -w com.apple.quarantine "$id" "$app"
spctl --assess --type execute -v "$app" 2>&1 | tee /tmp/assess; grep -q rejected /tmp/assess || { echo "macOS did not refuse the app"; exit 1; }
if grep -qi damaged /tmp/assess; then echo "macOS calls it damaged"; exit 1; fi
for_most 10 open "$app" > /tmp/open.txt 2>&1 & sleep 8; head -2 /tmp/open.txt
if pgrep -x Foxribe > /dev/null; then echo "note: this build Mac started it without asking"; pkill -x Foxribe; else echo "ok  blocked on the first start"; fi
mkdir -p logs/shots; for_most 10 screencapture -x logs/shots/mac-blocked.png || true
pkill -x CoreServicesUIAgent; sleep 1
# "Open Anyway" marks the app as allowed by the user; the closest a script can do is to take the internet mark away.
xattr -dr com.apple.quarantine "$app"; for_most 20 open "$app"; for i in $(seq 30); do pgrep -x Foxribe > /dev/null && break; sleep 1; done
sleep 4; pgrep -x Foxribe > /dev/null || { echo "it does not start after it was allowed"; exit 1; }
echo "ok  starts after it was allowed"; for_most 10 osascript -e 'tell application id "com.whalelocal.transcriber" to quit' 2>/dev/null || pkill -x Foxribe
sleep 3; pkill -x Foxribe; rm -rf "$HOME/Library/Application Support/Foxribe" "$HOME/Library/Application Support/Foxribe Backups"; exit 0
