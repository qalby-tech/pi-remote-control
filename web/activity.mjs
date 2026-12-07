// The right-hand activity panel: background tasks (pi-background-tasks) and subagent runs (pi-subagent)
// of the open chat, read from the files those extensions keep.
//   tasks:      <cwd>/.pi/tasks/<sessionId>-<pid>/<id>.json + <id>.output
//   subagents:  ~/.pi/subagent/history/<sessionId>/<toolCallId>.json, running ids reserved in .ids/sub-N
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const sessionIdOf = (file) => (/_([0-9a-f-]{36})\.jsonl$/i.exec(file || "") || [])[1] || null;
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const preview = (s, n = 160) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);

async function tail(file, bytes = 48 * 1024) {
  const fh = await fsp.open(file, "r").catch(() => null);
  if (!fh) return { text: "", size: 0 };
  try {
    const { size } = await fh.stat(); const start = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - start); await fh.read(buf, 0, buf.length, start);
    let text = buf.toString("utf8"); if (start) text = text.slice(text.indexOf("\n") + 1);
    return { text, size, cut: start > 0 };
  } finally { await fh.close(); }
}

export function createActivity({ home }) {
  const subRoot = path.join(home, ".pi", "subagent", "history");

  async function taskDirs(cwd, sid) {
    const root = path.join(cwd, ".pi", "tasks");
    const names = await fsp.readdir(root).catch(() => []);
    return names.filter((n) => n.startsWith(sid + "-")).map((n) => path.join(root, n));
  }

  async function tasks(cwd, sid) {
    const out = [];
    for (const dir of await taskDirs(cwd, sid)) {
      for (const f of await fsp.readdir(dir).catch(() => [])) {
        if (!f.endsWith(".json")) continue;
        try {
          const t = JSON.parse(await fsp.readFile(path.join(dir, f), "utf8"));
          let status = t.status;
          if (status === "running" && t.pid && !alive(t.pid)) status = "lost"; // pi or the machine went away
          out.push({ kind: "task", id: t.id, name: t.name || preview(t.command, 60), command: t.command, status,
            started: t.startTime, ended: t.endTime || null, exitCode: t.exitCode ?? null, agent: !!t.isAgent, bytes: t.bytesWritten || 0 });
        } catch {}
      }
    }
    return out;
  }

  async function subagents(sid) {
    const dir = path.join(subRoot, sid);
    const files = await fsp.readdir(dir).catch(() => []);
    const out = []; const done = new Set();
    for (const f of files) {
      if (!f.endsWith(".json")) continue;
      try {
        const r = JSON.parse(await fsp.readFile(path.join(dir, f), "utf8"));
        const res = r.result || {};
        done.add(r.runId);
        out.push({ kind: "subagent", id: r.runId || r.id, file: f, name: r.role, task: preview(r.task, 240), status: res.exitCode === 0 && !res.errorMessage ? "completed" : "failed",
          started: r.timestamp - (res.elapsedMs || 0), ended: r.timestamp, background: !!r.background, model: res.model || null, summary: preview(res.summary || r.output, 400) });
      } catch {}
    }
    // Ids are reserved when a run starts and get a record when it ends.
    for (const id of await fsp.readdir(path.join(dir, ".ids")).catch(() => [])) {
      if (done.has(id)) continue;
      const st = await fsp.stat(path.join(dir, ".ids", id)).catch(() => null);
      if (st && Date.now() - st.mtimeMs < 3 * 3600e3) out.push({ kind: "subagent", id, name: "subagent", task: "", status: "running", started: st.mtimeMs, ended: null });
    }
    return out;
  }

  async function list(cwd, sessionFile) {
    const sid = sessionIdOf(sessionFile);
    if (!sid || !cwd) return { jobs: [] };
    const jobs = [...await tasks(cwd, sid), ...await subagents(sid)];
    jobs.sort((a, b) => (a.status === "running") - (b.status === "running") || a.started - b.started).reverse();
    return { jobs };
  }

  async function findTask(cwd, sessionFile, id) {
    const sid = sessionIdOf(sessionFile);
    if (!sid || !ID.test(id)) return null;
    for (const dir of await taskDirs(cwd, sid)) {
      const j = path.join(dir, id + ".json");
      if (fs.existsSync(j)) return { dir, meta: JSON.parse(await fsp.readFile(j, "utf8")) };
    }
    return null;
  }

  async function output(cwd, sessionFile, kind, id) {
    if (kind === "task") {
      const t = await findTask(cwd, sessionFile, id); if (!t) throw new Error("No such task");
      return tail(path.join(t.dir, id + ".output"));
    }
    const sid = sessionIdOf(sessionFile); const dir = path.join(subRoot, sid || "-");
    for (const f of await fsp.readdir(dir).catch(() => [])) {
      if (!f.endsWith(".json")) continue;
      const r = JSON.parse(await fsp.readFile(path.join(dir, f), "utf8"));
      if (r.runId === id || r.id === id) return { text: String(r.output || r.result?.output || ""), size: 0, task: r.task };
    }
    return { text: "", size: 0 };
  }

  async function kill(cwd, sessionFile, id) {
    const t = await findTask(cwd, sessionFile, id);
    if (!t) throw new Error("No such task");
    if (t.meta.status !== "running" || !t.meta.pid) throw new Error("Task is not running");
    await new Promise((res) => execFile("taskkill", ["/pid", String(t.meta.pid), "/T", "/F"], { windowsHide: true }, () => res()));
  }

  return { list, output, kill };
}

// Text files the agent wrote, for the Files list. Images are served as they are.
const IMG = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };
export async function readFileFor(p) {
  const abs = path.resolve(String(p || ""));
  const st = await fsp.stat(abs);
  if (!st.isFile()) throw new Error("Not a file");
  const type = IMG[path.extname(abs).toLowerCase()];
  if (type) return { type, buf: await fsp.readFile(abs) };
  const max = 512 * 1024; const fh = await fsp.open(abs, "r");
  try {
    const buf = Buffer.alloc(Math.min(st.size, max)); await fh.read(buf, 0, buf.length, 0);
    if (buf.subarray(0, 8000).includes(0)) return { json: { path: abs, size: st.size, binary: true } };
    return { json: { path: abs, size: st.size, text: buf.toString("utf8"), cut: st.size > max, mtime: st.mtimeMs } };
  } finally { await fh.close(); }
}
