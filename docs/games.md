# Making games with pi

The `game-dev` skill in `packages/pi-remote-tools` teaches pi to build small 2D browser games with
[Phaser](https://phaser.io) (bundled in the skill, MIT, works offline), show them live in the canvas
panel and playtest them with screenshots and the Playwright MCP server.

## Pixel art with Aseprite (optional, free if you build it)

Aseprite's source is available and its EULA lets you compile it for your own use (you may not
redistribute the build). On Windows:

1. Visual Studio 2022 Build Tools with the C++ workload (it ships CMake and Ninja).
2. `git clone --recursive https://github.com/aseprite/aseprite.git C:\dev\aseprite`
3. Download the Skia build named in `laf/misc/skia-tag.txt` from
   https://github.com/aseprite/skia/releases (`Skia-Windows-Release-x64.zip`) into `C:\deps\skia`.
4. From an x64 developer prompt in `C:\dev\aseprite\build`:
   `cmake -DCMAKE_BUILD_TYPE=RelWithDebInfo -DLAF_BACKEND=skia -DSKIA_DIR=C:\deps\skia -DSKIA_LIBRARY_DIR=C:\deps\skia\out\Release-x64 -DSKIA_LIBRARY=C:\deps\skia\out\Release-x64\skia.lib -G Ninja ..`
   then `ninja aseprite`.

Then add an Aseprite MCP server, for example [diivi/aseprite-mcp](https://github.com/diivi/aseprite-mcp)
(MIT, needs `uv`), to `~/.pi/agent/mcp.json`:

```json
"aseprite": {
  "command": "uv",
  "args": ["--directory", "C:\\dev\\aseprite-mcp", "run", "-m", "aseprite_mcp"],
  "env": { "ASEPRITE_PATH": "C:\\dev\\aseprite\\build\\bin\\aseprite.exe" }
}
```

New chats pick up the server and the skill.
