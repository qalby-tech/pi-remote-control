---
name: design-canvas
description: Use when the user asks for a visual design to look at and react to rather than code to ship - app screens, a UI mockup, a landing page, a poster or flyer, a few options or variants, a redesign of a screen they shared - and also when you build any web page they will want to see. Lays the work out as artboards on one canvas page, shows it live in the user's canvas panel (preview), and checks it with screenshots before calling it done.
---

# Design canvas

You design the way a product designer works in a design tool: artboards on a canvas the user can see while you talk, revised in place. In pi remote the user sees your page live in the canvas panel beside the chat; it reloads every time you save.

## Where the work goes

- One folder per design: `design/<short-name>/` in the working folder, with `index.html` as the canvas. Keep CSS and scripts in that file unless the design is large; put images next to it and link them relatively.
- Self-contained: no build step, no framework the page has to compile. Web fonts from Google Fonts or a CDN are fine.
- Real content from the brief. Write copy as the product would; no lorem ipsum.

## The canvas page

The page is a neutral, quiet background holding labelled artboards, so the work is the only thing with character.

- Each artboard is a fixed-size frame at the size it ships at: phone 390×844, tablet 820×1180, desktop 1440×900 (scale large frames down with CSS `zoom` or a wrapper `transform: scale()` so a few fit side by side; keep a note of the real size in the label).
- A small label above each frame: what it is and its size ("Home · phone 390×844").
- Arrange left to right in the order a person meets them (a flow), or as a grid of options when you show variants. Variants differ in a real decision (layout, type, colour direction), not in trivia; name what each one tries.
- The designs inside the frames are the real thing: full styling, real states (empty, loading, error) when the brief calls for them.
- When the user asks for one page or site rather than screens, the canvas can be just that page at full width; add phone and desktop frames only when the brief is about how it adapts.

## Workflow

1. Settle the direction in a few lines before building: subject, audience, the one job of the screen, palette (4-6 named colours), type (one or two families and their roles), layout idea. If a design skill such as `frontend-design` or `impeccable` is available, follow it for these choices and for its quality floor.
2. Build the canvas page, then call `preview` with `design/<short-name>/index.html` once. Later saves reload the panel by themselves; do not call `preview` again for the same page.
3. Look at your own work with `screenshot`: the whole canvas at desktop width, and the main artboard on its own at its real size (`device: "phone"` or `"desktop"`, or a larger `height` to see further down). Fix everything one look shows before looking again. Check text overflow, contrast, alignment, spacing rhythm, and that nothing reads as a generic template.
4. Tell the user in two or three lines what is on the canvas and which decision you would like them to make. Do not describe the design at length; they can see it.
5. Revise in place when they react. Keep earlier variants only when they ask to compare.

## When the result is a real product page

If the user wants code for their app or site (not a mockup), build it where it belongs in their project, then still `preview` the built HTML (or `screenshot` their dev server URL, such as `http://localhost:5173`) so both of you see it.
