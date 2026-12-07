// pi extension: see what you design.
//   preview    -> opens an HTML page (or a folder with index.html) in pi remote's canvas panel, beside the chat.
//                 The panel reloads whenever a file in that folder changes.
//   screenshot -> renders a page in headless Chrome or Edge and hands the image to the model, so the agent
//                 can look at its own work at phone and desktop sizes and fix what it sees.
// screenshot also works without pi remote (it then loads the file directly).
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const URL_ = process.env.PI_REMOTE_URL;
const TOKEN = process.env.PI_REMOTE_TOKEN;
const AGENT = process.env.PI_REMOTE_AGENT || "";

const resolve = (p: string, cwd?: string) => path.resolve(cwd || process.cwd(), p.replace(/^~(?=[\\/]|$)/, os.homedir()));
const DEVICES: Record<string, [number, number]> = { desktop: [1440, 900], laptop: [1280, 800], tablet: [820, 1180], phone: [390, 844] };

async function remote(p: string, body: unknown) {
  const r = await fetch(URL_ + p, { method: "POST", headers: { "content-type": "application/json", "x-agent-token": TOKEN! }, body: JSON.stringify(body) });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `pi remote returned ${r.status}`);
  return j;
}

function findBrowser(): string | null {
  const env = process.env.PI_CHROME || process.env.CHROME_PATH;
  if (env && fs.existsSync(env)) return env;
  const pf = [process.env["PROGRAMFILES"], process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean) as string[];
  const candidates = process.platform === "win32"
    ? pf.flatMap((d) => [path.join(d, "Google", "Chrome", "Application", "chrome.exe"), path.join(d, "Microsoft", "Edge", "Application", "msedge.exe"), path.join(d, "Chromium", "Application", "chrome.exe")])
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
      : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium", "/usr/bin/microsoft-edge"];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

function run(cmd: string, args: string[], signal?: AbortSignal, ms = 60000): Promise<void> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const kill = () => { try { p.kill(); } catch {} };
    const t = setTimeout(() => { kill(); fail(new Error("The browser took too long")); }, ms);
    signal?.addEventListener("abort", kill);
    p.on("error", (e) => { clearTimeout(t); fail(e); });
    p.on("exit", (code) => { clearTimeout(t); signal?.removeEventListener("abort", kill); code === 0 ? ok() : fail(new Error(`browser exited ${code}: ${err.trim().split("\n").pop() || ""}`)); });
  });
}

/** Where to load a page from: a URL as is; a file through pi remote's preview (so relative paths work), else file://. */
async function pageUrl(target: string, cwd?: string): Promise<string> {
  if (/^https?:\/\//i.test(target)) return target;
  const abs = resolve(target, cwd);
  if (URL_ && TOKEN) {
    try { const v = await remote("/api/agent/preview-url", { path: abs }); if (v.local) return v.local; } catch {}
  }
  const st = await fsp.stat(abs);
  return pathToFileURL(st.isDirectory() ? path.join(abs, "index.html") : abs).href;
}

export default function (pi: ExtensionAPI) {
  if (URL_ && TOKEN) {
    pi.registerTool({
      name: "preview",
      label: "Preview",
      promptSnippet: "Show an HTML page you made in the user's canvas panel, live",
      promptGuidelines: [
        "After you create or change a web page, design or mockup, call preview with its HTML file so the user sees it beside the chat. It reloads by itself on every save, so call it once per page.",
        "Check your own work with screenshot (phone and desktop) before telling the user it is done.",
      ],
      description: "Open an HTML file (or a folder with index.html) in pi remote's canvas panel beside the chat. Relative links, scripts, styles and images work. The panel reloads whenever a file in that folder changes.",
      parameters: Type.Object({
        path: Type.String({ description: "HTML file or folder, absolute or relative to the working folder" }),
        title: Type.Optional(Type.String({ description: "Short name shown above the canvas" })),
      }),
      async execute(_id, params, _signal, _onUpdate, ctx) {
        const abs = resolve(params.path, (ctx as any)?.cwd);
        const v = await remote("/api/agent/preview", { agent: AGENT, path: abs, title: params.title });
        return { content: [{ type: "text" as const, text: `Showing "${v.title}" (${path.join(v.root, v.entry)}) in the user's canvas panel. It reloads on every save. Use screenshot to look at it yourself.` }], details: { id: v.id, url: v.url, file: path.join(v.root, v.entry) } };
      },
    });
  }

  pi.registerTool({
    name: "screenshot",
    label: "Screenshot",
    promptSnippet: "Look at a web page the way a user would: render it and see the image",
    promptGuidelines: [
      "Use screenshot to verify any page or design you build: check phone and desktop, fix what looks wrong, and look again. Batch fixes between looks.",
    ],
    description: "Render a local HTML file, a folder with index.html, or a URL (including http://localhost dev servers) in headless Chrome or Edge, and return the image. device: desktop 1440×900 (default), laptop 1280×800, tablet 820×1180, phone 390×844; or give width and height. Use a larger height to see further down the page.",
    parameters: Type.Object({
      target: Type.String({ description: "File, folder or URL" }),
      device: Type.Optional(Type.Union([Type.Literal("desktop"), Type.Literal("laptop"), Type.Literal("tablet"), Type.Literal("phone")])),
      width: Type.Optional(Type.Number({ description: "Viewport width in CSS pixels" })),
      height: Type.Optional(Type.Number({ description: "Height of the capture in CSS pixels, up to 6000" })),
      wait: Type.Optional(Type.Number({ description: "Milliseconds to let scripts and animations run first, default 1500" })),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      const browser = findBrowser();
      if (!browser) throw new Error("No Chrome, Edge or Chromium found. Install one, or set PI_CHROME to its path.");
      const [dw, dh] = DEVICES[params.device || "desktop"];
      const w = Math.round(Math.min(3840, Math.max(240, params.width || dw)));
      const h = Math.round(Math.min(6000, Math.max(240, params.height || dh)));
      const url = await pageUrl(params.target, (ctx as any)?.cwd);
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pi-shot-"));
      const out = path.join(dir, "shot.png");
      onUpdate?.({ content: [{ type: "text", text: `Rendering at ${w}×${h}…` }], details: {} });
      try {
        await run(browser, [
          "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "--mute-audio",
          `--user-data-dir=${path.join(dir, "profile")}`, `--window-size=${w},${h}`, `--virtual-time-budget=${Math.min(15000, Math.max(0, params.wait ?? 1500))}`,
          `--screenshot=${out}`, url,
        ], signal);
        const data = (await fsp.readFile(out)).toString("base64");
        return {
          content: [
            { type: "text" as const, text: `${params.target} at ${w}×${h}${params.device ? ` (${params.device})` : ""}:` },
            { type: "image" as const, data, mimeType: "image/png" },
          ],
          details: { width: w, height: h, url },
        };
      } finally {
        fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      }
    },
  });
}
