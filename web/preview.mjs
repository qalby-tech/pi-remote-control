// Live previews: the agent (or you, from a file card) opens an HTML page in the app's canvas panel.
// Each preview serves one folder under an unguessable address, /p/<id>/…, so the page's own relative
// links, scripts, styles and images work. Pages run sandboxed (no access to the app or its sign-in),
// and the panel reloads whenever a file in the folder changes.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const TYPES = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif", ".ico": "image/x-icon", ".woff": "font/woff", ".woff2": "font/woff2",
  ".ttf": "font/ttf", ".otf": "font/otf", ".mp4": "video/mp4", ".webm": "video/webm", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8", ".wasm": "application/wasm", ".pdf": "application/pdf",
};
// Scripts run, but in an opaque origin: the page cannot read the app's cookies or call its API.
const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads";

export function createPreviews({ log, onReload, max = 24 }) {
  const previews = new Map(); // id -> { id, root, entry, title, agent, at, watcher }

  async function open({ target, title, agent }) {
    const abs = path.resolve(String(target || ""));
    const st = await fsp.stat(abs).catch(() => null);
    if (!st) throw new Error("Not found: " + abs);
    let root = abs, entry = "index.html";
    if (st.isFile()) { root = path.dirname(abs); entry = path.basename(abs); }
    else if (!fs.existsSync(path.join(root, entry))) {
      const html = (await fsp.readdir(root)).find((f) => /\.html?$/i.test(f));
      if (!html) throw new Error("No index.html or other .html file in " + root);
      entry = html;
    }
    // Same file again: keep its address so the panel just reloads.
    for (const p of previews.values()) if (p.root === root && p.entry === entry) { p.title = title || p.title; p.agent = agent || p.agent; p.at = Date.now(); return view(p); }
    const p = { id: crypto.randomBytes(16).toString("base64url"), root, entry, title: title || path.basename(entry, path.extname(entry)), agent, at: Date.now(), watcher: null };
    let timer;
    try {
      p.watcher = fs.watch(root, { recursive: true }, (_e, f) => {
        if (f && /(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(String(f))) return;
        clearTimeout(timer); timer = setTimeout(() => onReload?.(view(p)), 250);
      });
      p.watcher.on("error", () => {});
    } catch (e) { log("preview: cannot watch", root, e.message); }
    previews.set(p.id, p);
    if (previews.size > max) {
      const old = [...previews.values()].sort((a, b) => a.at - b.at)[0];
      try { old.watcher?.close(); } catch {} previews.delete(old.id);
    }
    return view(p);
  }

  const view = (p) => ({ id: p.id, title: p.title, url: `/p/${p.id}/${p.entry.split(path.sep).map(encodeURIComponent).join("/")}`, root: p.root, entry: p.entry, agent: p.agent });
  const get = (id) => { const p = previews.get(id); return p && view(p); };
  const latestFor = (agent) => { let best = null; for (const p of previews.values()) if (p.agent === agent && (!best || p.at > best.at)) best = p; return best && view(best); };

  // GET /p/<id>/<path>
  async function serve(urlPath, req, res) {
    const m = /^\/p\/([\w-]{16,})(\/.*)?$/.exec(urlPath);
    const p = m && previews.get(m[1]);
    if (!p) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("This preview is gone. Ask pi to open it again."); }
    if (!m[2]) { res.writeHead(302, { location: view(p).url }); return res.end(); }
    let rel; try { rel = decodeURIComponent(m[2]).replace(/^\/+/, ""); } catch { res.writeHead(400); return res.end(); }
    let f = path.resolve(p.root, rel || p.entry);
    if (f !== p.root && !f.startsWith(p.root + path.sep)) { res.writeHead(403); return res.end(); }
    let st = await fsp.stat(f).catch(() => null);
    if (st?.isDirectory()) { f = path.join(f, "index.html"); st = await fsp.stat(f).catch(() => null); }
    if (!st || !st.isFile()) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not found: " + rel); }
    res.writeHead(200, {
      "content-type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream",
      "content-length": st.size, "cache-control": "no-store",
      "content-security-policy": SANDBOX, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer",
    });
    if (req.method === "HEAD") return res.end();
    fs.createReadStream(f).pipe(res);
  }

  return { open, get, latestFor, serve };
}
