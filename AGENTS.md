# AGENTS.md

Start here if you are an agent (PM, developer or reviewer) picking up this project. This page gives the map. The pages it links have the details.

## What this is

**pi remote** runs the [pi coding agent](https://pi.dev) on your own computer and lets you work with it from a phone, a laptop browser or a small desktop app. The computer does the work: models, tools, files, MCP servers. The phone is a window onto it.

Three things ship from this repository:

1. **The server** (`web/server.mjs`): Node 22, no dependencies. It starts pi in RPC mode, one process per open chat, and streams events to every device that is looking.
2. **The interface** (`web/app/`): Next.js, exported to static files that the server serves.
3. **The apps** (`desktop/`): Tauri 2 shells for Android, Windows and Linux. They open the server's page and add push notifications, a tray icon and downloads.

There are also two pi packages that the server installs into pi: `packages/pi-remote-tools` and `packages/pi-transcribe`.

## Read next

| If you need to… | Read |
|---|---|
| Understand the product, who it is for and what state it is in | [docs/project/overview.md](docs/project/overview.md) |
| Understand how the parts fit, the HTTP API and the files on disk | [docs/project/architecture.md](docs/project/architecture.md) |
| Run it, change it and check a change | [docs/project/development.md](docs/project/development.md) |
| Cut a release (APK, .exe, .deb, .AppImage) | [docs/project/releasing.md](docs/project/releasing.md) |
| See known problems, the backlog and open decisions | [docs/project/roadmap.md](docs/project/roadmap.md) |
| Answer a user's question about installing or using it | [docs/README.md](docs/README.md), the user guide |

## Rules for working on this repository

- **Commits.** Author `XvKuoMing <kamasalyamov@gmail.com>`. Do not add `Co-Authored-By` lines or other trailers.
- **Secrets never go into the repository, logs or chat.** This covers the server password, `config.json`, the Android keystore and its passwords, the Firebase service account (`fcm-service-account.json`), `google-services.json`, pi's `auth.json`, and MCP tokens. CI reads them from GitHub Actions secrets.
- **pi stays in charge.** Models, providers, credentials, MCP servers, extensions and skills belong to pi (`~/.pi/agent`). The server only shows what pi has and drives pi's own flows. Do not build a second copy of any of these in the server.
- **The server has no dependencies.** Use Node built-ins only in `web/*.mjs`.
- **Ask before changing someone's running setup.** This includes their config, their models, their running server and their VPN. A restart of a running server waits for the owner's go-ahead.
- **Check before you call something done.** At minimum, run `node --check web/*.mjs` and `npx tsc --noEmit` plus `npm run build` in `web/app`. The [development page](docs/project/development.md#checking-a-change) lists the full set.
- **User docs are short and plain.** Write in sentence case and say what the user does, not how the code works. Developer detail goes in `docs/project/`.

## Where things are

```
web/server.mjs            the server: auth, chat processes, SSE, HTTP API, static files
web/{mcp,providers,push,preview,activity}.mjs   server modules (see architecture.md)
web/app/                  the interface (Next.js, static export to web/app/out)
packages/pi-remote-tools/ pi package: show_files, preview, screenshot, MCP search/requests,
                          providers bridge, chat titles, Auto/Ask/Plan modes, skills
packages/pi-transcribe/   pi package: transcribe tool + speech-to-text settings
desktop/                  Tauri 2 apps; desktop/dist/index.html is the "which server?" start page
desktop/src-tauri/gen/android/   Android project (Push.kt = Firebase push)
examples/                 small speech-to-text servers (Whisper, GigaAM)
scripts/install.{sh,ps1}  one-command installers
.github/workflows/        ci.yml (every push), release.yml (tags v*)
docs/                     user guide; docs/project/ = project and developer docs
```
