// pi-remote: a web front end for the pi coding agent (RPC mode).
// No dependencies: Node 22 built-ins only. Events go to the browser over SSE,
// commands come back as POST /api/cmd. One pi process per open chat (up to maxAgents).
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { createMcp } from "./mcp.mjs";
import { createActivity, readFileFor } from "./activity.mjs";
import { createPush } from "./push.mjs";
import { createProviders } from "./providers.mjs";
import { createPreviews } from "./preview.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CFG = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(HERE, "config.json"), "utf8")); }
  catch (e) { if (e.code !== "ENOENT") throw e; console.warn("No config.json: copy config.example.json and set a password. Starting without one, on localhost only."); return { host: "127.0.0.1" }; }
})();
const PORT = Number(process.env.PORT || CFG.port || 8790);
const HOST = process.env.HOST || CFG.host || "0.0.0.0";
const PASSWORD = process.env.PI_REMOTE_PASSWORD || CFG.password || "";
const SECRET = crypto.createHash("sha256").update("pi-remote:" + PASSWORD).digest();
const HOME = os.homedir();
// How to start pi. The pi installer puts a launcher script in ~/.pi/agent/bin and (on Windows) its own Node in
// %LOCALAPPDATA%\pi-node; with neither, the `pi` command on PATH is used. config.json can name either.
const PI_LAUNCHER = CFG.piLauncher || [path.join(HOME, ".pi", "agent", "bin", "pi-launcher.js")].find((f) => fs.existsSync(f)) || null;
const PI_NODE = CFG.piNode || [path.join(process.env.LOCALAPPDATA || "", "pi-node", "current", "node.exe")].find((f) => process.platform === "win32" && fs.existsSync(f)) || process.execPath;
const PI_CMD = CFG.piCommand || "pi";
/** [command, args] that run pi with the given arguments. */
export const piArgv = (args) => (PI_LAUNCHER ? [PI_NODE, [PI_LAUNCHER, ...args]] : [PI_CMD, args]);
const piSpawnOpts = PI_LAUNCHER ? {} : { shell: process.platform === "win32" };
const SESS_ROOT = path.join(HOME, ".pi", "agent", "sessions");
const PROJECT_ROOTS = (CFG.projectRoots || [path.join(HOME, "Desktop")]).map((p) => p.replace(/^~(?=[\\/]|$)/, HOME));
const AGENT_DIR = process.env.PI_CODING_AGENT_DIR || path.join(HOME, ".pi", "agent");
const DATA = path.join(HOME, ".pi-remote");
const CHATS_ROOT = path.join(DATA, "chats");
const PROJECTS_FILE = path.join(DATA, "projects.json");
const SETTINGS = path.join(HOME, ".pi", "agent", "settings.json");
const OUT = path.join(HERE, "app", "out");
const MODES_FILE = path.join(DATA, "modes.json");
fs.mkdirSync(CHATS_ROOT, { recursive: true });

const SID = crypto.randomBytes(4).toString("hex"); // events are numbered per server run
// pi processes started here get this token, so their pi-remote extension can reach /api/agent/* (and nothing else).
const AGENT_TOKEN = crypto.randomBytes(24).toString("base64url");
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- auth ----------
const sign = (v) => crypto.createHmac("sha256", SECRET).update(v).digest("base64url");
function makeToken() { const exp = String(Date.now() + 30 * 864e5); return exp + "." + sign(exp); }
function authed(req) {
  if (!PASSWORD) return true;
  const m = /(?:^|;\s*)pr_auth=([^;]+)/.exec(req.headers.cookie || "");
  if (!m) return false;
  const [exp, sig] = m[1].split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = sign(exp);
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}

// ---------- pi process ----------
// One pi process per open chat: chats keep running in the background while another is on screen.
// Every record is tagged with its agent id (_a); the page applies only the records of the chat it shows.
const clients = new Set();
let evSeq = 0, agentSeq = 0;
function broadcastAll(rec) {
  const data = "data: " + JSON.stringify({ ...rec, _s: SID, _n: ++evSeq }) + "\n\n";
  for (const res of clients) res.write(data);
}
class Pi {
  constructor() {
    this.id = "a" + ++agentSeq; this.file = null; this.used = Date.now();
    this.proc = null; this.cwd = null; this.pending = new Map(); this.seq = 0;
    this.buf = ""; this.status = "stopped"; this.stderr = []; this.busy = false; this.pendingRestart = false;
    this.models = null; this.ready = null; this.live = null; this.statuses = {}; this.login = false;
  }

  start(cwd, extraArgs = []) {
    this.stop();
    this.cwd = cwd; this.busy = false; this.models = null; this.live = null; this.used = Date.now(); this.statuses = {};
    const fi = extraArgs.indexOf("--session"); this.file = fi >= 0 ? extraArgs[fi + 1] : null;
    const [cmd, args] = piArgv(["--mode", "rpc", ...extraArgs]);
    log("spawn pi", this.id, "in", cwd, extraArgs.join(" "));
    const p = spawn(cmd, args, { ...piSpawnOpts, cwd, env: { ...process.env, FORCE_COLOR: "0", PI_REMOTE_URL: `http://127.0.0.1:${PORT}`, PI_REMOTE_TOKEN: AGENT_TOKEN, PI_REMOTE_AGENT: this.id }, windowsHide: true });
    this.proc = p; this.status = "running"; this.buf = ""; this.stderr = [];
    // pi that fails to start (not installed, bad config) must not take the server down with it.
    p.on("error", (e) => { log("pi failed to start", this.id, e.message); this.stderr.push(String(e.message)); });
    p.stdin.on("error", (e) => log("pi stdin", this.id, e.code || e.message));
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (chunk) => {
      this.buf += chunk;
      let i;
      while ((i = this.buf.indexOf("\n")) >= 0) {
        let line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        if (!line.trim()) continue;
        let rec; try { rec = JSON.parse(line); } catch { continue; }
        this.onRecord(rec);
      }
    });
    p.stderr.setEncoding("utf8");
    p.stderr.on("data", (d) => { this.stderr.push(d); if (this.stderr.length > 200) this.stderr.shift(); });
    p.on("exit", (code) => {
      if (this.proc !== p) return;
      log("pi exited", this.id, code);
      this.status = "exited"; this.proc = null; this.busy = false;
      if (this !== pi) pool.delete(this.id);
      for (const [, w] of this.pending) w.reject(new Error("pi exited"));
      this.pending.clear();
      this.broadcast({ type: "pi_exit", code, stderr: this.stderr.join("").slice(-2000) });
    });
    this.broadcast({ type: "pi_start", cwd, kind: kindOf(cwd) });
  }

  // After an MCP server the agent asked for is connected, its chat reopens with the new tools and carries on.
  resume() {
    const n = this.resumeWith; if (!n) return; this.resumeWith = null;
    this.send({ type: "prompt", message: `[pi remote] The MCP server "${n}" is connected and its tools are loaded now. Continue the task.` }, 30000).catch((e) => log("resume failed", e.message));
  }

  stop() {
    if (!this.proc) return;
    const p = this.proc; this.proc = null; this.status = "stopped";
    for (const [, w] of this.pending) w.reject(new Error("pi restarted"));
    this.pending.clear();
    try { p.stdin.end(); } catch {}
    setTimeout(() => { try { p.kill(); } catch {} }, 3000);
  }

  onRecord(rec) {
    if (rec.type === "response" && rec.id && this.pending.has(rec.id)) {
      const w = this.pending.get(rec.id); this.pending.delete(rec.id); w.resolve(rec);
      if (rec.command === "prompt" || rec.command === "abort") this.broadcast(rec);
      return;
    }
    this.track(rec);
    if (rec.type === "agent_start") { this.busy = true; this.used = Date.now(); this.lastText = ""; this.aborted = false; }
    if (rec.type === "message_end" && rec.message?.role === "assistant") { const t = textOf(rec.message.content).trim(); if (t) this.lastText = t; if (rec.message.stopReason === "aborted") this.aborted = true; }
    if (rec.type === "extension_ui_request" && ASKS.has(rec.method) && !this.login) notify(this, "ask", rec.title || "pi needs your answer");
    if (rec.type === "extension_ui_request" && rec.method === "setStatus" && rec.statusKey) { if (rec.statusText) this.statuses[rec.statusKey] = rec.statusText; else delete this.statuses[rec.statusKey]; }
    if (rec.type === "agent_settled") {
      if (this.busy && !this.aborted) notify(this, "done", this.lastText);
      this.busy = false; this.used = Date.now();
      if (this.pendingRestart) {
        this.pendingRestart = false;
        setTimeout(() => restartAgent(this).then(() => this.resume()).catch((e) => log("restart failed", e.message)), 300);
      }
    }
    this.broadcast(rec);
  }

  // Wire message_update records carry deltas only, so the reply being written is rebuilt here
  // for clients that reconnect mid-reply (a phone coming back from the background).
  track(rec) {
    if (rec.type === "message_start" && rec.message?.role === "assistant") { this.live = { role: "assistant", content: [] }; return; }
    if (rec.type === "message_end" || rec.type === "agent_settled") { this.live = null; return; }
    if (rec.type !== "message_update" || !this.live) return;
    const ev = rec.assistantMessageEvent || {}; const c = this.live.content; const i = ev.contentIndex ?? c.length;
    switch (ev.type) {
      case "text_start": c[i] = { type: "text", text: "" }; break;
      case "text_delta": if (c[i]?.type === "text") c[i].text += ev.delta; else c[i] = { type: "text", text: ev.delta }; break;
      case "text_end": if (typeof ev.content === "string") c[i] = { type: "text", text: ev.content }; break;
      case "thinking_start": c[i] = { type: "thinking", thinking: "" }; break;
      case "thinking_delta": if (c[i]?.type === "thinking") c[i].thinking += ev.delta; else c[i] = { type: "thinking", thinking: ev.delta }; break;
      case "thinking_end": if (typeof ev.content === "string") c[i] = { type: "thinking", thinking: ev.content }; break;
      case "toolcall_start": c[i] = { type: "toolCall", id: ev.id, name: ev.toolName, arguments: {} }; break;
      case "toolcall_end": if (ev.toolCall) c[i] = { type: "toolCall", ...ev.toolCall }; break;
    }
  }

  send(cmd, timeoutMs = 120000) {
    if (!this.proc) return Promise.reject(new Error("pi is not running"));
    if (cmd.type === "extension_ui_response") { this.proc.stdin.write(JSON.stringify(cmd) + "\n"); return Promise.resolve({ success: true }); }
    const id = "w" + (++this.seq);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error("timeout waiting for " + cmd.type)); }, timeoutMs);
      this.pending.set(id, { resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.proc.stdin.write(JSON.stringify({ ...cmd, id }) + "\n");
    });
  }
  async data(cmd, timeoutMs) { const r = await this.send(cmd, timeoutMs); if (r.success === false) throw new Error(r.error || cmd.type + " failed"); return r.data; }

  broadcast(rec) { broadcastAll({ ...rec, _a: this.id }); }
}

