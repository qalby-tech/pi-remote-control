# pi remote control

Use [pi](https://pi.dev), the coding agent, from your phone, another computer or a browser while it keeps running on your own machine.

pi remote control is a small server that runs pi in RPC mode and serves a chat interface for it, plus Tauri apps for Android, Windows and Linux. Chats keep running when you close the app; you get a push notification when one finishes or needs your answer.

It follows pi's philosophy: pi stays in charge. Models, providers, credentials, MCP servers, extensions and skills are pi's own. The app shows what pi has and drives pi's own flows; nothing about models or providers is built into the app.

## What you get

- **Chats that keep running.** One pi process per open chat, so several chats work at once. Each plain chat gets its own scratch folder; project chats run in the project folder.
- **Native push.** Android gets Firebase Cloud Messaging push even with the app closed. The Windows and Linux apps live in the tray and show system notifications. You are not notified about the chat you are looking at.
- **Providers from pi.** Every provider pi knows (built in, from `models.json`, or added by pi packages) with its sign-in state. Sign in with an account (OAuth, device code) or an API key through pi's own login flows, or add any OpenAI-compatible endpoint (Ollama, llama.cpp, vLLM, LM Studio).
- **Speech to text as a pi package.** [`pi-transcribe`](packages/pi-transcribe) gives the agent a `transcribe` tool and powers the microphone button. Use your own Whisper or GigaAM server, or OpenAI, Groq or Mistral with the key you already gave pi.
- **Design on a canvas.** The agent shows the pages and mockups it makes in a canvas panel beside the chat (`preview`), live: the panel reloads on every save, with desktop, tablet and phone frames. It checks its own work with `screenshot` (headless Chrome or Edge) and fixes what it sees. The `design-canvas` skill teaches the workflow; it pairs well with design skills such as [Impeccable](https://impeccable.style) and Anthropic's `frontend-design`.
- **Files in the chat.** The agent can show you images, videos, audio and any other file (`show_files`); videos that browsers cannot play are converted on the fly.
- **MCP.** Add MCP servers from a catalogue or the official MCP registry. The agent can look for one it needs and ask you to approve it in the chat.
- **Modes.** Auto, Ask (approve each change) and Plan (read only), per chat.
- **Status from extensions.** The sidebar shows the model pi runs and whatever pi's extensions report with `ctx.ui.setStatus`.

## Layout

| Path | What it is |
|---|---|
| `web/` | The server (`server.mjs`, Node 22, no dependencies) |
| `web/app/` | The chat interface (Next.js, exported as static files the server serves) |
| `packages/pi-remote-tools/` | pi package: `show_files`, MCP search/requests, providers and sign-in, chat titles, modes |
| `packages/pi-transcribe/` | pi package: speech to text for pi and for the app |
| `desktop/` | Tauri 2 app for Windows, Linux and Android |
| `examples/` | Small OpenAI-compatible speech servers (GigaAM, Whisper) |
| `docs/` | Push setup, providers and speech, running as a service |

## Quick start

You need [pi](https://pi.dev) (signed in to at least one provider, or with a local model) and Node 22.

```sh
git clone https://github.com/<you>/pi-remote-control
cd pi-remote-control

# 1. The pi side
pi install ./packages/pi-remote-tools
pi install ./packages/pi-transcribe      # optional: speech to text

# 2. The interface
cd web/app && npm ci && npm run build && cd ..

# 3. The server
cp config.example.json config.json       # set a password
node server.mjs                          # http://localhost:8790
```

Open the address, enter the password, and start a chat. To reach it from your phone, put it behind HTTPS: a tunnel (Cloudflare Tunnel, Tailscale Funnel), a reverse proxy, or your VPN. Keep the password on; the server can run commands on your machine through pi.

### Configuration (`web/config.json`)

| Key | Default | |
|---|---|---|
| `password` | none | Required for anything reachable from a network |
| `port`, `host` | `8790`, `0.0.0.0` | |
| `projectRoots` | `[~/Desktop]` | Where "New folder" creates projects and the folder picker looks |
| `piCommand` | `pi` | How to start pi when the pi installer's launcher is not found |
| `piLauncher`, `piNode` | found automatically | The pi installer's launcher script and Node |
| `ffmpeg` | `$FFMPEG`, then PATH | Used to convert videos for playback |
| `fcmServiceAccount` | `~/.pi-remote/fcm-service-account.json` | Firebase key for Android push |
| `maxAgents` | `4` | Chats kept running at once |

## Apps

The apps are thin: they open your server's page and add what a web page cannot do, native push and the tray. On first start they ask for the server address.

- **Android:** `cd desktop && npx tauri android build --apk`. For push, see [docs/push.md](docs/push.md).
- **Windows:** `cd desktop && npx tauri build` makes an NSIS installer.
- **Linux:** `cd desktop && npx tauri build` makes a .deb and an AppImage. Needs `libwebkit2gtk-4.1-dev` and `libayatana-appindicator3-dev`.

A build made for one server can skip the question: put `window.PI_DEFAULT_SERVER = "https://…";` in `desktop/dist/server.js` (not committed).

## Docs

- [Push notifications](docs/push.md)
- [Providers and speech to text](docs/providers-and-speech.md)
- [Running as a service](docs/service.md)

## License

MIT
