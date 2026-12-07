# pi-remote-tools

The pi side of [pi remote control](../../README.md). pi loads it like any other pi package. The tools that talk to the app switch on only when pi runs under pi remote control, which passes `PI_REMOTE_URL` and `PI_REMOTE_TOKEN`; in a terminal they stay out of the way.

| Extension | What it does |
|---|---|
| `pi-remote.ts` | `show_files` (show images, video, audio and files to the user in the chat), `mcp_search` and `mcp_request` (find an MCP server and ask the user to add it), and a guard that stops `read` on media and archives |
| `providers.ts` | Reports every provider pi knows and its sign-in state to the app, and runs pi's own login and logout flows for it (`/remote-login`, `/remote-logout`) |
| `titles.ts` | Names each chat from its first exchange (2 to 6 words), with the chat's own model and thinking off. A name set by hand is kept |
| `modes.ts` | Auto, Ask and Plan modes |

Install: `pi install ./packages/pi-remote-tools`