// A pi started in a terminal on this computer, connected by the bridge extension (pi-remote-tools/extensions/bridge.ts).
// It is not our process: commands wait in a queue its extension long-polls, its events come back by POST, and
// letting it go here never stops it. Everything else (busy state, notifications, the live reply) works as for Pi.
class Remote extends Pi {
  constructor() { super(); this.id = "t" + agentSeq; this.external = true; this.proc = { terminal: true }; this.status = "running"; this.queue = []; this.waiter = null; this.seen = Date.now(); }
  update(i) { this.cwd = i.cwd || this.cwd; this.file = i.file || this.file; this.name = i.name || null; this.pid = i.pid; this.seen = Date.now(); }
  start() {}
  stop() { this.gone("released"); }
  send(cmd, timeoutMs = 120000) {
    if (!this.proc) return Promise.reject(new Error("This chat's terminal is closed"));
    if (cmd.type === "extension_ui_response") return Promise.resolve({ success: true }); // its questions are answered in the terminal
    const id = "c" + (++this.seq);
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { this.pending.delete(id); reject(new Error("The terminal didn't answer " + cmd.type)); }, timeoutMs);
      this.pending.set(id, { resolve: (r) => { clearTimeout(t); resolve(r); }, reject: (e) => { clearTimeout(t); reject(e); } });
      this.queue.push({ ...cmd, id }); this.wake();
    });
  }
  wake() { if (this.waiter && this.queue.length) { const w = this.waiter; this.waiter = null; w(this.queue.splice(0)); } }
  // Long poll from the terminal: commands now, or none after 25 s.
  poll() {
    this.seen = Date.now();
    if (this.waiter) { const w = this.waiter; this.waiter = null; w([]); }
    if (this.queue.length) return Promise.resolve(this.queue.splice(0));
    return new Promise((ok) => { this.waiter = ok; setTimeout(() => { if (this.waiter === ok) { this.waiter = null; ok([]); } }, 25000); });
  }
  reply(r) {
    this.seen = Date.now();
    const w = this.pending.get(r.rid); if (!w) return;
    this.pending.delete(r.rid);
    const rec = { type: "response", command: r.command, success: r.success !== false, data: r.data, error: r.error };
    w.resolve(rec);
    if (rec.command === "prompt" || rec.command === "abort") this.broadcast(rec);
  }
  events(list) { this.seen = Date.now(); for (const rec of list || []) if (rec && typeof rec.type === "string" && rec.type !== "response") this.onRecord(rec); }
  gone(why) {
    if (!this.proc) return;
    log("terminal chat", this.id, why);
    this.proc = null; this.status = "exited"; this.busy = false;
    if (this.waiter) { const w = this.waiter; this.waiter = null; w([]); }
    for (const [, w] of this.pending) w.reject(new Error("The terminal closed"));
    this.pending.clear(); pool.delete(this.id);
    this.broadcast({ type: "pi_exit", code: 0, terminal: true });
    broadcastAll({ type: "sidebar_changed" });
  }
}
function bridgeHello(b) {
  const file = b.file ? path.resolve(String(b.file)) : null;
  let a = b.id && pool.get(String(b.id));
  if (!a?.external || !a.proc) a = file ? [...pool.values()].find((x) => x.external && x.proc && x.file && norm(x.file) === norm(file)) : null;
  const fresh = !a;
  if (fresh) { a = new Remote(); pool.set(a.id, a); }
  a.update({ cwd: b.cwd && path.resolve(String(b.cwd)), file, name: b.name, pid: b.pid });
  // A process of ours on the same chat would write into the same file: the terminal has it now.
  for (const x of [...pool.values()]) if (x !== a && !x.external && x.proc && file && x.file && norm(x.file) === norm(file) && !x.busy) {
    if (x === pi) pi = a;
    x.stop(); pool.delete(x.id);
  }
  if (fresh) log("terminal chat", a.id, "connected in", a.cwd);
  // Its folder becomes a project (unless it is home or a scratch chat folder), so the chat shows up there.
  if (a.cwd && kindOf(a.cwd) === "project" && fs.existsSync(a.cwd))
    loadProjects().then(async (list) => {
      list ||= [];
      if (!list.some((x) => sameDir(x.path, a.cwd))) { list.push({ name: path.basename(a.cwd) || a.cwd, path: a.cwd }); await saveProjects(list); }
      broadcastAll({ type: "sidebar_changed" });
    }).catch((e) => log("project for terminal chat", e.message));
  else broadcastAll({ type: "sidebar_changed" });
  return a;
}
// A terminal that stopped polling (closed, crashed, asleep) is let go after 45 s.
setInterval(() => { for (const a of [...pool.values()]) if (a.external && a.proc && Date.now() - a.seen > 45000) a.gone("timed out"); }, 10000);

const pool = new Map();
let pi = new Pi(); pool.set(pi.id, pi); // the chat on screen
const MAX_AGENTS = CFG.maxAgents || 4;
const agentFor = (file) => file ? [...pool.values()].find((a) => a.proc && a.file && norm(a.file) === norm(file)) : null;
function focus(a) { pi = a; a.used = Date.now(); prune(); }
// Close idle background chats beyond the limit, oldest first; a working chat is never closed.
function prune() {
  const live = [...pool.values()].filter((a) => a.proc);
  const idle = live.filter((a) => a !== pi && !a.busy && !a.login && !a.external).sort((x, y) => x.used - y.used);
  for (const a of idle.slice(0, Math.max(0, live.length - MAX_AGENTS))) { log("closing idle agent", a.id); a.stop(); pool.delete(a.id); }
  for (const [id, a] of pool) if (!a.proc && a !== pi) pool.delete(id);
}
setInterval(() => { for (const a of pool.values()) if (a !== pi && !a.busy && !a.login && !a.external && a.proc && Date.now() - a.used > 30 * 60e3) { log("closing idle agent", a.id); a.stop(); pool.delete(a.id); } }, 60e3);

// ---------- chats and projects ----------
const norm = (p) => path.resolve(p).toLowerCase();
const isChatDir = (cwd) => !!cwd && (norm(cwd) === norm(CHATS_ROOT) || norm(cwd).startsWith(norm(CHATS_ROOT) + path.sep) || norm(cwd) === norm(HOME));
const kindOf = (cwd) => (isChatDir(cwd) ? "chat" : "project");
const sameDir = (a, b) => !!a && !!b && norm(a) === norm(b);

