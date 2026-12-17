# Product overview

## The idea

Coding agents work best on a real computer with the owner's models, files, tools and sign-ins. People still want to reach that agent when they are away from the desk: check on a long task, answer its question, start something new, look at what it made.

pi remote solves this without moving the agent anywhere. pi keeps running on the computer, and pi remote puts a chat interface in front of it that works from any device.

## Who it is for

- **Developers who already use pi** and want it on their phone. This is the main audience.
- **People who run local models** (a workstation with a GPU) and want one private assistant reachable from everywhere.
- **Small teams that share one machine.** This works today, but there is a single password and no per-user accounts (see the [roadmap](roadmap.md)).

## What a user can do

| Area | What works |
|---|---|
| Chats | Several chats at once, each its own pi process. Replies keep going with the app closed, and every device sees the same live reply. |
| Projects | Start a chat inside a folder on the computer. Plain chats get a scratch folder. |
| Sessions | A chat started here can be continued in the terminal with `pi --session …`, and the other way round. |
| Terminal | A pi started in a terminal on the computer shows up live in its folder's project, which is added if needed (on by default, `/remote off` per session): replies stream to the phone, messages from the phone arrive in the terminal. |
| Folders | Add a project by browsing (breadcrumbs from home or any drive), typing a path with completion, searching by name, or picking a recent folder. |
| Modes | **Auto** runs everything. **Ask** asks before edits and commands (Allow / Allow all / Deny). **Plan** is read-only. |
| Files | Upload files to a chat. The agent can show images, video and files in the chat (`show_files`). |
| Canvas | The agent opens HTML it made in a panel beside the chat (`preview`), which reloads live. It can also screenshot its own pages at phone and desktop sizes (`screenshot`). |
| Activity | A panel of background tasks and subagent runs, with their output and a stop button. |
| Models | Each chat keeps its own model; new chats start with the default. Only models that work right now are offered (a local server that is off is hidden). Lists every provider pi knows. Sign in to a provider from the phone using pi's own login flow; the OAuth callback is relayed. Add your own OpenAI-compatible endpoints. |
| MCP | Add MCP servers from a built-in catalog or the official registry, and sign in to them. The agent can find a server it needs and ask the user to add it. |
| Speech | A microphone button and a `transcribe` tool. Speech recognition uses any OpenAI-compatible `/audio/transcriptions` server; examples are in `examples/`. |
| Notifications | Android push through Firebase, set up by the user with their own project. Windows and Linux use tray and system notifications. The browser uses web notifications while the page is open. |
| Games | A `game-dev` skill with Phaser 4 built in. Optional Aseprite MCP for pixel art. |

## How it is distributed

- **Install script**, one command on Linux, macOS or Windows (`scripts/install.sh`, `scripts/install.ps1`). It clones the repository, installs the pi packages, builds the interface, asks for a password, and can register a service.
- **Apps** from [GitHub Releases](https://github.com/qalby-tech/pi-remote-control/releases). Each `v*` tag builds an Android `.apk`, a Windows `.exe` installer, and Linux `.deb` and `.AppImage` packages.
- **Remote access** is left to the user: Tailscale, Cloudflare Tunnel or a reverse proxy ([guide](../remote-access.md)). The server does not expose itself to the internet.

## Current state (December 2026)

- **Version:** 0.5.3, the first release whose APK is built by CI. The license is MIT.
- **Stability:** the maintainer uses it every day on a Windows workstation with local models, from an Android phone and a desktop.
- **Platforms tested:** the server on Windows 11 and Linux, the apps on Android and Windows, and the browser on Chrome (desktop and Android). macOS server support is expected to work but has had little testing, and there is no macOS or iOS app.
- **Tests:** there are no automated tests beyond CI's syntax check, type check, interface build and `cargo check`. Changes are checked by hand ([how](development.md#checking-a-change)).

## Principles that shape decisions

1. **pi is the source of truth.** Never keep a second list of models, credentials or MCP servers. The server reads pi's files and runs pi's commands.
2. **Works from a phone first.** Every feature must be usable on a narrow touch screen. Desktop layouts add panels, not features.
3. **No dependencies on the server.** It has to be easy to read, audit and run anywhere Node 22 runs.
4. **The user's computer, the user's keys.** No hosted service, no telemetry. Push goes through the user's own Firebase project.
5. **Plain words in the interface.** Name things by what the user does, and keep the same name for an action through its whole flow.
