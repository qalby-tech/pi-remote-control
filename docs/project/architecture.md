# Architecture

```
 phone / browser / app ──HTTPS──▶ server.mjs ──stdin/stdout JSON lines──▶ pi --mode rpc (one per chat)
                       ◀── SSE ──            ◀──────── events ───────────        │
                                     ▲                                          │ pi-remote-tools extensions
                                     └──────── /api/agent/* (agent token) ◀─────┘ (show_files, preview, mcp_request…)
```

There are three layers. Each one talks only to its neighbour.

1. **The interface** (`web/app`) is a static Next.js export. It calls `/api/*` with a cookie and listens to `/api/events` (Server-Sent Events).
2. **The server** (`web/server.mjs` and its modules) holds the password, runs the pi processes, relays their events, and serves files and previews.
3. **pi** does all the agent work. The `pi-remote-tools` extensions running inside pi call back into the server over `/api/agent/*` to show things in the app or ask the user.

## The server

`web/server.mjs` is one file with a few modules. It uses no npm dependencies, only Node 22 built-ins.

### Chat processes

- `class Pi` wraps one `pi --mode rpc` child process. Commands go to stdin as JSON lines and replies and events come back on stdout. Each instance has an id (`a1`, `a2`, …), a working folder (`cwd`) and a session file (`file`).
- `pool` holds every live process. `pi` is the chat currently on screen. Up to `maxAgents` (4 by default) run at once. `prune()` closes the oldest **idle** background chats beyond the limit, and never closes a working one.
- `warmSpare()` keeps one empty chat process ready, so "New chat" opens instantly.
- Every event is broadcast to all SSE clients, tagged `_a` with the agent id, `_s` with the server run id and `_n` with a sequence number. The page applies only the events of the chat it shows. That is how a reply keeps streaming to every device, and how a reopened page catches up (`/api/snapshot`).
- A process that fails to start, or whose stdin breaks, is logged and reported to the page. It must never crash the server (see the `error` handlers in `start()`).
- Each pi process gets three environment variables: `PI_REMOTE_URL` (always `http://127.0.0.1:<port>`), `PI_REMOTE_TOKEN` (random per server run) and `PI_REMOTE_AGENT` (its id). The extensions use them to call `/api/agent/*`. Without them, the tools that need the app stay off.

### Modules

| File | Responsibility |
|---|---|
| `mcp.mjs` | MCP servers. Reads and writes pi's `~/.pi/agent/mcp.json`, gets status from `pi mcp list --json`, and runs sign-in with `pi mcp login`. The OAuth redirect that lands on the phone is forwarded to pi's local callback listener. It also holds the built-in catalog (`CATALOG`) and searches the official MCP registry. |
| `providers.mjs` | Model providers and speech-to-text settings. The provider list is reported by pi itself (the `providers.ts` extension). Sign-in runs pi's own login inside a background pi process, and this module relays the prompts (link, code, key) and the OAuth callback (`finishCallback`). Custom OpenAI-compatible endpoints are written to pi's `models.json`. Speech-to-text settings are kept in `~/.pi/agent/transcribe.json`. |
| `push.mjs` | Android push through FCM HTTP v1, signed with the user's service account. It keeps a list of registered devices. |
| `preview.mjs` | Canvas previews. Each preview serves one folder at `/p/<random id>/` with a CSP sandbox (an opaque origin with no cookies or API access), and broadcasts `preview_reload` when a file in that folder changes. It keeps at most 24 previews. |
| `activity.mjs` | The activity panel. Reads background tasks (`<cwd>/.pi/tasks/…`) and subagent runs (`~/.pi/subagent/history/…`) from files that those pi extensions keep, and can kill a task. |

### Terminal chats (the bridge)

A pi the user starts in a terminal is not a child of the server. `packages/pi-remote-tools/extensions/bridge.ts` connects it:

1. The server writes `~/.pi-remote/bridge.json` (`url` on 127.0.0.1, the per-run agent token) when it starts listening.
2. In TUI mode, and not when `PI_REMOTE_AGENT` is set (the server's own processes), the extension posts `/api/agent/bridge/hello` with its cwd and session file. The server creates a `Remote` agent (id `t…`) in the same `pool` as its own `Pi` processes. An idle server process on the same session file is closed, so only one process writes it. The chat's folder is added to `projects.json` (unless it is home or a scratch chat folder); the sidebar lists the live chat in that project, or in Chats.
3. The extension sends every session event in batches (`/api/agent/bridge/events`), the same records pi prints in RPC mode, minus `partial` copies and contexts. `Remote.events()` runs them through `Pi.onRecord()`, so busy state, notifications, the live reply and SSE work unchanged.
4. Commands from the interface (`/api/cmd`) are queued on the `Remote` and long-polled by the extension (`/api/agent/bridge/poll`, 25 s). It runs them through pi's extension API (`sendUserMessage`, `abort`, `setModel`, `setThinkingLevel`, …) and answers with `/api/agent/bridge/reply` in RPC response shape. Commands that need a process of its own (`new_session`, `switch_session`) are refused.
5. A terminal that stops polling for 45 s, says `bye` (pi exits, `/remote off`) or loses the server is let go (`pi_exit` with `terminal: true`). The extension reconnects by itself after a server restart. Messages to a let-go chat reopen it in a server process (`agentOf`).

Server-side rules for `external` agents: never pruned or closed for idleness, never restarted for settings, never reused for `new_session`/`switch_session`, and their session can't be deleted while connected.

### Folder picker

`/api/fs?path=` lists subfolders (empty path: start places — home, project roots, drives), `/api/fs/recent` lists folders pi worked in from session history, `/api/fs/search?q=` searches folder names breadth-first under the project roots and home (4 levels, ~1.5 s budget). Hidden folders, `node_modules`, `AppData` and similar are skipped. `POST /api/projects { create, in }` creates a new folder inside the browsed one.

### Notifications

`notify(agent, kind, text)` runs when a chat finishes (`done`) or asks something (`ask`). It always broadcasts a `notify` event; the desktop app and browsers show it themselves. It sends Android push only when no device is watching that chat. A device counts as watching if it reported, through `/api/presence`, that the chat is visible within the last 75 seconds.

### Auth

- There is one password, from `config.json`'s `password` or `PI_REMOTE_PASSWORD`. Logging in sets an HMAC-signed `pr_auth` cookie that is valid for 30 days. A wrong password costs 800 ms.
- With no `config.json`, the server starts with no password but listens only on `127.0.0.1`.
- `/api/agent/*` accepts only the per-run agent token, never the cookie.
- `/p/*` previews are capability URLs: the random id is the key.

## HTTP API

Every route except `/api/login`, `/p/*` and the static files needs the cookie. A route acts on the chat named by the `x-agent` header, or on the chat on screen if there is none.

| Route | Purpose |
|---|---|
| `POST /api/login` | Check the password and set the cookie. |
| `GET /api/events` | The SSE stream of all events (15 s keep-alive). |
| `GET /api/boot` | Page start. Opens a fresh chat and returns the snapshot, sidebar, agents, health and MCP state. |
| `GET /api/snapshot` | The state and messages of the current chat. |
| `GET /api/sidebar` | Chats and projects for the side bar. |
| `POST /api/cmd` | Send an RPC command to pi (prompt, abort, set model, …). |
| `POST /api/open`, `/api/rename`, `/api/delete` | Open, rename or delete a chat (session file). |
| `GET /api/folders`, `POST /api/projects` | Pick folders and manage project chats. |
| `GET/POST /api/agents` | Models: `chat` switches the open chat only (pi records it in the session and restores it on reopen), `main` is the default for new chats, `subagents` the roles (pi's `settings.json`). The list marks each model `up`; a local endpoint that doesn't answer `/models` is down and the app hides it. |
| `POST /api/mode` | Set Auto / Ask / Plan, stored in `~/.pi-remote/modes.json`. |
| `POST /api/upload`, `GET /api/file`, `GET /api/raw` | Upload into the chat folder, and read files for the interface. |
| `GET /api/activity…` | Background tasks and subagents: list, output and kill. |
| `POST /api/preview` | Open a file in the canvas. |
| `POST /api/presence` | "This device is looking at this chat"; used for push. |
| `GET /api/push`, `POST /api/push/{register,unregister,test}` | Push devices. |
| `GET /api/mcp`, `POST /api/mcp/{add,update,remove,login,decide,finish}`, `GET /api/mcp/requests` | MCP servers, sign-in and the agent's requests. |
| `GET /api/mcp/finish` | The OAuth landing page. It tries MCP first and then a provider login, and redirects to `/?signed_in=` or `/?login_error=`. |
| `GET /api/providers`, `POST /api/providers/{login,answer,cancel,logout,finish,discover,custom,custom/remove}` | Model providers. |
| `GET/POST /api/transcribe`, `POST /api/stt` | Speech-to-text settings, and transcribing a recording from the microphone button. |
| `GET /api/health` | Whether pi, the models and speech-to-text are reachable. |
| `GET /api/fs`, `/api/fs/recent`, `/api/fs/search` | The folder picker: browse, recent folders, search by name. |
| `/api/agent/*` | For pi extensions only: `mcp/search`, `mcp/request`, `mcp/wait` (long poll), `mcp/cancel`, `preview`, `preview-url`, `providers`, `login/step`, `login/answer`, and the terminal bridge `bridge/hello`, `bridge/poll` (long poll), `bridge/reply`, `bridge/events`, `bridge/bye`. |

## The interface (`web/app`)

Next.js 15 and React 19, exported as static files (`npm run build` writes `web/app/out`). It has no server-side rendering. Fonts are bundled through `@fontsource-variable`, so the build needs no network.

| File | What it is |
|---|---|
| `components/App.tsx` | The shell. It holds boot, the SSE connection, the current chat, toasts and the layout (sidebar, conversation, canvas, activity rail). |
| `components/Conversation.tsx`, `lib/conv.ts` | Turns pi's messages and streaming events into the message list. |
| `components/Composer.tsx` | Input, attachments, microphone, mode and model pickers. |
| `components/Sidebar.tsx` | Chats and projects. |
| `components/Canvas.tsx` | The preview panel (an iframe of `/p/<id>/`). |
| `components/Activity.tsx` | Background tasks and subagents. |
| `components/SettingsSheet.tsx` | Models and sign-in, speech, push, "This device" (switch server). |
| `components/McpSheet.tsx`, `McpRequest.tsx` | MCP servers, and the "agent wants to add X" card. |
| `components/AgentSheet.tsx` | Model for this chat, default for new chats, and each subagent role. Shows only models that work right now. |
| `lib/api.ts` | `fetch` wrapper that adds `x-agent`. |
| `lib/notify.ts` | Notifications per platform, plus push token registration. |
| `app/globals.css` | All styles, in one file. |

## The apps (`desktop/`)

- **Tauri 2.** The window loads `desktop/dist/index.html`, a start page that asks for the server address once, remembers it (localStorage, plus Rust state) and then navigates to it. `?server=<url>` pre-fills it; the interface's "Switch server" uses this.
- **`src-tauri/src/lib.rs`** sets up single instance, the tray icon (desktop), notifications, and redirects OAuth callbacks aimed at `localhost/callback…` to the server's `/api/mcp/finish?u=…`, so sign-in finishes on the computer.
- **Android** (`src-tauri/gen/android`). `MainActivity.kt` exposes `window.PiNative` (`pushToken`, `platform`, `deviceName`). `Push.kt` starts Firebase at run time from `assets/google-services.json` when that file exists, so no Gradle plugin is needed. Without the file, the app works but has no push.
- The app id is `dev.kamil.piremote`.

## pi packages

**`packages/pi-remote-tools`**, installed with `pi install <path>`:

| Extension | Adds |
|---|---|
| `bridge.ts` | Connects a pi started in a terminal to the server (see Terminal chats); `/remote on\|off` |
| `pi-remote.ts` | `show_files`, `mcp_search` and `mcp_request` tools (only when started by the server) |
| `canvas.ts` | `preview` (opens a page in the canvas) and `screenshot` (headless Chrome or Edge, phone and desktop sizes) |
| `providers.ts` | Reports pi's providers to the server and runs pi's login flows for it |
| `modes.ts` | Auto / Ask / Plan. It reads `~/.pi-remote/modes.json` on every tool call. |
| `titles.ts` | Names a chat after its first reply, using the chat's own model with thinking off |
| `skills/design-canvas` | How to design pages and check them with preview and screenshot |
| `skills/game-dev` | Making browser games with Phaser 4 (bundled in `assets/phaser.min.js`) and optional Aseprite |

**`packages/pi-transcribe`** adds the `transcribe` tool and shows the speech engine in pi's status line. It reads its settings from `~/.pi/agent/transcribe.json`.

## Files on disk

| Path | Owner | What |
|---|---|---|
| `web/config.json` | server | port, host, password, `projectRoots`, `maxAgents`, optional `piLauncher` / `piNode` / `piCommand` / `fcmServiceAccount`. Not committed. |
| `~/.pi-remote/chats/<date>_<id>/` | server | Scratch folders for plain chats; uploads go in `uploads/` |
| `~/.pi-remote/projects.json` | server | Project folders the user added |
| `~/.pi-remote/bridge.json` | server | Local address and token for terminal pi sessions (rewritten at every start) |
| `~/.pi-remote/modes.json` | server + `modes.ts` | Default mode and per-session modes |
| `~/.pi-remote/push-devices.json` | `push.mjs` | Registered Android devices |
| `~/.pi-remote/fcm-service-account.json` | user | Firebase service account (secret) |
| `~/.pi/agent/settings.json`, `models.json`, `auth.json`, `mcp.json`, `transcribe.json` | pi | pi's own configuration and credentials |
| `~/.pi/agent/sessions/` | pi | Chat history (session files, `.jsonl`) |

## Security model

- **Anyone with the password can run commands on the computer** through pi. That is the product, so the password and HTTPS are essential. [Remote access](../remote-access.md) tells users to use a private network (Tailscale) or a tunnel with HTTPS.
- **Previews run in a sandboxed opaque origin**, so a page the agent made cannot read the cookie or call the API.
- **The agent token is random for each server run** and is only given to pi processes the server started.
- **Credentials stay in pi's files.** The server never sends them to the interface; it sends only "signed in" or "not signed in".