function textOf(c) { return typeof c === "string" ? c : (c || []).filter((x) => x.type === "text").map((x) => x.text).join(" "); }
async function readHead(file, bytes = 131072) {
  const fh = await fsp.open(file, "r");
  try { const b = Buffer.alloc(bytes); const { bytesRead } = await fh.read(b, 0, bytes, 0); return b.subarray(0, bytesRead).toString("utf8"); }
  finally { await fh.close(); }
}
// Session metadata is cached by file size and mtime, so only changed files are read again.
const metaCache = new Map();
async function sessionMeta(file, st) {
  const hit = metaCache.get(file);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.meta;
  let cwd = "", title = "", name = "", msgs = 0;
  try {
    for (const ln of (await readHead(file)).split("\n")) {
      if (!ln) continue;
      let r; try { r = JSON.parse(ln); } catch { continue; }
      if (r.type === "session" && r.cwd) cwd = r.cwd;
      else if (r.type === "session_info" && r.name) name = r.name;
      else if (r.type === "message") {
        msgs++;
        if (!title && r.message?.role === "user") title = textOf(r.message.content).replace(/<skill\s[\s\S]*?(<\/skill>|$)/g, "").replace(/\[Image:[^\]]*\]/g, "").replace(/\s+/g, " ").replace(/Attached files:.*$/, "").trim().slice(0, 80);
      }
    }
    // A name set later in a long chat (the auto title, /name) sits past the first 128 KB: read the tail too.
    if (st.size > 131072) {
      const fh = await fsp.open(file, "r");
      try {
        const n = Math.min(st.size - 131072, 262144), b = Buffer.alloc(n);
        await fh.read(b, 0, n, st.size - n);
        for (const ln of b.toString("utf8").split("\n")) {
          if (!ln.includes('"session_info"')) continue;
          try { const r = JSON.parse(ln); if (r.type === "session_info" && r.name) name = r.name; } catch {}
        }
      } finally { await fh.close(); }
    }
  } catch {}
  const meta = { cwd, title: name || title || "Image", msgs };
  metaCache.set(file, { mtime: st.mtimeMs, size: st.size, meta });
  return meta;
}
async function listSessions() {
  const out = [];
  const dirs = await fsp.readdir(SESS_ROOT, { withFileTypes: true }).catch(() => []);
  await Promise.all(dirs.filter((d) => d.isDirectory()).map(async (d) => {
    const dir = path.join(SESS_ROOT, d.name);
    for (const f of await fsp.readdir(dir).catch(() => [])) {
      if (!f.endsWith(".jsonl")) continue;
      const file = path.join(dir, f);
      const st = await fsp.stat(file).catch(() => null); if (!st) continue;
      const m = await sessionMeta(file, st);
      if (!m.msgs) continue; // never list empty sessions
      out.push({ file, cwd: m.cwd, title: m.title, mtime: st.mtimeMs, kind: kindOf(m.cwd) });
    }
  }));
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 300);
}
async function loadProjects() { try { return JSON.parse(await fsp.readFile(PROJECTS_FILE, "utf8")); } catch { return null; } }
async function saveProjects(list) { await fsp.writeFile(PROJECTS_FILE, JSON.stringify(list, null, 2)); }
async function sidebar() {
  const sessions = await listSessions();
  let list = await loadProjects();
  if (!list) {
    const seen = new Map();
    for (const s of sessions) if (s.kind === "project" && s.cwd && !seen.has(norm(s.cwd)) && fs.existsSync(s.cwd)) seen.set(norm(s.cwd), { name: path.basename(s.cwd) || s.cwd, path: s.cwd });
    list = [...seen.values()]; await saveProjects(list);
  }
  const projects = list.map((p) => ({ ...p, chats: sessions.filter((s) => s.kind === "project" && sameDir(s.cwd, p.path)).length }));
  for (const s of sessions) s.running = !!agentFor(s.file)?.busy;
  // Chats running in a terminal on this computer right now (the bridge extension), newest first.
  const terminal = [...pool.values()].filter((a) => a.external && a.proc).sort((x, y) => y.seen - x.seen).map((a) => {
    const s = a.file && sessions.find((x) => norm(x.file) === norm(a.file));
    return { id: a.id, file: a.file, cwd: a.cwd, kind: kindOf(a.cwd), name: a.name || s?.name || s?.title || path.basename(a.cwd || "") || "Terminal", running: a.busy };
  });
  for (const s of sessions) s.terminal = !!agentFor(s.file)?.external;
  return { projects, chats: sessions.filter((s) => s.kind === "chat"), sessions: sessions.filter((s) => s.kind === "project"), terminal };
}
async function listFolders() {
  const roots = PROJECT_ROOTS;
  const out = [];
  for (const r of roots) for (const d of await fsp.readdir(r, { withFileTypes: true }).catch(() => []))
    if (d.isDirectory() && !d.name.startsWith(".")) out.push({ name: d.name, path: path.join(r, d.name) });
  return out;
}

// ---------- folder picker: browse, complete a typed path, recent folders, search by name ----------
const SKIP_DIR = /^(\.|node_modules$|__pycache__$|\$recycle\.bin$|system volume information$|appdata$|application data$|local settings$|windowsapps$)/i;
const expand = (p) => String(p || "").trim().replace(/^~(?=[\\/]|$)/, HOME);
async function subdirs(dir) {
  const out = [];
  for (const d of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    if (!(d.isDirectory() || d.isSymbolicLink()) || SKIP_DIR.test(d.name)) continue;
    const full = path.join(dir, d.name);
    if (d.isSymbolicLink() && !(await fsp.stat(full).then((st) => st.isDirectory()).catch(() => false))) continue;
    out.push({ name: d.name, path: full });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
}
// Places to start from: home, the project roots, and on Windows every drive.
function startPlaces() {
  const seen = new Set(), out = [];
  const add = (name, p) => { if (p && fs.existsSync(p) && !seen.has(norm(p))) { seen.add(norm(p)); out.push({ name, path: p }); } };
  add("Home", HOME); for (const r of PROJECT_ROOTS) add(path.basename(r), r);
  add("Documents", path.join(HOME, "Documents")); add("Projects", path.join(HOME, "Projects")); add("Code", path.join(HOME, "code"));
  if (process.platform === "win32") for (const l of "CDEFGHIJ") add(l + ":", l + ":\\");
  else add("/", "/");
  return out;
}
async function browse(given) {
  if (!given) return { path: "", parent: null, dirs: startPlaces() };
  const dir = path.resolve(expand(given));
  const st = await fsp.stat(dir).catch(() => null);
  if (!st?.isDirectory()) throw Object.assign(new Error("Folder not found: " + dir), { status: 404 });
  const parent = path.dirname(dir);
  return { path: dir, parent: parent === dir ? "" : parent, dirs: await subdirs(dir) };
}
// Folders pi has worked in (its session history), most recent first.
async function recentFolders() {
  const seen = new Set(), out = [];
  for (const s of (await listSessions()).sort((a, b) => b.mtime - a.mtime)) {
    if (s.kind !== "project" || !s.cwd || seen.has(norm(s.cwd)) || !fs.existsSync(s.cwd)) continue;
    seen.add(norm(s.cwd)); out.push({ name: path.basename(s.cwd) || s.cwd, path: s.cwd, at: s.mtime });
    if (out.length >= 12) break;
  }
  return out;
}
// Breadth-first through home and the project roots, a few levels deep, for at most ~1.5 s.
async function searchFolders(q) {
  q = String(q).trim().toLowerCase(); if (q.length < 2) return [];
  const until = Date.now() + 1500, hits = [], seen = new Set();
  let level = [...new Set([...PROJECT_ROOTS, HOME].map((p) => path.resolve(p)))].map((p) => ({ p, depth: 0 }));
  while (level.length && hits.length < 40 && Date.now() < until) {
    const next = [];
    for (const { p, depth } of level) {
      if (Date.now() > until || hits.length >= 40) break;
      if (seen.has(norm(p))) continue; seen.add(norm(p));
      for (const d of await subdirs(p)) {
        if (d.name.toLowerCase().includes(q)) hits.push(d);
        if (depth < 4) next.push({ p: d.path, depth: depth + 1 });
      }
    }
    level = next;
  }
  // Names that start with the query first, then shallower paths.
  return hits.sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.path.length - b.path.length).slice(0, 30);
}

