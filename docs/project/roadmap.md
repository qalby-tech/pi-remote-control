# Roadmap, known issues and open decisions

This file is the backlog. Keep it current: when something is done, remove it and mention it in the release notes.

## Known issues

| Issue | Impact | Notes |
|---|---|---|
| The CI-built APK has no push notifications | Android users of the GitHub APK only get notifications while the app is open | Needs a Firebase project for `dev.kamil.piremote` and the `GOOGLE_SERVICES_JSON` secret. Users who self-host push also need their own build ([push.md](../push.md)). |
| Provider sign-in from a plain browser needs a paste-back step | Slightly awkward sign-in from a phone browser | The OAuth callback goes to `localhost` on the phone. The apps redirect it automatically; in a browser the user pastes the final address into Settings. |
| MCP servers added for the main agent are not passed to subagents | A subagent (worker) cannot use, for example, the Aseprite MCP | Seen while building a game: the main agent had to draw the art itself. |
| There are no automated tests | Regressions are caught by hand | CI only checks syntax, types, the build and `cargo check`. |
| `desktop/src-tauri/src/lib.rs.bak-v2` is committed | Clutter | Safe to delete. |
| Package versions drift | Confusing | `web/app`, `desktop/package.json` and `pi-remote-tools` say 0.2.0, while the apps are 0.5.3. Only the two Tauri files matter for releases. |
| The opening comment of `web/server.mjs` still says "one pi process" | Misleading for readers | There is now one process per chat (see [architecture](architecture.md)). |

## Repository housekeeping (not done yet)

- Set the GitHub repository description and topics. Proposed description: *"Your pi agent, from your phone: a remote UI, push notifications and apps for Android, Windows and Linux."* Proposed topics: `pi`, `ai-agent`, `coding-agent`, `remote`, `tauri`, `mcp`, `self-hosted`. Both can be set with `gh repo edit`.
- Upload `docs/assets/social-preview.png` as the social preview. This can only be done in the web UI (Settings → General).
- Leftover tags `v0.5.0`, `v0.5.1` and `v0.5.2` have no releases. Keep or delete them; they are harmless.

## Backlog (rough priority)

0. **Terminal chats, round two.** In a pi started from a terminal, the app-only tools (`show_files`, `preview` in the canvas, `mcp_request`) are still off: the bridge could hand them the server address and an agent id. Questions pi asks there (Ask mode) can only be answered in the terminal; forwarding `ui_prompt` to the phone would let the phone answer.

1. **Push for everyone.** Decide whether the official APK ships with the maintainer's Firebase project (simple for users, but push then goes through the maintainer's project) or stays bring-your-own. Alternative: a push channel without Firebase, such as UnifiedPush or ntfy.
2. **Tests.** Add a smoke test that starts the server with a fake pi (a script that speaks the RPC protocol), logs in, sends a prompt and checks the streamed reply. Run it in CI.
3. **Updates.** Use the Tauri updater for the desktop apps, and show "a new APK is available" on Android from the GitHub releases API. Show the server version in Settings, with a reminder when the installer can update.
4. **MCP for subagents.** Pass the main agent's MCP servers, or a chosen subset, to subagent runs.
5. **Accounts.** Several users with their own passwords and, possibly, their own project roots. Today there is one shared password.
6. **macOS app and iOS.** The macOS app is likely only a Tauri build plus signing. iOS needs a decision: PWA with web push, or a native shell.
7. **Publish the pi packages** to npm, so pi users can run `pi install pi-remote-tools` without a clone.
8. **Split `web/server.mjs`** (about 900 lines) further: auth, chat pool and routes into their own modules, with the same no-dependency rule.

## Open decisions

| Question | Options | Current lean |
|---|---|---|
| Who owns push for the public APK? | Maintainer's Firebase, bring your own, or UnifiedPush | Undecided. Bring your own works today. |
| Is the server ever a package (npm or a binary)? | Keep git and installers, or offer `npx pi-remote`, or a single-file binary | Keep git and installers for now, because updating is easy. |
| Multi-user | One password, users with passwords, or an SSO proxy in front | One password, and recommend a private network |
