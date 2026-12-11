<div align="center">

<img src="docs/assets/icon.png" width="96" height="96" alt="">

# pi remote

**Your [pi](https://pi.dev) agent, from your phone.**
pi keeps working on your computer; you talk to it from anywhere.

[Install](#install) · [Docs](docs/) · [Download the apps](https://github.com/qalby-tech/pi-remote-control/releases)

[![ci](https://github.com/qalby-tech/pi-remote-control/actions/workflows/ci.yml/badge.svg)](https://github.com/qalby-tech/pi-remote-control/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

<img src="docs/assets/screen-desktop.png" alt="pi remote on a desktop: a chat on the left, the page the agent built open in the canvas on the right" width="100%">

</div>

## What you get

- **Chats that keep running.** Start a task, close the app, get a push notification when it is done or needs your answer.
- **Everything pi has.** Your models, sign-ins, MCP servers, extensions and skills. Nothing to set up twice.
- **A canvas.** Pages, mockups and games the agent makes open live beside the chat, in desktop, tablet and phone sizes.
- **Voice.** Dictate with the microphone button; plug in Whisper, GigaAM or a provider you already use.
- **Apps for Android, Windows and Linux**, or any browser.

<p align="center">
  <img src="docs/assets/screen-phone.png" alt="pi remote on a phone" width="30%">
  &nbsp;&nbsp;
  <img src="docs/assets/screen-settings.png" alt="Settings: providers from pi, with sign-in" width="62%">
</p>

## Install

You need [pi](https://pi.dev), Node.js 22+ and git on the computer that will do the work.

**Linux, macOS**

```sh
curl -fsSL https://raw.githubusercontent.com/qalby-tech/pi-remote-control/main/scripts/install.sh | bash
```

**Windows** (PowerShell)

```powershell
irm https://raw.githubusercontent.com/qalby-tech/pi-remote-control/main/scripts/install.ps1 | iex
```

Then start it and open <http://localhost:8790>:

```sh
node ~/.pi-remote/app/web/server.mjs
```

To use it from your phone, give it an HTTPS address: [Tailscale, Cloudflare Tunnel or a reverse proxy](docs/remote-access.md). Then install the [app](https://github.com/qalby-tech/pi-remote-control/releases) or just open the address in a browser.

Details, options and updating: [docs/install.md](docs/install.md).

## Docs

| | |
|---|---|
| [Install](docs/install.md) | Installer options, settings, updating, uninstalling |
| [Remote access](docs/remote-access.md) | Reach it from your phone over HTTPS |
| [Apps](docs/apps.md) | Android, Windows, Linux: download, build, switch servers |
| [Push notifications](docs/push.md) | Android push with your own Firebase project |
| [Providers and speech](docs/providers-and-speech.md) | Sign in to providers, your own endpoints, speech to text |
| [Running as a service](docs/service.md) | Start with the computer |
| [Making games](docs/games.md) | Phaser games and Aseprite sprites |
| [How it works](docs/how-it-works.md) | Architecture, repository layout, security |
| [Contributing](AGENTS.md) | Project docs for contributors and agents: architecture, API, releasing, roadmap |

## License

[MIT](LICENSE)
