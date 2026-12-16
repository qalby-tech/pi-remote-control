# How it works

```
 phone / browser / app  ──HTTPS──▶  server.mjs  ──stdin/stdout (RPC)──▶  pi  ──▶  your models, tools, MCP
                        ◀──events──             ◀────────────────────
```

- The server starts one `pi --mode rpc` process per open chat (up to `maxAgents`) and relays its events to every device that is looking. Close the app and the chat keeps working; open it on another device and you see the same reply as it is written.
- pi stays in charge. Models, providers, credentials, MCP servers, extensions and skills are pi's own (`~/.pi/agent`). The app only shows what pi has and drives pi's own flows, so anything you add to pi shows up here.
- Plain chats get a scratch folder in `~/.pi-remote/chats/`. Project chats run in the folder you pick.
- Sessions are pi's session files, so a chat started here can be continued in the terminal with `pi --session …`, and the other way round.

## pi in a terminal shows up live

A pi you start yourself in a terminal on the same computer appears in pi remote, like Claude Code's Remote Control: in **Projects**, under the folder you started it in (the folder is added as a project if it isn't one yet), or in **Chats** if you started it in your home folder. A terminal mark shows it is live. Its replies stream to your phone as they stream in the terminal, and a message you send from the phone arrives in the terminal as if you typed it there. You can stop it, change its model or thinking level from the app too.

- It is on by default once the pi remote tools are installed (`pi install …/packages/pi-remote-tools`). The terminal's status line shows `pi remote ●` while connected.
- `/remote off` disconnects that session, `/remote on` connects it again, `/remote` shows the state. Set `PI_REMOTE_BRIDGE=0` to keep every terminal session off.
- It only connects to the pi remote server on the same computer (`127.0.0.1`), using an address and token the server writes to `~/.pi-remote/bridge.json` when it starts. If the server isn't running, pi keeps trying quietly and connects when it starts.
- Questions pi asks in the terminal (Ask mode, extension prompts) are answered in the terminal. Close pi there and the chat stays in the list; sending to it from the app continues it with a process of pi remote's own.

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
