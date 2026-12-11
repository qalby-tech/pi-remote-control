# Install

pi remote has two parts:

- **The server** runs on the computer where pi works (your PC, a home server, a cloud VM). It starts pi, keeps your chats running and serves the interface.
- **The apps** (or any browser) connect to that server from your phone or another computer.

## 1. Install pi

pi remote drives [pi](https://pi.dev); it does not replace it. Install pi, then make sure it can answer: sign in to a provider (`pi`, then `/login`) or point it at a local model. You can also sign in later from the app.

You also need **Node.js 22+** and **git**.

## 2. Install the server

**Linux and macOS**

```sh
curl -fsSL https://raw.githubusercontent.com/qalby-tech/pi-remote-control/main/scripts/install.sh | bash
```

**Windows** (PowerShell)

```powershell
irm https://raw.githubusercontent.com/qalby-tech/pi-remote-control/main/scripts/install.ps1 | iex
```

The script:

1. downloads pi remote to `~/.pi-remote/app`,
2. adds two pi packages: `pi-remote-tools` (what the app needs from pi) and `pi-transcribe` (speech to text),
3. builds the interface,
4. asks for a password and writes `web/config.json`.

To start it when you sign in, add `--service` (Linux/macOS: `curl … | bash -s -- --service`; Windows: `$env:PI_REMOTE_SERVICE = 1` before the command). That makes a systemd user service, a launchd agent or a scheduled task.

Run the same command again to **update**. Your `config.json` is kept.

### Start it

```sh
node ~/.pi-remote/app/web/server.mjs
```

Open <http://localhost:8790>, enter the password, start a chat.

## 3. Reach it from your phone

The server listens on port 8790. Your phone needs to reach it over **HTTPS**. See [Remote access](remote-access.md) for Tailscale, Cloudflare Tunnel and a reverse proxy, each in a few lines.

## 4. Get the apps (optional)

The browser is enough. The apps add push notifications, a tray icon on desktop, and downloads that land in your Downloads folder. Get them from [Releases](https://github.com/qalby-tech/pi-remote-control/releases), or build them: [Apps](apps.md).

## Install by hand

```sh
git clone https://github.com/qalby-tech/pi-remote-control
cd pi-remote-control
pi install ./packages/pi-remote-tools
pi install ./packages/pi-transcribe          # optional
cd web/app && npm ci && npm run build && cd ..
cp config.example.json config.json           # set a password
node server.mjs
```

## Settings (`web/config.json`)

| Key | Default | What it does |
|---|---|---|
| `password` | none | Required. Without it the server only listens on localhost. |
| `port`, `host` | `8790`, `0.0.0.0` | Where it listens. |
| `projectRoots` | `["~/Desktop"]` | Where the folder picker looks and "New folder" creates projects. |
| `maxAgents` | `4` | Chats kept running at once. |
| `piCommand` | `pi` | How to start pi if the pi installer's launcher is not found. |
| `piLauncher`, `piNode` | found automatically | The pi installer's launcher script and its Node. |
| `ffmpeg` | `$FFMPEG`, then PATH | Converts videos so browsers can play them. |
| `fcmServiceAccount` | `~/.pi-remote/fcm-service-account.json` | Firebase key for Android push ([Push](push.md)). |

`PORT`, `HOST` and `PI_REMOTE_PASSWORD` environment variables override the file.

## Uninstall

Stop the service (`systemctl --user disable --now pi-remote`, `launchctl unload ~/Library/LaunchAgents/dev.pi-remote.plist`, or `Unregister-ScheduledTask pi-remote`), run `pi remove` for the two packages, and delete `~/.pi-remote`. Your pi settings and sessions stay in `~/.pi`.
