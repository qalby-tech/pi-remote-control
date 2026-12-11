# Development

## What you need

- Node.js 22 or newer, git, and [pi](https://pi.dev) able to answer at least one model.
- For the apps: Rust (stable) and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/). For Android, you also need JDK 17, the Android SDK and NDK 27.0.12077973.

## Run it from a clone

```sh
git clone https://github.com/qalby-tech/pi-remote-control && cd pi-remote-control
pi install ./packages/pi-remote-tools        # the app's tools inside pi
pi install ./packages/pi-transcribe          # optional: speech to text
cd web/app && npm ci && npm run build && cd ..
cp config.example.json config.json           # set a password
node server.mjs                              # http://localhost:8790
```

### Working on the interface

- Rebuild with `npm run build` in `web/app`. The server serves `web/app/out` and does not need a restart for interface changes; reload the page.
- `npm run dev` (port 3000) does **not** work against the API by itself, because the API lives on the server's port. Build and use the server.

### Working on the server

- Restart `node server.mjs` after a change. Chats survive a restart because they are pi session files.
- `PORT`, `HOST` and `PI_REMOTE_PASSWORD` override `config.json`, which is handy for a second test instance next to a running one (`PORT=8791 node server.mjs`).

### Working on the pi packages

- `pi install <path>` links the local folder, and pi loads the extensions when a pi process starts. After a change, open a new chat, or restart idle chats by restarting the server.
- The tools that need the app (`show_files`, `mcp_*`, `preview` to the canvas) work only in pi processes started by the server. `screenshot` also works in a plain terminal pi.

## Checking a change

There is no automated test suite. Before you call a change done:

1. **Syntax and types.** These are the same checks CI runs on every push:
   ```sh
   for f in web/*.mjs; do node --check "$f"; done
   cd web/app && npx tsc --noEmit -p . && npm run build
   cd desktop/src-tauri && cargo check              # if you touched the apps
   ```
2. **Run it.** Start a test instance on another port and click through what you changed. On a phone-sized window (about 390 px wide), check at least these: sending a message and getting a streamed reply, switching chats while one is working, and opening Settings.
3. **For interface changes, take screenshots** at phone and desktop widths. Playwright or the `screenshot` tool both work. On mobile, use the send button rather than Enter.
4. **For installer changes, run them non-interactively** in a clean environment. Both scripts must not hang when there is no terminal: `install.sh` checks `/dev/tty`, and `install.ps1` checks `[Console]::IsInputRedirected`.
5. **For app changes,** build the app for the platform you touched (see [releasing](releasing.md) for the commands), or run `gh workflow run release.yml --ref <branch>`. That builds every platform without publishing a release.

## Conventions

- **Server:** Node built-ins only, ES modules, and small functions. Comments explain *why*, at the top of each file and above each tricky block.
- **Interface:** function components, all CSS in `globals.css`, and no UI libraries. Write interface text in sentence case, naming what the user does.
- **pi packages:** each extension file starts with a comment that lists what it adds. Tool descriptions are written for the model and say when to use the tool.
- **Docs:** user docs go in `docs/*.md` and are short. Developer and project docs go in `docs/project/`. Update both when behaviour changes.
- **Commits:** author `XvKuoMing <kamasalyamov@gmail.com>`, with no co-author trailers. Use one line saying what changed and why it matters, for example: "Provider sign-in works from the phone: relay the OAuth callback".

## Gotchas

- **Windows PowerShell 5 strips inner double quotes** in arguments to native programs. Inside `node -e "..."`, use single quotes.
- **Do not use `next/font/google`.** It downloads at build time and breaks offline and CI builds; fonts come from `@fontsource-variable`.
- **pi may not be on `PATH` on Windows.** The server looks for pi's launcher (`~/.pi/agent/bin/pi-launcher.js`) and pi's own Node (`%LOCALAPPDATA%\pi-node`) first. `config.json` can override these with `piLauncher`, `piNode` or `piCommand`.
- **The OAuth callback is aimed at localhost** (for example `localhost:1455/callback`). On a phone, that address is the phone itself. The apps redirect it to the server, and in a browser the user pastes the address back (the "PasteBack" field in Settings).
- **`desktop/src-tauri/gen/android` is committed on purpose.** It contains `MainActivity.kt` and `Push.kt` edits that `tauri android init` would overwrite.
