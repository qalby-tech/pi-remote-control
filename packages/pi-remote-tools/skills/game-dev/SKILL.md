---
name: game-dev
description: Use when the user wants a playable game, a game prototype or demo, a game scene or level, game sprites or animations, or changes to a game you made before. Builds 2D browser games with Phaser (bundled locally, works offline), draws pixel-art sprites with the aseprite MCP server when it is connected, shows the game live in the canvas panel (preview) and playtests it with screenshots before calling it done.
---

# Game development

You build small, complete 2D games that run in a browser: one folder per game, opened live in the user's canvas panel. A game is done when it can be played from start to an ending without help, not when the code compiles.

## Where the work goes

- `games/<short-name>/` in the working folder:
  - `index.html` - loads `phaser.min.js` and `game.js`, sets a dark page background, no margins.
  - `phaser.min.js` - copy it from this skill's `assets/phaser.min.js` (Phaser 4, offline; never load Phaser from a CDN).
  - `game.js` - the scenes. Split into `scenes/*.js` only when one file passes ~800 lines.
  - `assets/` - sprites, sprite sheets, tiles, sounds. Relative paths only.
- After the first save, call `preview` once on `games/<short-name>/index.html`. It reloads by itself on every later save.

## Phaser defaults for pixel art

```js
new Phaser.Game({
  type: Phaser.AUTO, parent: document.body, backgroundColor: "#0e0f14",
  pixelArt: true, roundPixels: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, width: 320, height: 180 },
  physics: { default: "arcade", arcade: { debug: false } },
  scene: [Boot, Room, Ending],
});
```

- Low internal resolution (320x180 or 480x270) scaled up with FIT keeps pixels crisp and works on phones.
- Input must work with both mouse/touch and keyboard: pointer events on objects, plus arrow keys/WASD and E/Space for "use". The user often plays on a phone.
- Keep game state in one plain object (`state`) that scenes read and write, so endings can depend on earlier choices and you can print it while testing.
- Text: Phaser bitmap or web fonts at integer sizes; Cyrillic text needs a font that has it (system sans is fine at small sizes).
- Sound is optional and must start only after the first click or tap.

## Sprites and art

- If the `aseprite` MCP tools are available, draw sprites with them: small canvases (16x16 to 64x64 for characters and props, 8x8 or 16x16 tiles), a limited palette (8-16 colors) shared across the game, then export PNG or a sprite sheet into `games/<name>/assets/`. Look at each sprite with its view tool before using it.
- Without Aseprite, draw with Phaser Graphics into textures at start-up (`generateTexture`) or as small PNGs written by a script. Never use images from the internet.
- Keep one palette for the whole game and write it at the top of `game.js`.

## Design before code

Before writing a new game or chapter, write down in a few lines: the player's goal, the one core action repeated with variation (e.g. tune, route, hide, decode), what the player learns or discovers, how it ends (at least two endings when choices matter), and how long a playthrough takes. Story is told through objects, places and actions, not through long text screens.

## Playtest before you say it works

1. Take `screenshot`s of the game in `desktop` and `phone` sizes after it loads.
2. Play it through to every ending with the browser tools you have (Playwright MCP, or a short script that clicks and presses keys), checking `state` and the console for errors.
3. Fix anything that blocks progress, overlaps, is unreadable on a phone, or needs knowledge the game never gave the player.
4. Say in your reply what you played through and what you could not test.

## When the user asks for big pieces of work

Hand the implementation to a worker subagent with this skill named in the task, the folder, the design notes above and the playtest steps; keep the review, the screenshots and the final preview for yourself.