// ---------- opening sessions without restarting pi ----------
async function waitReady(a = pi) { const st = await a.data({ type: "get_state" }, 60000); a.file = st?.sessionFile || a.file; return st; }
// A working chat is left alone: a new or other chat gets its own process.
// The process for the chat a request names. See the comment where it is used.
async function agentOf(req, reopen = true) {
  const id = String(req.headers["x-agent"] || "");
  let file = ""; try { file = path.resolve(decodeURIComponent(String(req.headers["x-session"] || ""))); } catch {}
  if (file && (!norm(file).startsWith(norm(SESS_ROOT) + path.sep) || !file.endsWith(".jsonl"))) file = "";
  const named = id ? pool.get(id) : null;
  if (named?.proc) {
    if (!file || (named.file && norm(named.file) === norm(file))) return named;
    // Ask pi: a.file can lag behind new_session, and ids restart with the server, so an old page's id may be another chat.
    const sf = (await named.data({ type: "get_state" }).catch(() => null))?.sessionFile;
    if (sf) named.file = sf;
    if (!sf || norm(sf) === norm(file)) return named;
  }
  if (file) {
    const a = agentFor(file);
    if (a) return a;
    if (reopen && fs.existsSync(file)) {
      const meta = await sessionMeta(file, await fsp.stat(file)).catch(() => null);
      log("reopening closed chat", file);
      // Not focused: only /api/open changes the chat on screen.
      return spawnAgent(meta?.cwd && fs.existsSync(meta.cwd) ? meta.cwd : CHATS_ROOT, ["--session", file], false);
    }
  }
  if (file && !reopen) return null;
  return id ? null : pi; // no x-agent at all: an old page or a script, so use the chat on screen as before
}
async function spawnAgent(cwd, args, show = true) { const a = new Pi(); pool.set(a.id, a); a.start(cwd, args); await waitReady(a); if (show) focus(a); return a; }
// Every plain chat gets its own folder under chats\, so files from different chats never mix.
function chatDir() {
  const d = new Date(), z = (n) => String(n).padStart(2, "0");
  const dir = path.join(CHATS_ROOT, `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}_${z(d.getHours())}${z(d.getMinutes())}_${Math.random().toString(36).slice(2, 6)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
const isOwnChatDir = (cwd) => !!cwd && norm(cwd).startsWith(norm(CHATS_ROOT) + path.sep);
async function emptyIdle(a) {
  if (!a.proc || a.busy) return null;
  const st = await a.data({ type: "get_state" }).catch(() => null);
  return st && st.messageCount === 0 && !st.isStreaming ? st : null;
}
let warming = null;
// Keep one empty chat ready in the background so New chat opens at once.
function warmSpare() {
  if (warming) return;
  warming = (async () => {
    for (const a of [pi, ...pool.values()]) if (a !== pi && isOwnChatDir(a.cwd) && await emptyIdle(a)) return;
    await spawnAgent(chatDir(), [], false);
  })().catch((e) => log("spare failed", e.message)).finally(() => { warming = null; });
}
async function newSession(cwd) {
  const plain = sameDir(cwd, CHATS_ROOT);
  if (plain && warming) await warming;
  // An idle empty chat is reused as it is (for plain chats: any empty chat in its own folder).
  for (const a of [pi, ...pool.values()]) {
    if (a.external) continue; // a terminal's chat is the terminal's
    if (plain ? !isOwnChatDir(a.cwd) : !sameDir(a.cwd, cwd)) continue;
    const st = await emptyIdle(a);
    if (st) { a.file = st.sessionFile; focus(a); if (plain) setTimeout(warmSpare, 3000); return; }
  }
  if (plain) { await spawnAgent(chatDir(), []); setTimeout(warmSpare, 3000); return; }
  if (pi.proc && !pi.busy && !pi.external && sameDir(pi.cwd, cwd)) {
    const r = await pi.data({ type: "new_session" }).catch(() => null);
    if (r && !r.cancelled) { await waitReady(pi); return; }
  }
  await spawnAgent(cwd, []);
}
// Chat folders that never got a message are removed after a day.
async function sweepChatDirs() {
  const live = new Set([pi, ...pool.values()].map((a) => norm(a.cwd || "-")));
  for (const d of await fsp.readdir(CHATS_ROOT, { withFileTypes: true }).catch(() => [])) {
    if (!d.isDirectory()) continue;
    const dir = path.join(CHATS_ROOT, d.name);
    if (live.has(norm(dir))) continue;
    const st = await fsp.stat(dir).catch(() => null);
    if (!st || Date.now() - st.mtimeMs < 86400000) continue;
    if ((await fsp.readdir(dir).catch(() => ["x"])).length === 0) await fsp.rmdir(dir).catch(() => {});
  }
}
setTimeout(sweepChatDirs, 60000); setInterval(sweepChatDirs, 6 * 3600000).unref?.();
async function openFile(file, cwd) {
  const a = agentFor(file);
  if (a) { focus(a); return; }
  if (pi.proc && !pi.busy && !pi.external && sameDir(pi.cwd, cwd)) {
    const r = await pi.data({ type: "switch_session", sessionPath: file }).catch(() => null);
    if (r && !r.cancelled) { pi.file = file; return; }
  }
  await spawnAgent(cwd, ["--session", file]);
}
async function restartAgent(a) {
  if (!a.proc || a.external) return; // a terminal pi picks up settings when it is restarted there
  const st = await a.data({ type: "get_state" }).catch(() => null);
  const file = st?.sessionFile || a.file;
  a.start(a.cwd, file ? ["--session", file] : []);
  await waitReady(a);
  a.broadcast({ type: "agents_changed", restarted: true });
}
const restartSameSession = () => restartAgent(pi);
// Settings that need a restart reach every open chat: idle ones now, working ones after their reply.
async function restartAll() {
  let after = false;
  for (const a of pool.values()) { if (!a.proc) continue; if (a.busy) { a.pendingRestart = true; after = true; } else await restartAgent(a).catch(() => {}); }
  return after;
}
// ---------- MCP servers (mcp.mjs); pi re-reads mcp.json when it restarts with the same chat ----------
let applyTimer;
function applyMcp() {
  clearTimeout(applyTimer);
  applyTimer = setTimeout(() => {
    restartAll().then((after) => after && broadcastAll({ type: "mcp_pending" })).catch((e) => log("mcp restart failed", e.message));
  }, 700);
}
const activity = createActivity({ home: HOME });
const mcp = createMcp({ piArgv, spawnOpts: piSpawnOpts, home: HOME, log, broadcast: (rec) => { broadcastAll(rec); onMcpEvent(rec); }, apply: applyMcp });

// ---------- notifications: Android via FCM, desktop apps over the event stream ----------
const push = createPush({ dataDir: DATA, keyFile: CFG.fcmServiceAccount || path.join(DATA, "fcm-service-account.json"), log });
const ASKS = new Set(["select", "confirm", "input", "editor"]);
// ---------- model providers and speech to text, from pi (providers.mjs) ----------
function restartIdleAgents() {
  for (const a of pool.values()) { if (!a.proc || a.login) continue; if (a.busy) a.pendingRestart = true; else restartAgent(a).catch(() => {}); }
}
const providers = createProviders({
  agentDir: AGENT_DIR, log, broadcast: broadcastAll,
  // Sign-in runs in a pi process of its own, without a session, so no chat is touched.
  startLoginAgent: async (command) => {
    const a = new Pi(); a.login = true; pool.set(a.id, a); a.start(CHATS_ROOT, ["--no-session"]); await waitReady(a);
    a.send({ type: "prompt", message: command }, 20 * 60e3).catch(() => {});
    const stop = a.stop.bind(a); a.stop = () => { stop(); pool.delete(a.id); };
    return a;
  },
  afterLogin: () => setTimeout(restartIdleAgents, 500),
});
const presence = new Map(); // client id -> { file, visible, at }
function watching(file) {
  if (!file) return false;
  for (const v of presence.values()) if (v.visible && v.file && Date.now() - v.at < 75e3 && norm(v.file) === norm(file)) return true;
  return false;
}
async function notify(a, kind, text) {
  const file = a.file;
  if (!file || a.login) return;
  let title = "pi";
  try { if (file) title = (await sessionMeta(file, await fsp.stat(file))).title || title; } catch {}
  const body = String(text || (kind === "ask" ? "Needs your answer" : "Finished")).replace(/[#*_`>]+/g, "").replace(/\s+/g, " ").trim().slice(0, 300);
  broadcastAll({ type: "notify", kind, title, body, file, _a: a.id });
  if (watching(file)) return;
  push.send({ title, body, file, kind }).then((r) => r.sent && log("push sent", kind, r.sent)).catch(() => {});
}

// ---------- live previews (preview.mjs): pages the agent shows in the app's canvas panel ----------
const previews = createPreviews({ log, onReload: (v) => broadcastAll({ type: "preview_reload", id: v.id }) });
function showPreview(a, v) { if (a) a.broadcast({ type: "preview", preview: v }); return v; }

// ---------- MCP servers the agent asks for: the user approves each one in the chat ----------
const mcpReqs = new Map(); // rid -> request
let reqSeq = 0;
const reqView = (r) => ({ rid: r.rid, agent: r.agent, item: r.item, reason: r.reason, status: r.status, error: r.error, name: r.name, login: r.login, at: r.at });
function reqUpdate(r) { const a = pool.get(r.agent); const rec = { type: "mcp_request", req: reqView(r) }; if (a) a.broadcast(rec); else broadcastAll(rec); }
function reqDone(r, status, extra = {}) {
  if (["added", "declined", "failed", "cancelled", "expired"].includes(r.status)) return;
  Object.assign(r, { status }, extra); reqUpdate(r);
  if (status === "added") { const a = pool.get(r.agent); if (a) { a.resumeWith = r.name; if (!a.busy) setTimeout(() => restartAgent(a).then(() => a.resume()).catch(() => {}), 1000); } }
  for (const w of r.waiters.splice(0)) w();
  setTimeout(() => mcpReqs.delete(r.rid), 30 * 60e3);
}
function onMcpEvent(rec) {
  if (rec.type !== "mcp_login") return;
  for (const r of mcpReqs.values()) if (r.status === "signin" && r.name === rec.name) {
    if (rec.ok) reqDone(r, "added"); else { r.error = rec.error || "Sign-in failed"; r.status = "signin"; reqUpdate(r); }
  }
}
async function decideMcp({ rid, approve, values }) {
  const r = mcpReqs.get(rid); if (!r) throw new Error("This request is gone");
  if (r.status !== "pending" && !(r.status === "signin" && !approve)) throw new Error("Already answered");
  if (!approve) { if (r.status === "signin" && r.name) { mcp.cancelLogin(r.name); mcp.remove({ name: r.name }).catch(() => {}); } reqDone(r, "declined"); return reqView(r); }
  r.status = "adding"; r.error = null; reqUpdate(r);
  try {
    const out = await mcp.addFound(r.id, values || {});
    const a = out.added?.[0]; r.name = a?.name;
    if (out.login?.authUrl) { r.status = "signin"; r.login = { name: out.login.name, authUrl: out.login.authUrl }; reqUpdate(r); }
    else if (a?.state === "connected") reqDone(r, "added");
    else reqDone(r, "failed", { error: `Added as "${a?.name}", but it did not connect (${a?.state || "unknown"}). Check it under MCP.` });
  } catch (e) { r.status = "pending"; r.error = e.message; reqUpdate(r); throw e; }
  return reqView(r);
}
setTimeout(() => mcp.refresh().catch(() => {}), 4000);

