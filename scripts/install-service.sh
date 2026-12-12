#!/usr/bin/env bash
# Install fin-app as a per-user macOS LaunchAgent (background service).
# Builds the release binary, writes the plist, loads it, and adds shell aliases.
# Re-run after moving the repo: paths are baked into the plist.
set -euo pipefail

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LABEL="com.biscuit.fin-app"
PORT="13014"
BIN="$APP_DIR/target/release/finapp-server"
LOG_DIR="$HOME/Library/Logs/fin-app"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
ZSHRC="$HOME/.zshrc"
DOMAIN="gui/$(id -u)"
BEGIN_MARK="# >>> fin-app service controls >>>"
END_MARK="# <<< fin-app service controls <<<"

echo "Building release binary..."
cargo build --release --manifest-path "$APP_DIR/Cargo.toml"

mkdir -p "$(dirname "$PLIST")" "$LOG_DIR"

cat >"$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>

    <key>ProgramArguments</key>
    <array>
        <string>$BIN</string>
    </array>

    <key>WorkingDirectory</key>
    <string>$APP_DIR</string>

    <key>EnvironmentVariables</key>
    <dict>
        <key>FINAPP_PORT</key>
        <string>$PORT</string>
        <key>RUST_LOG</key>
        <string>finapp_server=info</string>
    </dict>

    <key>RunAtLoad</key>
    <true/>

    <key>KeepAlive</key>
    <true/>

    <key>ThrottleInterval</key>
    <integer>10</integer>

    <key>ProcessType</key>
    <string>Background</string>

    <key>StandardOutPath</key>
    <string>$LOG_DIR/out.log</string>
    <key>StandardErrorPath</key>
    <string>$LOG_DIR/err.log</string>
</dict>
</plist>
EOF

chmod 644 "$PLIST"
plutil -lint "$PLIST"

if launchctl print "$DOMAIN/$LABEL" >/dev/null 2>&1; then
    launchctl bootout "$DOMAIN/$LABEL"
fi

if ! launchctl bootstrap "$DOMAIN" "$PLIST" 2>/dev/null; then
    echo "bootstrap failed; falling back to launchctl load -w" >&2
    launchctl load -w "$PLIST"
fi

if ! grep -qF "$BEGIN_MARK" "$ZSHRC" 2>/dev/null; then
    cat >>"$ZSHRC" <<EOF

$BEGIN_MARK
alias fin-status='launchctl print $DOMAIN/$LABEL 2>/dev/null | grep -E "state|pid|last exit code" || echo "not loaded (stopped)"'
alias fin-logs='tail -f $LOG_DIR/out.log $LOG_DIR/err.log'
alias fin-restart='launchctl kickstart -k $DOMAIN/$LABEL'
alias fin-stop='launchctl bootout $DOMAIN/$LABEL'
alias fin-start='launchctl bootstrap $DOMAIN $PLIST'
alias fin-open='open http://127.0.0.1:$PORT'
$END_MARK
EOF
    echo "Added fin-* aliases to $ZSHRC (restart the shell or run: source ~/.zshrc)"
fi

launchctl print "$DOMAIN/$LABEL" | grep -E "state|pid|last exit code" || true
echo "fin-app service loaded on http://127.0.0.1:$PORT/"
