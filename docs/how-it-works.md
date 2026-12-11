# How it works

```
 phone / browser / app  ──HTTPS──▶  server.mjs  ──stdin/stdout (RPC)──▶  pi  ──▶  your models, tools, MCP
                        ◀──events──             ◀────────────────────
```

- The server starts one `pi --mode rpc` process per open chat (up to `maxAgents`) and relays its events to every device that is looking. Close the app and the chat keeps working; open it on another device and you see the same reply as it is written.
- pi stays in charge. Models, providers, credentials, MCP servers, extensions and skills are pi's own (`~/.pi/agent`). The app only shows what pi has and drives pi's own flows, so anything you add to pi shows up here.
- Plain chats get a scratch folder in `~/.pi-remote/chats/`. Project chats run in the folder you pick.
- Sessions are pi's session files, so a chat started here can be continued in the terminal with `pi --session …`, and the other way round.

## Repository layout

| Path | What it is |
|---|---|
| `web/server.mjs` | The server. Node 22, no dependencies. |
| `web/app/` | The interface (Next.js, exported to static files the server serves). |
| `packages/pi-remote-tools/` | pi package: showing files, the canvas preview and screenshots, MCP search and approvals, providers and sign-in, chat titles, modes, and the `design-canvas` and `game-dev` skills. |
| `packages/pi-transcribe/` | pi package: speech to text for the agent and the microphone button. |
| `desktop/` | Tauri 2 apps for Windows, Linux and Android. |
| `examples/` | Small speech-to-text servers (Whisper, GigaAM). |
| `scripts/` | Installers and Windows helpers. |

## Security

- Everything is behind one password; sessions are signed cookies.
- Anyone signed in can make pi run commands on the computer. Use a strong password and HTTPS, and do not share the address.
- Pages the agent previews are served from `/p/<random id>/` with a sandbox policy, so they cannot reach the API.