globalThis.__focus = () => pi;
// Everything the page needs to draw a conversation, in one round trip.
async function snapshot(pi = globalThis.__focus()) {
  if (!pi.proc) return null;
  // Records arrive in order on pi's stdout, so the event number seen when get_messages answers
  // marks exactly which events the returned messages already include.
  let seq = 0, live = null;
  const [state, msgs, stats, levels] = await Promise.all([
    pi.data({ type: "get_state" }),
    pi.data({ type: "get_messages" }).then((r) => { seq = evSeq; live = pi.live && structuredClone(pi.live); return r; }),
    pi.data({ type: "get_session_stats" }).catch(() => null),
    pi.data({ type: "get_available_thinking_levels" }).catch(() => null),
  ]);
  if (state?.sessionFile) pi.file = state.sessionFile;
  return { state, messages: (msgs?.messages || []).map(slim), ctx: stats?.contextUsage?.percent ?? null, levels: levels?.levels || [], cwd: pi.cwd, kind: kindOf(pi.cwd), mode: syncMode(state?.sessionFile), seq, sid: SID, live, aid: pi.id, statuses: pi.statuses, preview: previews.latestFor(pi.id) };
}

// ---------- Auto / Ask / Plan (enforced by ~/.pi/agent/extensions/modes.ts) ----------
const MODES = ["auto", "ask", "plan"];
function readModes() { try { return JSON.parse(fs.readFileSync(MODES_FILE, "utf8")); } catch { return { default: "auto", sessions: {} }; } }
function writeModes(m) { const tmp = MODES_FILE + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(m, null, 2)); fs.renameSync(tmp, MODES_FILE); }
function modeOf(m, file) { if (file) for (const [k, v] of Object.entries(m.sessions || {})) if (norm(k) === norm(file)) return v; return m.default || "auto"; }
// The open chat's mode is mirrored into "current" so subagents (which have no session of their own here) follow it.
function syncMode(file) { const m = readModes(); const cur = modeOf(m, file); if (m.current !== cur) { m.current = cur; writeModes(m); } return cur; }
function setMode(file, mode) {
  const m = readModes(); m.sessions ??= {};
  for (const k of Object.keys(m.sessions)) if (norm(k) === norm(file || "")) delete m.sessions[k];
  if (file && mode !== (m.default || "auto")) m.sessions[file] = mode;
  m.current = mode; writeModes(m);
}

// ---------- agent models (main + subagents) ----------
const SUBAGENTS = ["worker", "explorer", "reviewer", "researcher"];
async function readSettings() { return JSON.parse(await fsp.readFile(SETTINGS, "utf8")); }
async function writeSettings(s) {
  const bak = SETTINGS + ".bak-pi-remote";
  if (!fs.existsSync(bak)) await fsp.copyFile(SETTINGS, bak);
  const tmp = SETTINGS + ".tmp"; await fsp.writeFile(tmp, JSON.stringify(s, null, 2)); await fsp.rename(tmp, SETTINGS);
}
function agentView(s) {
  const roles = s.modelRoles?.roles || {};
  const ov = s.subagent?.agentOverrides || {};
  const sub = {};
  for (const a of SUBAGENTS) { const role = ov[a]?.role; sub[a] = (role && roles[role]?.model) || null; }
  return { main: s.defaultProvider && s.defaultModel ? `${s.defaultProvider}/${s.defaultModel}` : null, subagents: sub };
}
function applySubagents(s, wanted) {
  s.modelRoles ??= {}; s.modelRoles.roles ??= {};
  s.subagent ??= {}; s.subagent.agentOverrides ??= {};
  for (const a of SUBAGENTS) {
    if (!(a in wanted)) continue;
    const ov = (s.subagent.agentOverrides[a] ??= {});
    const prev = ov.role && s.modelRoles.roles[ov.role];
    s.modelRoles.roles["remote-" + a] = { model: wanted[a] || null, thinking: prev?.thinking || "medium" };
    ov.role = "remote-" + a;
  }
}
// A model on this computer works only while its server runs (one local server at a time fits on the GPU),
// so each local endpoint is asked for its model list; an answer (even "still loading") counts as up.
// Cloud models are listed by pi only when they have a key, and are taken as working.
const reach = new Map(); // baseUrl -> { at, up }
async function reachable(baseUrl) {
  const c = reach.get(baseUrl);
  if (c && Date.now() - c.at < 15000) return c.up;
  const up = await fetch(baseUrl.replace(/\/+$/, "") + "/models", { signal: AbortSignal.timeout(1500) }).then((r) => r.status < 500, () => false);
  reach.set(baseUrl, { at: Date.now(), up });
  return up;
}
async function agents() {
  const s = await readSettings();
  if (pi.proc && !pi.models) {
    const m = await pi.data({ type: "get_available_models" }).catch(() => null);
    if (m) pi.models = (m.models || []).map((x) => ({ id: `${x.provider}/${x.id}`, name: x.name || x.id, provider: x.provider, baseUrl: x.baseUrl || "",
      local: /^(ninfer|local|llama|ollama|basalt)/i.test(x.provider) || /^https?:\/\/(127\.|localhost)/.test(x.baseUrl || ""), image: (x.input || []).includes("image") }));
  }
  const models = await Promise.all((pi.models || []).map(async ({ baseUrl, ...m }) =>
    ({ ...m, up: !(m.local && baseUrl) || (await reachable(baseUrl)) })));
  return { ...agentView(s), models };
}

// ---------- health (cached briefly) ----------
async function health() {
  return { pi: pi.status, busy: pi.busy, running: [...pool.values()].filter((a) => a.busy && !a.login).length };
}

