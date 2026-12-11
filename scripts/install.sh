#!/usr/bin/env bash
# Installs or updates pi remote control on Linux or macOS.
#
#   curl -fsSL https://raw.githubusercontent.com/qalby-tech/pi-remote-control/main/scripts/install.sh | bash
#   curl -fsSL .../install.sh | bash -s -- --service        # also start it at login
#
# Options: --dir DIR (default ~/.pi-remote/app)  --port N (default 8790)  --service  --no-speech
# Run it again to update: it pulls, reinstalls the pi packages and rebuilds the interface; config.json is kept.
set -euo pipefail

REPO="${PI_REMOTE_REPO:-https://github.com/qalby-tech/pi-remote-control.git}"
DIR="${PI_REMOTE_DIR:-$HOME/.pi-remote/app}"
PORT=8790
SERVICE=0
SPEECH=1
while [ $# -gt 0 ]; do
  case "$1" in
    --dir) DIR="$2"; shift 2 ;;
    --port) PORT="$2"; shift 2 ;;
    --service) SERVICE=1; shift ;;
    --no-speech) SPEECH=0; shift ;;
    -h|--help) echo "Options: --dir DIR  --port N  --service  --no-speech"; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

say()  { printf '\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

# 1. What it needs
command -v git  >/dev/null || fail "git is not installed."
command -v node >/dev/null || fail "Node.js 22 or newer is not installed: https://nodejs.org"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || fail "Node.js $NODE_MAJOR found, 22 or newer is needed: https://nodejs.org"
command -v npm  >/dev/null || fail "npm is not installed (it comes with Node.js)."
command -v pi   >/dev/null || fail "pi is not installed. Install it first: https://pi.dev"

# 2. The code
if [ -d "$DIR/.git" ]; then
  say "Updating $DIR"
  git -C "$DIR" pull --ff-only
else
  say "Downloading to $DIR"
  mkdir -p "$(dirname "$DIR")"
  git clone --depth 1 "$REPO" "$DIR"
fi

# 3. The pi side: tools for the app, and speech to text
say "Installing the pi packages"
pi install "$DIR/packages/pi-remote-tools"
[ "$SPEECH" = 1 ] && pi install "$DIR/packages/pi-transcribe"

# 4. The interface
say "Building the interface (a minute or two)"
( cd "$DIR/web/app" && npm ci --no-audit --no-fund --loglevel=error && npm run build >/dev/null )

# 5. Settings: a password, asked once
CFG="$DIR/web/config.json"
if [ ! -f "$CFG" ]; then
  PW=""
  if (: < /dev/tty) 2>/dev/null; then
    printf 'Choose a password for pi remote (empty: make one for me): ' > /dev/tty
    stty -echo < /dev/tty 2>/dev/null || true
    IFS= read -r PW < /dev/tty || true
    stty echo < /dev/tty 2>/dev/null || true
    printf '\n' > /dev/tty
  fi
  MADE=0
  if [ -z "$PW" ]; then PW="$(node -e 'console.log(require("crypto").randomBytes(12).toString("base64url"))')"; MADE=1; fi
  PW="$PW" PORT="$PORT" node -e '
    const fs = require("fs");
    fs.writeFileSync(process.argv[1], JSON.stringify({ port: Number(process.env.PORT), host: "0.0.0.0", password: process.env.PW, projectRoots: ["~/projects"], maxAgents: 4 }, null, 2) + "\n", { mode: 0o600 });
  ' "$CFG"
  [ "$MADE" = 1 ] && say "Your password: $PW   (it is in $CFG)"
else
  say "Keeping $CFG"
fi

# 6. Start at login (optional)
if [ "$SERVICE" = 1 ]; then
  NODE_BIN="$(command -v node)"
  if [ "$(uname)" = "Darwin" ]; then
    PLIST="$HOME/Library/LaunchAgents/dev.pi-remote.plist"
    mkdir -p "$(dirname "$PLIST")"
    cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>dev.pi-remote</string>
  <key>ProgramArguments</key><array><string>$NODE_BIN</string><string>server.mjs</string></array>
  <key>WorkingDirectory</key><string>$DIR/web</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$PATH</string></dict>
  <key>RunAtLoad</key><true/><key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$DIR/web/web.log</string><key>StandardErrorPath</key><string>$DIR/web/web.log</string>
</dict></plist>
EOF
    launchctl unload "$PLIST" 2>/dev/null || true
    launchctl load "$PLIST"
    say "Started as a login item (launchd: dev.pi-remote)"
  else
    UNIT="$HOME/.config/systemd/user/pi-remote.service"
    mkdir -p "$(dirname "$UNIT")"
    cat > "$UNIT" <<EOF
[Unit]
Description=pi remote control
After=network-online.target

[Service]
WorkingDirectory=$DIR/web
Environment=PATH=$PATH
ExecStart=$NODE_BIN server.mjs
Restart=on-failure

[Install]
WantedBy=default.target
EOF
    systemctl --user daemon-reload
    systemctl --user enable --now pi-remote
    loginctl enable-linger "$USER" 2>/dev/null || true
    say "Started as a user service (systemctl --user status pi-remote)"
  fi
fi

echo
say "Done."
if [ "$SERVICE" = 1 ]; then echo "  pi remote is running: http://localhost:$PORT"
else echo "  Start it:  node $DIR/web/server.mjs     then open http://localhost:$PORT"; fi
echo "  From your phone: put it behind HTTPS (Tailscale, Cloudflare Tunnel, a reverse proxy)."
echo "  Guide: https://github.com/qalby-tech/pi-remote-control/blob/main/docs/install.md"
