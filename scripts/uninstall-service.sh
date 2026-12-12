#!/usr/bin/env bash
# Remove the fin-app LaunchAgent, its logs, and the shell aliases.
set -euo pipefail

LABEL="com.biscuit.fin-app"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG_DIR="$HOME/Library/Logs/fin-app"
ZSHRC="$HOME/.zshrc"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
rm -f "$PLIST"
rm -rf "$LOG_DIR"

if [ -f "$ZSHRC" ]; then
    sed -i '' '/^# >>> fin-app service controls >>>$/,/^# <<< fin-app service controls <<<$/d' "$ZSHRC"
fi

echo "fin-app service removed."