// ---------- http helpers ----------
const readBody = (req, limit = 50 << 20) => new Promise((resolve, reject) => {
  const chunks = []; let n = 0;
  req.on("data", (c) => { n += c.length; if (n > limit) { reject(new Error("body too large")); req.destroy(); } else chunks.push(c); });
  req.on("end", () => resolve(Buffer.concat(chunks))); req.on("error", reject);
});
const readJson = async (req) => JSON.parse((await readBody(req)).toString() || "{}");
// Big answers (a long chat's history) go out gzipped: the phone gets them several times faster.
// ---------- videos the browser can play ----------
// ffmpeg from config.json, $FFMPEG, a winget install, or PATH.
function findWingetFfmpeg() {
  const root = path.join(HOME, "AppData", "Local", "Microsoft", "WinGet", "Packages");
  try {
    for (const d of fs.readdirSync(root).filter((n) => /^Gyan\.FFmpeg/i.test(n))) {
      for (const b of fs.readdirSync(path.join(root, d))) { const f = path.join(root, d, b, "bin", "ffmpeg.exe"); if (fs.existsSync(f)) return f; }
    }
  } catch {}
  return null;
}
const FFMPEG = CFG.ffmpeg || process.env.FFMPEG || (process.platform === "win32" && findWingetFfmpeg()) || "ffmpeg";
const FFPROBE = FFMPEG.replace(/ffmpeg(\.exe)?$/i, (m, e) => "ffprobe" + (e || ""));
const VIDEO_CACHE = path.join(HOME, ".pi-remote", "video-cache");
const converting = new Map();
const run = (cmd, args, ms) => new Promise((ok, fail) => {
  const p = spawn(cmd, args, { windowsHide: true }); let out = "", err = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
  const t = setTimeout(() => p.kill(), ms);
  p.on("error", (e) => { clearTimeout(t); fail(e); });
  p.on("exit", (c) => { clearTimeout(t); c === 0 ? ok(out) : fail(new Error(err.trim().split("\n").pop() || "exit " + c)); });
});
async function playableVideo(abs, st) {
  const codec = (await run(FFPROBE, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,pix_fmt", "-of", "csv=p=0", abs], 20000)).trim();
  const [name, pix] = codec.split(",");
  if (!name || (["h264", "vp8", "vp9", "av1"].includes(name) && (!pix || /^yuv(j)?420p$/.test(pix)) && /\.(mp4|m4v|webm|mov)$/i.test(abs))) return null;
  const key = crypto.createHash("sha1").update(abs + "|" + st.size + "|" + st.mtimeMs).digest("hex").slice(0, 20);
  const out = path.join(VIDEO_CACHE, key + ".mp4");
  if (fs.existsSync(out)) return out;
  if (!converting.has(out)) converting.set(out, (async () => {
    await fsp.mkdir(VIDEO_CACHE, { recursive: true });
    const tmp = out + ".part.mp4";
    await run(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-i", abs, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
      "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", tmp], 15 * 60e3);
    await fsp.rename(tmp, out);
    log("video converted", path.basename(abs), name, "->", path.basename(out));
    return out;
  })().finally(() => converting.delete(out)));
  return converting.get(out);
}

const json = (res, code, obj) => {
  const body = JSON.stringify(obj), h = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
  if (body.length > 16384 && /\bgzip\b/.test(res.req?.headers["accept-encoding"] || "")) {
    res.writeHead(code, { ...h, "content-encoding": "gzip", vary: "accept-encoding" }); return res.end(zlib.gzipSync(body, { level: 4 }));
  }
  res.writeHead(code, h); res.end(body);
};
// The page never shows images inside tool results or more than 30k characters of a tool's output or arguments,
// so the history sent to it leaves them out: a chat where the agent read photos drops from megabytes to kilobytes.
const CUT = 30000;
const cutStr = (v) => (typeof v === "string" && v.length > CUT ? v.slice(0, CUT) + "\n…" : v);
const cutArgs = (a) => (a && typeof a === "object" && !Array.isArray(a) ? Object.fromEntries(Object.entries(a).map(([k, v]) => [k, cutStr(v)])) : a);
function slim(m) {
  if (!m || typeof m !== "object") return m;
  if (m.role === "toolResult" && Array.isArray(m.content))
    return { ...m, content: m.content.map((c) => (c?.type === "image" ? { type: "text", text: "[image]" } : c?.type === "text" ? { ...c, text: cutStr(c.text) } : c)), details: undefined };
  if (m.role === "assistant" && Array.isArray(m.content))
    return { ...m, content: m.content.map((c) => (c?.type === "toolCall" ? { ...c, arguments: cutArgs(c.arguments) } : c)) };
  if (m.role === "bashExecution") return { ...m, output: cutStr(m.output) };
  return m;
}

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".apk": "application/vnd.android.package-archive", ".exe": "application/vnd.microsoft.portable-executable" };
async function serveStatic(p, req, res) {
  const rel = decodeURIComponent(p).replace(/^\/+/, "");
  let f = path.resolve(OUT, rel || "index.html");
  if (!f.startsWith(OUT)) { res.writeHead(403); return res.end(); }
  let st = await fsp.stat(f).catch(() => null);
  if (st?.isDirectory()) { f = path.join(f, "index.html"); st = await fsp.stat(f).catch(() => null); }
  if (!st && !path.extname(f)) { const h = f + ".html"; st = await fsp.stat(h).catch(() => null); if (st) f = h; }
  if (!st) { f = path.join(OUT, "index.html"); st = await fsp.stat(f).catch(() => null); }
  if (!st) { res.writeHead(503, { "content-type": "text/plain" }); return res.end("UI is not built yet"); }
  const immutable = rel.startsWith("_next/static/");
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  if (!immutable && req.headers["if-none-match"] === etag) { res.writeHead(304); return res.end(); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache", etag });
  fs.createReadStream(f).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (p === "/api/login" && req.method === "POST") {
      const { password } = await readJson(req);
      const ok = !PASSWORD || (typeof password === "string" && password.length === PASSWORD.length && crypto.timingSafeEqual(Buffer.from(password), Buffer.from(PASSWORD)));
      if (!ok) { await new Promise((r) => setTimeout(r, 800)); return json(res, 401, { error: "Wrong password" }); }
      res.setHeader("set-cookie", `pr_auth=${makeToken()}; Path=/; HttpOnly; ${/https/.test(req.headers["x-forwarded-proto"] || "") ? "Secure; " : ""}SameSite=Lax; Max-Age=${30 * 86400}`);
      return json(res, 200, { ok: true });
    }
    if (p.startsWith("/p/")) return previews.serve(p, req, res); // capability URLs: the id is the key
    if (!p.startsWith("/api/")) return serveStatic(p, req, res);
    if (p.startsWith("/api/agent/")) {
      const t = String(req.headers["x-agent-token"] || "");
      if (t.length !== AGENT_TOKEN.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(AGENT_TOKEN))) return json(res, 401, { error: "agent token required" });
      try {
        if (p === "/api/agent/bridge/hello" && req.method === "POST") return json(res, 200, { id: bridgeHello(await readJson(req)).id });
        if (p.startsWith("/api/agent/bridge/")) {
          const b = req.method === "POST" ? await readJson(req) : {};
          const a = pool.get(String(b.id || url.searchParams.get("id") || ""));
          if (!a?.external || !a.proc) return json(res, 404, { error: "Unknown terminal chat; say hello again" });
          if (p === "/api/agent/bridge/poll") return json(res, 200, { cmds: await a.poll() });
          if (p === "/api/agent/bridge/reply") { a.reply(b); return json(res, 200, { ok: true }); }
          if (p === "/api/agent/bridge/events") { a.events(b.events); return json(res, 200, { ok: true }); }
          if (p === "/api/agent/bridge/bye") { a.gone("closed"); return json(res, 200, { ok: true }); }
        }
        if (p === "/api/agent/mcp/search") return json(res, 200, { results: await mcp.search(url.searchParams.get("q")) });
        if (p === "/api/agent/mcp/request" && req.method === "POST") {
          const { agent, id, reason } = await readJson(req);
          if (!mcp.lookup(id)) return json(res, 404, { error: "Unknown id. Call mcp_search first and use an id from its results." });
          const r = { rid: "r" + ++reqSeq, agent: String(agent || ""), id, item: mcp.lookup(id).view || { id, name: id }, reason: String(reason || "").slice(0, 300), status: "pending", at: Date.now(), waiters: [] };
          mcpReqs.set(r.rid, r); reqUpdate(r);
          const ra = pool.get(r.agent); if (ra) notify(ra, "ask", `Wants to add ${r.item?.name || id}`);
          setTimeout(() => { if (["pending", "adding", "signin"].includes(r.status)) reqDone(r, "expired"); }, 15 * 60e3);
          return json(res, 200, { rid: r.rid });
        }
        // Long poll: answers when the request is settled, or after 45 s with its current status.
        if (p === "/api/agent/mcp/wait") {
          const r = mcpReqs.get(url.searchParams.get("rid") || ""); if (!r) return json(res, 404, { error: "No such request" });
          if (["pending", "adding", "signin"].includes(r.status)) await Promise.race([new Promise((ok) => r.waiters.push(ok)), new Promise((ok) => setTimeout(ok, 45000))]);
          const msg = {
            added: `The user approved. "${r.name}" is connected. Its tools load when this reply ends: finish your reply now in one short line; the chat reopens with the new tools and you will be asked to continue.`,
            declined: "The user declined. Do not ask again for this server; carry on without it or ask the user how to proceed.",
            failed: "Adding failed: " + (r.error || "unknown error"),
            expired: "No answer from the user within 15 minutes. Carry on without it.",
            cancelled: "Cancelled.",
          }[r.status];
          return json(res, 200, { status: r.status, name: r.name, message: msg || null });
        }
        if (p === "/api/agent/preview" && req.method === "POST") {
          const b = await readJson(req); const a = pool.get(String(b.agent || ""));
          const v = await previews.open({ target: path.resolve(b.cwd || a?.cwd || HOME, String(b.path || "")), title: b.title, agent: a?.id });
          showPreview(a, v);
          return json(res, 200, { ...v, local: `http://127.0.0.1:${PORT}${v.url}` });
        }
        // An address for a file without showing it to the user (screenshot uses it).
        if (p === "/api/agent/preview-url" && req.method === "POST") {
          const v = await previews.open({ target: path.resolve(String((await readJson(req)).path || "")) });
          return json(res, 200, { ...v, local: `http://127.0.0.1:${PORT}${v.url}` });
        }
        if (p === "/api/agent/providers" && req.method === "POST") { providers.setCatalog((await readJson(req)).providers); return json(res, 200, { ok: true }); }
        if (p === "/api/agent/login/step" && req.method === "POST") { const b = await readJson(req); providers.step(String(b.lid || ""), b); return json(res, 200, { ok: true }); }
        if (p === "/api/agent/login/answer") return json(res, 200, await providers.nextAnswer(url.searchParams.get("lid") || ""));
        if (p === "/api/agent/mcp/cancel" && req.method === "POST") {
          const r = mcpReqs.get((await readJson(req)).rid); if (r && r.status === "pending") reqDone(r, "cancelled");
          return json(res, 200, { ok: true });
        }
      } catch (e) { return json(res, 400, { error: e.message }); }
      return json(res, 404, { error: "not found" });
    }
    if (!authed(req)) return json(res, 401, { error: "login required" });
    // The page names the chat it shows: its process (x-agent) and its session file (x-session). Routes that act on
    // a chat get that chat's process, reopened from the session file if it was closed. They never fall through to
    // another chat: a message typed in one chat must not land in whichever chat another device opened last.
    // Only routes that act on the chat reopen a closed one. Polls (activity, snapshot) never do: a page that is
    // switching chats still polls with the old chat's headers, and reopening that chat would undo the switch.
    const wantAg = /^\/api\/(activity|preview$|snapshot$|cmd$|mode$|upload$)/.test(p) || (p === "/api/agents" && req.method === "POST");
    const reopen = wantAg && !/^\/api\/(activity|snapshot$)/.test(p);
    const ag = wantAg ? await agentOf(req, reopen) : pi;
    if (!ag) {
      if (p === "/api/snapshot") return json(res, 200, null);
      if (p === "/api/activity") return json(res, 200, { jobs: [] });
      return json(res, 409, { error: "This chat was closed. Open it again from the list.", reopen: true });
    }
    if (wantAg && ag.id !== String(req.headers["x-agent"] || "")) res.setHeader("x-agent-now", ag.id);

    if (p === "/api/events") {
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no", connection: "keep-alive" });
      res.write(": hi\n\n");
      clients.add(res);
      const ka = setInterval(() => res.write(`data: {"type":"ka","_s":"${SID}"}\n\n`), 15000);
      req.on("close", () => { clearInterval(ka); clients.delete(res); });
      return;
    }
    // Page start: open a fresh chat (reusing pi when it is already in the chats folder) and return everything at once.
    if (p === "/api/boot") {
      await newSession(CHATS_ROOT);
      const [snap, side, ag, h] = await Promise.all([snapshot(), sidebar(), agents(), health()]);
      if (Date.now() - mcp.view().checkedAt > 120000) mcp.refresh().catch(() => {});
      return json(res, 200, { snap, side, agents: ag, health: h, mcp: mcp.view() });
    }
    // ---------- activity panel ----------
    if (p.startsWith("/api/activity")) {
      const sf = ag.file || (await ag.data({ type: "get_state" }).catch(() => null))?.sessionFile;
      try {
        if (p === "/api/activity") return json(res, 200, await activity.list(ag.cwd, sf));
        if (p === "/api/activity/output") return json(res, 200, await activity.output(ag.cwd, sf, url.searchParams.get("kind"), url.searchParams.get("id") || ""));
        if (p === "/api/activity/kill" && req.method === "POST") { await activity.kill(ag.cwd, sf, (await readJson(req)).id || ""); return json(res, 200, { ok: true }); }
      } catch (e) { return json(res, 400, { error: e.message }); }
    }
    // Raw bytes of a file the agent shared in the chat. Never run as a page on this origin.
    if (p === "/api/raw") {
      try {
        let abs = path.resolve(String(url.searchParams.get("path") || ""));
        let st = await fsp.stat(abs); if (!st.isFile()) throw new Error("Not a file");
        // Videos browsers cannot decode (OpenCV's mp4v, AVI, MKV with old codecs) are converted to H.264 once and cached.
        if (/\.(mp4|m4v|mov|avi|mkv|webm|wmv|flv|mpg|mpeg)$/i.test(abs) && !url.searchParams.get("dl")) {
          const playable = await playableVideo(abs, st).catch((e) => { log("video convert", e.message); return null; });
          if (playable) { abs = playable; st = await fsp.stat(abs); }
        }
        const ext = path.extname(abs).toLowerCase();
        const TYPES = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".bmp": "image/bmp", ".avif": "image/avif",
          ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".m4v": "video/mp4", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg", ".flac": "audio/flac",
          ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".md": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8", ".json": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8" };
        const type = TYPES[ext] || "application/octet-stream";
        const dl = url.searchParams.get("dl") || type === "application/octet-stream";
        const h = { "content-type": type, "cache-control": "private, max-age=300", "x-content-type-options": "nosniff", "content-security-policy": "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'", "accept-ranges": "bytes",
          "content-disposition": `${dl ? "attachment" : "inline"}; filename="${path.basename(abs).replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(path.basename(abs))}` };
        const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
        if (m && (m[1] || m[2])) {
          let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2])); let end = m[1] && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
          if (start > end || start >= st.size) { res.writeHead(416, { "content-range": `bytes */${st.size}` }); return res.end(); }
          res.writeHead(206, { ...h, "content-range": `bytes ${start}-${end}/${st.size}`, "content-length": end - start + 1 });
          return fs.createReadStream(abs, { start, end }).pipe(res);
        }
        res.writeHead(200, { ...h, "content-length": st.size });
        return fs.createReadStream(abs).pipe(res);
      } catch (e) { return json(res, 404, { error: e.code === "ENOENT" ? "File not found" : e.message }); }
    }
    if (p === "/api/file") {
      try {
        const r = await readFileFor(url.searchParams.get("path"));
        if (r.json) return json(res, 200, r.json);
        res.writeHead(200, { "content-type": r.type, "cache-control": "no-store" }); return res.end(r.buf);
      } catch (e) { return json(res, 404, { error: e.code === "ENOENT" ? "File not found" : e.message }); }
    }
    if (p === "/api/mcp/requests") return json(res, 200, { requests: [...mcpReqs.values()].filter((r) => ["pending", "adding", "signin"].includes(r.status)).map(reqView) });
    if (p === "/api/mcp" && req.method === "GET") {
      if (url.searchParams.get("check")) mcp.refresh().catch(() => {});
      return json(res, 200, mcp.view());
    }
    if (p.startsWith("/api/mcp/") && req.method === "POST") {
      try {
        if (p === "/api/mcp/add" && req.method === "POST") return json(res, 200, { ...(await mcp.add(await readJson(req))), ...mcp.view() });
    if (p === "/api/mcp/update" && req.method === "POST") { mcp.update(await readJson(req)); return json(res, 200, mcp.view()); }
    if (p === "/api/mcp/remove" && req.method === "POST") { await mcp.remove(await readJson(req)); return json(res, 200, mcp.view()); }
    if (p === "/api/mcp/login" && req.method === "POST") { const { name, cancel } = await readJson(req); if (cancel) { mcp.cancelLogin(name); return json(res, 200, mcp.view()); } return json(res, 200, await mcp.startLogin(name)); }
    if (p === "/api/mcp/decide" && req.method === "POST") return json(res, 200, await decideMcp(await readJson(req)));
    if (p === "/api/mcp/finish" && req.method === "POST") { const { url: u } = await readJson(req); return json(res, 200, await mcp.finish(u)); }
      } catch (e) { log("mcp", p, e.message); return json(res, 400, { error: e.message }); }
    }
    // The desktop and Android apps send the 127.0.0.1 callback here as a page load.
    if (p === "/api/mcp/finish" && req.method === "GET") {
      let to;
      const u = url.searchParams.get("u");
      try { const r = await mcp.finish(u); to = "/?mcp=" + encodeURIComponent(r.name); }
      catch (e) {
        // Not an MCP server's sign-in: a model provider's (OpenAI, Anthropic, …) uses the same kind of address.
        if (/No sign-in is waiting/.test(e.message)) {
          try { const r = await providers.finishCallback(u); to = "/?signed_in=" + encodeURIComponent(r.provider); }
          catch (e2) { to = "/?login_error=" + encodeURIComponent(e2.message); }
        } else to = "/?mcp_error=" + encodeURIComponent(e.message);
      }
      res.writeHead(302, { location: to, "cache-control": "no-store" }); return res.end();
    }
    if (p === "/api/health") return json(res, 200, await health());
    if (p === "/api/preview" && req.method === "POST") {
      const b = await readJson(req);
      return json(res, 200, showPreview(ag, await previews.open({ target: path.resolve(ag.cwd || HOME, String(b.path || "")), title: b.title, agent: ag.id })));
    }
    if (p === "/api/presence" && req.method === "POST") {
      const { cid, file, visible } = await readJson(req);
      if (typeof cid === "string" && cid.length < 64) { if (visible === null) presence.delete(cid); else presence.set(cid, { file: typeof file === "string" ? file : null, visible: !!visible, at: Date.now() }); }
      if (presence.size > 200) for (const [k, v] of presence) if (Date.now() - v.at > 300e3) presence.delete(k);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/push" && req.method === "GET") return json(res, 200, push.status());
    if (p === "/api/push/register" && req.method === "POST") { push.register(await readJson(req)); return json(res, 200, push.status()); }
    if (p === "/api/push/unregister" && req.method === "POST") { push.unregister((await readJson(req)).token); return json(res, 200, push.status()); }
    if (p === "/api/push/test" && req.method === "POST") {
      broadcastAll({ type: "notify", kind: "test", title: "pi remote", body: "Notifications work", file: null });
      return json(res, 200, await push.send({ title: "pi remote", body: "Notifications work", file: "", kind: "test" }));
    }
    if (p === "/api/sidebar") return json(res, 200, await sidebar());
    if (p === "/api/snapshot") return json(res, 200, await snapshot(ag));
    if (p === "/api/folders") return json(res, 200, { folders: await listFolders() });
    if (p === "/api/fs") return json(res, 200, await browse(url.searchParams.get("path") || ""));
    if (p === "/api/fs/recent") return json(res, 200, { folders: await recentFolders() });
    if (p === "/api/fs/search") return json(res, 200, { folders: await searchFolders(url.searchParams.get("q") || "") });
    if (p === "/api/projects" && req.method === "POST") {
      const { path: given, name, remove, create, in: inDir } = await readJson(req);
      const list = (await loadProjects()) || [];
      if (remove) { await saveProjects(list.filter((x) => !sameDir(x.path, remove))); return json(res, 200, { ok: true }); }
      let dir = given;
      if (create) {
        const n = String(create).trim();
        if (!n || n.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(n) || /^\.+$/.test(n) || /[. ]$/.test(n) || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(n))
          return json(res, 400, { error: "Use a folder name without \\ / : * ? \" < > |" });
        const base = inDir && fs.existsSync(String(inDir)) && fs.statSync(String(inDir)).isDirectory() ? path.resolve(String(inDir)) : PROJECT_ROOTS[0];
        dir = path.join(base, n);
        await fsp.mkdir(dir, { recursive: true });
      }
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return json(res, 400, { error: "Folder not found" });
      if (!list.some((x) => sameDir(x.path, dir))) list.push({ name: name || path.basename(dir), path: dir });
      await saveProjects(list);
      return json(res, 200, { ok: true, path: dir });
    }
    if (p === "/api/open" && req.method === "POST") {
      const { kind, cwd, sessionFile } = await readJson(req);
      const dir = kind === "chat" && !sessionFile ? CHATS_ROOT : (cwd || CHATS_ROOT);
      if (!fs.existsSync(dir)) return json(res, 400, { error: "Folder not found: " + dir });
      if (sessionFile) await openFile(sessionFile, dir); else await newSession(dir);
      return json(res, 200, await snapshot());
    }
    // Rename a chat. pi writes the name into the session; a closed chat is opened in the background for it.
    if (p === "/api/rename" && req.method === "POST") {
      const { file, name } = await readJson(req);
      const f = path.resolve(String(file || ""));
      if (!f.toLowerCase().startsWith(norm(SESS_ROOT) + path.sep) || !f.endsWith(".jsonl") || !fs.existsSync(f)) return json(res, 400, { error: "Not a session file" });
      const n = String(name || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (!n) return json(res, 400, { error: "Name is empty" });
      let a = agentFor(f);
      if (!a) { const meta = await sessionMeta(f, await fsp.stat(f)); a = await spawnAgent(meta.cwd && fs.existsSync(meta.cwd) ? meta.cwd : CHATS_ROOT, ["--session", f], false); }
      await a.data({ type: "set_session_name", name: n });
      metaCache.delete(f);
      return json(res, 200, { ok: true, name: n });
    }
    if (p === "/api/delete" && req.method === "POST") {
      const { file } = await readJson(req);
      const f = path.resolve(String(file || ""));
      if (!f.toLowerCase().startsWith(norm(SESS_ROOT) + path.sep) || !f.endsWith(".jsonl")) return json(res, 400, { error: "Not a session file" });
      if (agentFor(f)?.external) return json(res, 409, { error: "This chat is open in a terminal. Close it there first." });
      const owner = agentFor(f) || (pi.proc && norm((await pi.data({ type: "get_state" }).catch(() => null))?.sessionFile || "-") === norm(f) ? pi : null);
      const wasOpen = owner === pi;
      const meta = metaCache.get(f)?.meta;
      if (owner) {
        if (owner.busy) await owner.send({ type: "abort" }).catch(() => {});
        if (wasOpen) await newSession(CHATS_ROOT);
        if (owner !== pi) { owner.stop(); pool.delete(owner.id); }
      }
      await fsp.rm(f, { force: true }); metaCache.delete(f);
      { const m = readModes(); for (const k of Object.keys(m.sessions || {})) if (norm(k) === norm(f)) delete m.sessions[k]; writeModes(m); }
      // A chat from the older one-folder-per-chat layout: remove its folder too.
      if (meta?.cwd && norm(meta.cwd).startsWith(norm(CHATS_ROOT) + path.sep)) await fsp.rm(meta.cwd, { recursive: true, force: true }).catch(() => {});
      return json(res, 200, { ok: true, reopened: !!wasOpen, snap: wasOpen ? await snapshot() : null });
    }
    if (p === "/api/cmd" && req.method === "POST") {
      const cmd = await readJson(req);
      if (!cmd || typeof cmd.type !== "string") return json(res, 400, { error: "bad command" });
      if (!ag.proc) { await newSession(ag.cwd || CHATS_ROOT); return json(res, 200, await pi.send(cmd, 120000)); }
      ag.used = Date.now();
      return json(res, 200, await ag.send(cmd, cmd.type === "abort" || cmd.type === "compact" ? 600000 : 120000));
    }
    if (p === "/api/mode" && req.method === "POST") {
      const { mode } = await readJson(req);
      if (!MODES.includes(mode)) return json(res, 400, { error: "Unknown mode" });
      const st = ag.proc ? await ag.data({ type: "get_state" }).catch(() => null) : null;
      setMode(st?.sessionFile, mode);
      ag.broadcast({ type: "mode_changed", mode });
      return json(res, 200, { ok: true, mode });
    }
    if (p === "/api/agents" && req.method === "GET") return json(res, 200, await agents());
    if (p === "/api/agents" && req.method === "POST") {
      const { main, chat, subagents } = await readJson(req);
      // "chat": this chat only. pi records the switch in the session and brings it back when the chat is reopened;
      // new chats keep the default ("main").
      if (chat) {
        const [prov, ...rest] = String(chat).split("/");
        if (!ag.proc) await newSession(ag.cwd || CHATS_ROOT);
        await ag.send({ type: "set_model", provider: prov, modelId: rest.join("/") });
        ag.broadcast({ type: "agents_changed" });
        return json(res, 200, { ok: true, chat });
      }
      const s = await readSettings();
      let changedSubs = false;
      if (main) { const [prov, ...rest] = main.split("/"); s.defaultProvider = prov; s.defaultModel = rest.join("/"); }
      if (subagents && typeof subagents === "object") {
        const before = JSON.stringify(agentView(s).subagents);
        applySubagents(s, subagents);
        changedSubs = before !== JSON.stringify(agentView(s).subagents);
      }
      await writeSettings(s);
      let restart = "none";
      if (changedSubs) restart = (await restartAll()) ? "after-reply" : "done";
      if (!changedSubs) ag.broadcast({ type: "agents_changed" });
      return json(res, 200, { ok: true, restart, ...agentView(s) });
    }
    if (p === "/api/upload" && req.method === "POST") {
      if (!ag.cwd) return json(res, 400, { error: "No open chat" });
      const raw = (url.searchParams.get("name") || "file").replace(/[\\/:*?"<>|\x00-\x1f]+/g, "_").slice(0, 120) || "file";
      const dir = isChatDir(ag.cwd) ? path.join(ag.cwd, "uploads") : path.join(ag.cwd, ".pi", "uploads");
      await fsp.mkdir(dir, { recursive: true });
      const ext = path.extname(raw), stem = raw.slice(0, raw.length - ext.length);
      let name = raw, i = 1; while (fs.existsSync(path.join(dir, name))) name = `${stem}-${i++}${ext}`;
      const f = path.join(dir, name);
      await fsp.writeFile(f, await readBody(req, 1024 << 20));
      return json(res, 200, { path: f, rel: path.relative(ag.cwd, f) });
    }
    // ---------- providers (from pi) ----------
    if (p === "/api/providers" && req.method === "GET") return json(res, 200, await providers.view());
    if (p === "/api/providers/finish" && req.method === "POST") { const b = await readJson(req); return json(res, 200, await providers.finishCallback(b.url)); }
    if (p === "/api/providers/login" && req.method === "POST") { const b = await readJson(req); return json(res, 200, await providers.startLogin(b.provider, b.method)); }
    if (p === "/api/providers/answer" && req.method === "POST") { const b = await readJson(req); providers.answer(b.lid, b.value); return json(res, 200, { ok: true }); }
    if (p === "/api/providers/cancel" && req.method === "POST") { providers.cancel((await readJson(req)).lid); return json(res, 200, { ok: true }); }
    if (p === "/api/providers/logout" && req.method === "POST") {
      const id = String((await readJson(req)).provider || ""); if (!/^[\w.:-]{1,80}$/.test(id)) return json(res, 400, { error: "bad provider" });
      const a = new Pi(); a.login = true; pool.set(a.id, a); a.start(CHATS_ROOT, ["--no-session"]); await waitReady(a);
      await a.send({ type: "prompt", message: "/remote-logout " + id }, 60000).catch(() => {});
      setTimeout(() => { a.stop(); pool.delete(a.id); restartIdleAgents(); }, 3000);
      return json(res, 200, { ok: true });
    }
    if (p === "/api/providers/discover" && req.method === "POST") { const b = await readJson(req); return json(res, 200, { models: await providers.discover(String(b.baseUrl || ""), b.apiKey) }); }
    if (p === "/api/providers/custom" && req.method === "POST") { const r = await providers.addCustom(await readJson(req)); restartIdleAgents(); return json(res, 200, r); }
    if (p === "/api/providers/custom/remove" && req.method === "POST") { await providers.removeCustom(String((await readJson(req)).id || "")); restartIdleAgents(); return json(res, 200, { ok: true }); }
    // ---------- speech to text (pi-transcribe's config) ----------
    if (p === "/api/transcribe" && req.method === "GET") return json(res, 200, await providers.sttView());
    if (p === "/api/transcribe" && req.method === "POST") { const v = await providers.sttSave(await readJson(req)); restartIdleAgents(); return json(res, 200, v); }
    if (p === "/api/stt" && req.method === "POST") {
      const body = await readBody(req, 30 << 20);
      try { return json(res, 200, await providers.transcribe(body, req.headers["content-type"] || "audio/webm", url.searchParams.get("language"))); }
      catch (e) { return json(res, 502, { error: e.message }); }
    }
    return json(res, 404, { error: "unknown endpoint" });
  } catch (e) {
    log("error", p, e.message);
    if (!res.headersSent) json(res, e.status || 500, { error: e.message }); else res.end();
  }
});

server.listen(PORT, HOST, () => {
  log(`pi-remote on http://${HOST}:${PORT}  (password ${PASSWORD ? "on" : "OFF"})`);
  // Where a pi in a terminal finds this server (extensions/bridge.ts). Readable by this user only.
  try { fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(path.join(DATA, "bridge.json"), JSON.stringify({ url: `http://127.0.0.1:${PORT}`, token: AGENT_TOKEN, pid: process.pid }), { mode: 0o600 }); }
  catch (e) { log("bridge.json not written", e.message); }
});
// Warm start: a fresh chat is ready before the first page load.
newSession(CHATS_ROOT).catch((e) => log("warm start failed", e.message));
