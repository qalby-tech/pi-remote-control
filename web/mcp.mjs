// MCP servers for pi-remote.
// Config lives in ~/.pi/agent/mcp.json (pi's own file). Status comes from `pi mcp list --json`,
// sign-in from `pi mcp login`: pi listens on 127.0.0.1:<port>/callback on this machine, so the
// redirect URL the phone or laptop lands on is forwarded to that listener from here.
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import crypto from "node:crypto";

// Checked on 2026-12-06: every OAuth entry reaches its sign-in page, every open entry connects.
export const CATALOG = [
  { id: "notion", name: "Notion", desc: "Pages, databases, comments", url: "https://mcp.notion.com/mcp", auth: "oauth" },
  { id: "linear", name: "Linear", desc: "Issues, projects, cycles", url: "https://mcp.linear.app/mcp", auth: "oauth" },
  { id: "atlassian", name: "Atlassian", desc: "Jira and Confluence", url: "https://mcp.atlassian.com/v1/mcp", auth: "oauth" },
  { id: "github", name: "GitHub", desc: "Repos, issues, pull requests", url: "https://api.githubcopilot.com/mcp/", auth: "token", tokenLabel: "Personal access token" },
  { id: "sentry", name: "Sentry", desc: "Errors and traces", url: "https://mcp.sentry.dev/mcp", auth: "oauth" },
  { id: "figma", name: "Figma", desc: "Design files and variables", url: "https://mcp.figma.com/mcp", auth: "oauth", oauth: { clientName: "Claude Code" } },
  { id: "vercel", name: "Vercel", desc: "Deployments, logs, projects", url: "https://mcp.vercel.com", auth: "oauth" },
  { id: "supabase", name: "Supabase", desc: "Databases, tables, functions", url: "https://mcp.supabase.com/mcp", auth: "oauth" },
  { id: "stripe", name: "Stripe", desc: "Payments, customers, docs", url: "https://mcp.stripe.com", auth: "oauth" },
  { id: "canva", name: "Canva", desc: "Designs and templates", url: "https://mcp.canva.com/mcp", auth: "oauth" },
  { id: "paypal", name: "PayPal", desc: "Invoices, orders, payments", url: "https://mcp.paypal.com/mcp", auth: "oauth" },
  { id: "intercom", name: "Intercom", desc: "Conversations and contacts", url: "https://mcp.intercom.com/mcp", auth: "oauth" },
  { id: "monday", name: "monday.com", desc: "Boards and items", url: "https://mcp.monday.com/mcp", auth: "oauth" },
  { id: "context7", name: "Context7", desc: "Current docs for libraries", url: "https://mcp.context7.com/mcp", auth: "none" },
  { id: "deepwiki", name: "DeepWiki", desc: "Docs for any GitHub repo", url: "https://mcp.deepwiki.com/mcp", auth: "none" },
  { id: "huggingface", name: "Hugging Face", desc: "Models, datasets, Spaces", url: "https://huggingface.co/mcp", auth: "none" },
  { id: "cloudflare-docs", name: "Cloudflare Docs", desc: "Cloudflare documentation", url: "https://docs.mcp.cloudflare.com/mcp", auth: "none" },
  { id: "windows", name: "Windows desktop", desc: "Computer use: see, click and type in apps on the workstation's screen", desktop: true, auth: "local" },
  { id: "playwright", name: "Playwright", desc: "A browser on the workstation", command: "npx", args: ["-y", "@playwright/mcp@latest"], auth: "local" },
].filter((c) => !c.desktop || process.platform === "win32"); // computer use is Windows-only for now (Windows-MCP)

// Windows-MCP runs inside the signed-in Windows session (a logon task), not under pi: pi remote's own
// processes have no desktop, so a server they start would see an empty screen. pi reaches it over loopback.
const DESKTOP_PORT = 8792;
const DESKTOP_URL = `http://127.0.0.1:${DESKTOP_PORT}/mcp`;
const ps = (script, timeout = 60000) => new Promise((resolve) => {
  execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], { windowsHide: true, timeout }, (err, out, errOut) => resolve({ ok: !err, out: String(out || "").trim(), err: String(errOut || err?.message || "").trim() }));
});
const portOpen = () => fetch(DESKTOP_URL, { method: "GET", signal: AbortSignal.timeout(2500) }).then(() => true, () => false);

const NAME_RE = /^[A-Za-z0-9_-]{1,40}$/;
const clean = (s, n = 240) => String(s || "").replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]*>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
const killTree = (p) => { try { execFile("taskkill", ["/pid", String(p.pid), "/T", "/F"], { windowsHide: true }, () => {}); } catch {} };

export function createMcp({ piArgv, spawnOpts = {}, home, log, broadcast, apply }) {
  const AGENT_DIR = path.join(home, ".pi", "agent");
  const FILE = path.join(AGENT_DIR, "mcp.json");

  function run(args, { timeout = 120000, env = {}, onOut } = {}) {
    return new Promise((resolve) => {
      const [cmd, argv] = piArgv(["mcp", ...args]);
      const p = spawn(cmd, argv, { ...spawnOpts, cwd: home, windowsHide: true, env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", ...env } });
      let out = "";
      const add = (d) => { out += d; onOut?.(out, p); };
      p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8");
      p.stdout.on("data", add); p.stderr.on("data", add);
      const t = setTimeout(() => killTree(p), timeout);
      p.on("exit", (code) => { clearTimeout(t); resolve({ code, out }); });
      p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out: e.message }); });
      if (onOut) onOut("", p);
    });
  }
  const parseJson = (out) => { const i = out.indexOf("{"); if (i < 0) return null; try { return JSON.parse(out.slice(i)); } catch { return null; } };

  // ---------- config ----------
  function readCfg() {
    try { const c = JSON.parse(fs.readFileSync(FILE, "utf8").replace(/^\uFEFF/, "")); c.mcpServers ??= {}; return c; } // Windows tools often add a BOM
    catch (e) { if (e.code === "ENOENT") return { mcpServers: {} }; throw new Error("mcp.json is not valid JSON: " + e.message); }
  }
  function writeCfg(c) {
    fs.mkdirSync(AGENT_DIR, { recursive: true });
    if (fs.existsSync(FILE) && !fs.existsSync(FILE + ".bak-pi-remote")) fs.copyFileSync(FILE, FILE + ".bak-pi-remote");
    const tmp = FILE + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(c, null, 2) + "\n"); fs.renameSync(tmp, FILE);
  }

  // ---------- status ----------
  const st = { at: 0, running: null, servers: new Map(), errors: [] };
  function refresh() {
    if (st.running) return st.running;
    const names = Object.keys(readCfg().mcpServers);
    if (!names.length) { st.servers.clear(); st.errors = []; st.at = Date.now(); broadcast({ type: "mcp_status" }); return Promise.resolve(); }
    st.running = run(["list", "--json"], { timeout: 150000 }).then(({ out }) => {
      const j = parseJson(out);
      if (j) {
        st.servers = new Map((j.servers || []).map((s) => [s.name, s]));
        st.errors = (j.errors || []).map((e) => clean(typeof e === "string" ? e : e.message || JSON.stringify(e)));
      } else log("mcp list: unexpected output", clean(out, 400));
      st.at = Date.now();
    }).finally(() => { st.running = null; broadcast({ type: "mcp_status" }); });
    return st.running;
  }
  // A new server is checked on its own (empty agent dir) so the answer comes in seconds.
  async function probe(name, entry) {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pr-mcp-"));
    try {
      await fsp.writeFile(path.join(dir, "mcp.json"), JSON.stringify({ mcpServers: { [name]: entry } }));
      const { out } = await run(["list", "--json"], { timeout: 90000, env: { PI_CODING_AGENT_DIR: dir } });
      const s = parseJson(out)?.servers?.[0];
      if (s) st.servers.set(name, s);
      return s || null;
    } finally { fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); }
  }

  function view() {
    let cfg, cfgError = null;
    try { cfg = readCfg(); } catch (e) { cfg = { mcpServers: {} }; cfgError = e.message; }
    const servers = Object.entries(cfg.mcpServers).map(([name, e]) => {
      const s = st.servers.get(name);
      const enabled = e.enabled !== false;
      const cat = CATALOG.find((c) => (c.desktop && e.url === DESKTOP_URL) || (c.url && c.url === e.url) || (c.command && e.command === c.command && JSON.stringify(e.args) === JSON.stringify(c.args)));
      let state = !enabled ? "disabled" : s?.state || (st.running ? "checking" : "unknown");
      if (enabled && s?.state === "disabled") state = "checking";
      return {
        name, enabled, remote: !!e.url, target: e.url || [e.command, ...(e.args || [])].join(" "),
        exposure: e.exposure || "codemode", state, tools: s?.tools || [], error: s?.error ? clean(s.error) : null,
        catalog: cat?.id || null, title: cat?.name || name, token: !!(e.headers && Object.keys(e.headers).some((k) => /^authorization$/i.test(k))),
        signing: logins.has(name),
      };
    });
    const added = new Set(servers.map((s) => s.catalog).filter(Boolean));
    return {
      servers, errors: [...(cfgError ? [cfgError] : []), ...st.errors], checking: !!st.running, checkedAt: st.at,
      catalog: CATALOG.map(({ id, name, desc, auth, url, command, args, tokenLabel }) => ({ id, name, desc, auth, target: url || (command ? [command, ...args].join(" ") : "windows-mcp, in your Windows session"), tokenLabel, added: added.has(id) })),
      logins: [...logins.values()].map((l) => ({ name: l.name, authUrl: l.authUrl, port: l.port })),
    };
  }

  // ---------- add ----------
  function nameFromUrl(u) {
    const labels = new URL(u).hostname.split(".").filter((x) => !/^(www|mcp|api)$/i.test(x));
    return (labels.length >= 2 ? labels[labels.length - 2] : labels[0] || "remote").toLowerCase();
  }
  function nameFromCommand(argv) {
    const pkg = [...argv].reverse().find((a) => !a.startsWith("-") && /[a-z]/i.test(a)) || "local";
    const m = /^@([^/]+)\/([^@]+)/.exec(pkg);
    let n = m ? (/^(mcp|server|mcp-server)$/i.test(m[2]) ? m[1] : m[2]) : pkg.split(/[\\/]/).pop().replace(/@.*$/, "");
    return n.replace(/\.(exe|cmd|js|py)$/i, "").replace(/^(mcp-server-|server-|mcp-)/i, "").replace(/(-mcp|-mcp-server|-server)$/i, "") || "local";
  }
  function splitArgs(s) {
    const out = []; let cur = "", q = null, has = false;
    for (const ch of String(s).trim()) {
      if (q) { if (ch === q) q = null; else cur += ch; }
      else if (ch === '"' || ch === "'") { q = ch; has = true; }
      else if (/\s/.test(ch)) { if (cur || has) out.push(cur); cur = ""; has = false; }
      else cur += ch;
    }
    if (cur || has) out.push(cur);
    return out;
  }
  const lines = (s, sep) => Object.fromEntries(String(s || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const i = l.indexOf(sep); if (i <= 0) throw new Error(`Expected "KEY${sep === ":" ? ": " : "="}value": ${l}`);
    return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  }));
  function freeName(cfg, base) {
    let n = String(base).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "server";
    const taken = new Set(Object.keys(cfg.mcpServers).map((k) => k.toLowerCase().replace(/_/g, "-")));
    let x = n, i = 2; while (taken.has(x.toLowerCase().replace(/_/g, "-"))) x = `${n}-${i++}`;
    return x;
  }
  function checkEntry(name, e) {
    if (!NAME_RE.test(name)) throw new Error(`Name "${name}": letters, digits, - and _ only`);
    if (!e || typeof e !== "object") throw new Error(`${name}: not an object`);
    if (e.type === "sse" || /\/sse\/?$/.test(e.url || "")) throw new Error(`${name}: SSE is not supported, use the server's streamable HTTP address (often /mcp)`);
    if (e.url) { const u = new URL(e.url); if (!/^https?:$/.test(u.protocol)) throw new Error(`${name}: URL must be http or https`); }
    else if (!e.command) throw new Error(`${name}: needs a url or a command`);
  }

  // Returns [{name, entry}] from the body of POST /api/mcp/add.
  function entriesFrom(body, cfg) {
    if (body.catalog) {
      const c = CATALOG.find((x) => x.id === body.catalog); if (!c) throw new Error("Unknown server");
      const e = c.desktop ? { url: DESKTOP_URL, headers: { Authorization: "Bearer " + desktopKey() } } : c.url ? { url: c.url } : { command: c.command, args: c.args };
      if (c.oauth) e.oauth = { ...c.oauth };
      if (c.auth === "token") { const t = String(body.token || "").trim(); if (!t) throw new Error(c.tokenLabel + " required"); e.headers = { Authorization: "Bearer " + t }; }
      return [{ name: freeName(cfg, c.id), entry: e, auth: c.auth }];
    }
    if (body.json) {
      let j; try { j = JSON.parse(body.json); } catch (e) { throw new Error("Invalid JSON: " + e.message); }
      let map = j.mcpServers || j.servers || j["mcp-servers"] || null;
      if (!map) map = j.url || j.command ? { [body.name || (j.url ? nameFromUrl(j.url) : nameFromCommand([j.command, ...(j.args || [])]))]: j } : j;
      const out = [];
      for (const [n, e0] of Object.entries(map)) {
        const e = { ...e0 }; if (e.type === "local" || e.type === "remote") delete e.type; // OpenCode
        if (e.type === "http" || e.type === "streamable-http" || e.type === "stdio") delete e.type;
        out.push({ name: freeName({ mcpServers: { ...cfg.mcpServers, ...Object.fromEntries(out.map((o) => [o.name, 1])) } }, n), entry: e });
      }
      if (!out.length) throw new Error("No servers in that JSON");
      return out;
    }
    if (body.url) {
      const url = String(body.url).trim(); new URL(url);
      const e = { url }; const h = lines(body.headers, ":"); if (Object.keys(h).length) e.headers = h;
      return [{ name: freeName(cfg, body.name?.trim() || nameFromUrl(url)), entry: e }];
    }
    if (body.command) {
      const argv = splitArgs(body.command); if (!argv.length) throw new Error("Command is empty");
      const e = { command: argv[0], args: argv.slice(1) }; const env = lines(body.env, "="); if (Object.keys(env).length) e.env = env;
      return [{ name: freeName(cfg, body.name?.trim() || nameFromCommand(argv)), entry: e }];
    }
    throw new Error("Nothing to add");
  }

  // ---------- Windows desktop (computer use) ----------
  const DATA = path.join(home, ".pi-remote");
  function desktopKey() {
    const f = path.join(DATA, "desktop-key");
    try { const k = fs.readFileSync(f, "utf8").trim(); if (k.length >= 32) return k; } catch {}
    const k = crypto.randomBytes(24).toString("base64url"); fs.mkdirSync(DATA, { recursive: true }); fs.writeFileSync(f, k); return k;
  }
  async function ensureDesktop() {
    const signedIn = await ps("@(Get-Process explorer -ErrorAction SilentlyContinue | Where-Object SessionId -gt 0).Count");
    if (!(Number(signedIn.out) > 0)) throw new Error("Nobody is signed in to Windows on the workstation, so there is no screen to control. Sign in there (or in its live view), then add it again.");
    const exe = path.join(home, ".local", "bin", "windows-mcp.exe");
    if (!fs.existsSync(exe)) {
      log("desktop: installing windows-mcp");
      const r = await ps(`uv tool install windows-mcp 2>&1; if (-not (Test-Path '${exe}')) { $py = (py -3.12 -c "import sys;print(sys.executable)") 2>$null; if ($py) { uv tool install windows-mcp --python $py 2>&1 } }`, 600000);
      if (!fs.existsSync(exe)) throw new Error("Could not install windows-mcp: " + clean(r.out || r.err, 300));
    }
    const cmd = path.join(DATA, "desktop-mcp.cmd"), vbs = path.join(DATA, "desktop-mcp.vbs");
    fs.writeFileSync(cmd, `@echo off\r\nset ANONYMIZED_TELEMETRY=false\r\nset WINDOWS_MCP_AUTH_KEY=${desktopKey()}\r\n"${exe}" serve --transport streamable-http --host 127.0.0.1 --port ${DESKTOP_PORT} --stateless-http >> "${path.join(DATA, "desktop-mcp.log")}" 2>&1\r\n`);
    fs.writeFileSync(vbs, `CreateObject("WScript.Shell").Run """${cmd}""", 0, False\r\n`); // no console window on the desktop
    const reg = await ps(`$u = whoami; $a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '"${vbs}"'; ` +
      `$t = New-ScheduledTaskTrigger -AtLogOn -User $u; $p = New-ScheduledTaskPrincipal -UserId $u -LogonType Interactive; ` +
      `$s = New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries; ` +
      `Register-ScheduledTask -TaskName pr_desktop -Action $a -Trigger $t -Principal $p -Settings $s -Force | Out-Null; 'ok'`);
    if (!reg.out.endsWith("ok")) throw new Error("Could not register the desktop task: " + clean(reg.err, 300));
    if (!(await portOpen())) {
      await ps("Start-ScheduledTask -TaskName pr_desktop");
      for (let i = 0; i < 40 && !(await portOpen()); i++) await new Promise((r) => setTimeout(r, 1000));
      if (!(await portOpen())) throw new Error("The desktop server did not start. See ~/.pi-remote/desktop-mcp.log on the workstation.");
    }
    log("desktop: windows-mcp running on", DESKTOP_URL);
  }

  async function add(body) {
    if (body.catalog && CATALOG.find((x) => x.id === body.catalog)?.desktop) await ensureDesktop();
    const cfg = readCfg();
    const list = entriesFrom(body, cfg);
    for (const { name, entry } of list) checkEntry(name, entry);
    for (const { name, entry } of list) cfg.mcpServers[name] = entry;
    writeCfg(cfg);
    log("mcp add", list.map((x) => x.name).join(", "));
    const first = list[0];
    let login = null;
    if (list.length === 1 && first.auth === "oauth" && body.login) {
      st.servers.set(first.name, { name: first.name, state: "needs-auth", tools: [] });
      login = await startLogin(first.name);
    }
    // Check the new servers on their own, then let pi pick them up.
    const checked = await Promise.all(list.map(async ({ name, entry }) => ({ name, state: first.auth === "oauth" && login ? "needs-auth" : (await probe(name, entry).catch(() => null))?.state || "unknown" })));
    // A hosted server found in the registry does not say whether it wants a sign-in: ask pi when it did not connect.
    if (!login && body.login === "auto" && list.length === 1 && first.entry.url && checked[0].state !== "connected") {
      st.servers.set(first.name, { name: first.name, state: "needs-auth", tools: [] });
      login = await startLogin(first.name).catch(() => null);
      if (login) checked[0].state = "needs-auth";
    }
    apply();
    broadcast({ type: "mcp_status" });
    return { added: checked, login };
  }

  function update({ name, enabled, exposure }) {
    const cfg = readCfg(); const e = cfg.mcpServers[name]; if (!e) throw new Error("No server " + name);
    if (typeof enabled === "boolean") { if (enabled) delete e.enabled; else e.enabled = false; }
    if (exposure && ["codemode", "deferred", "direct", "hidden"].includes(exposure)) { if (exposure === "codemode") delete e.exposure; else e.exposure = exposure; }
    writeCfg(cfg);
    if (enabled === false) st.servers.delete(name);
    apply();
    if (enabled === true) refresh(); else broadcast({ type: "mcp_status" });
  }

  async function remove({ name }) {
    const cfg = readCfg(); if (!cfg.mcpServers[name]) throw new Error("No server " + name);
    cancelLogin(name);
    await run(["logout", name], { timeout: 20000 }).catch(() => {}); // forget its tokens while the entry still names the URL
    const wasDesktop = cfg.mcpServers[name]?.url === DESKTOP_URL;
    delete cfg.mcpServers[name]; writeCfg(cfg); st.servers.delete(name);
    if (wasDesktop) ps("Stop-ScheduledTask -TaskName pr_desktop -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName pr_desktop -Confirm:$false -ErrorAction SilentlyContinue; Get-CimInstance Win32_Process -Filter \"Name='windows-mcp.exe'\" | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }").catch(() => {});
    log("mcp remove", name);
    apply(); broadcast({ type: "mcp_status" });
  }

  // ---------- OAuth sign-in ----------
  const logins = new Map(); // name -> { name, proc, authUrl, port, done }
  function cancelLogin(name) { const l = logins.get(name); if (l) { logins.delete(name); killTree(l.proc); } }
  function startLogin(name) {
    const old = logins.get(name);
    if (old?.authUrl) return Promise.resolve({ name, authUrl: old.authUrl });
    cancelLogin(name);
    return new Promise((resolve, reject) => {
      let settled = false; const l = { name, proc: null, authUrl: null, port: null };
      const fail = (m) => { if (!settled) { settled = true; if (logins.get(name) === l) logins.delete(name); if (l.proc) killTree(l.proc); reject(new Error(m)); } };
      l.done = run(["login", name, "--timeout", "900"], {
        timeout: 960000,
        onOut: (out, p) => {
          l.proc = p;
          if (!logins.has(name) && !settled) logins.set(name, l);
          const m = /(https?:\/\/\S+)/.exec(out);
          if (m && !l.authUrl) {
            l.authUrl = m[1];
            try { const r = new URL(new URL(l.authUrl).searchParams.get("redirect_uri")); l.port = Number(r.port); } catch {}
            settled = true; broadcast({ type: "mcp_status" }); resolve({ name, authUrl: l.authUrl });
          }
        },
      }).then(({ code, out }) => {
        const mine = logins.get(name) === l; if (mine) logins.delete(name);
        if (!settled) return fail(clean(out.replace(/^.*?failed:\s*/is, ""), 300) || "Sign-in failed");
        if (!mine) return;
        const ok = code === 0;
        l.ok = ok; l.error = ok ? null : clean(out.split(/\r?\n/).filter(Boolean).pop(), 300);
        log("mcp login", name, ok ? "ok" : "failed " + clean(out, 200));
        broadcast({ type: "mcp_login", name, ok, error: l.error });
        if (ok) { apply(); refresh(); } else broadcast({ type: "mcp_status" });
      });
      setTimeout(() => fail("No sign-in page from pi"), 45000);
    });
  }

  // The browser was sent to http://127.0.0.1:<port>/callback?... — replay that request here, where pi listens.
  async function finish(raw) {
    let u; try { u = new URL(String(raw || "").trim()); } catch { throw new Error("That is not a URL"); }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) throw new Error("Expected an address that starts with http://127.0.0.1");
    const l = [...logins.values()].find((x) => x.port && x.port === Number(u.port));
    if (!l) throw new Error("No sign-in is waiting on port " + u.port + ". Start it again.");
    const target = `http://127.0.0.1:${u.port}${u.pathname}${u.search}`;
    const r = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(30000) }).catch((e) => ({ ok: false, status: 0, text: async () => e.message }));
    const body = clean(await r.text().catch(() => ""), 300);
    if (!r.ok) throw new Error(body || "Sign-in was rejected (" + r.status + ")");
    const res = await Promise.race([l.done.then(() => "exit"), new Promise((r2) => setTimeout(() => r2("wait"), 30000))]);
    if (u.searchParams.get("error")) throw new Error(clean(u.searchParams.get("error_description") || u.searchParams.get("error")));
    if (res === "wait") throw new Error("pi did not finish the sign-in: " + (body || r.status));
    if (!l.ok) throw new Error(l.error || "Sign-in failed");
    return { name: l.name, ok: true };
  }

  // ---------- finding servers: the list above first, then the official MCP registry ----------
  const found = new Map(); // id -> how to add it, for the agent's add requests
  const REGISTRY = "https://registry.modelcontextprotocol.io/v0/servers";
  async function search(q) {
    const s = String(q || "").trim().toLowerCase().slice(0, 80);
    if (!s) throw new Error("Give a search word, such as jira or postgres");
    const words = s.split(/\s+/).filter(Boolean);
    const cfg = readCfg();
    const have = Object.entries(cfg.mcpServers).map(([n, e]) => ({ n: n.toLowerCase(), url: e.url, cmd: [e.command, ...(e.args || [])].join(" ") }));
    const out = [];
    for (const c of CATALOG) {
      const hay = (c.id + " " + c.name + " " + c.desc).toLowerCase();
      if (!words.some((w) => hay.includes(w))) continue;
      const id = "list:" + c.id;
      const o = { id, name: c.name, description: c.desc, publisher: "pi remote list", kind: c.url ? "hosted" : "local", signIn: c.auth === "oauth",
        needs: c.auth === "token" ? [{ key: "token", label: c.tokenLabel, secret: true, required: true }] : [],
        connected: have.some((h) => (c.url && h.url === c.url) || h.n === c.id) };
      found.set(id, { catalog: c.id, title: c.name, auth: c.auth, needs: o.needs, view: o }); out.push(o);
    }
    let reg = [];
    try {
      const r = await fetch(`${REGISTRY}?search=${encodeURIComponent(s)}&limit=40`, { signal: AbortSignal.timeout(12000), headers: { accept: "application/json" } });
      if (r.ok) reg = (await r.json()).servers || [];
    } catch (e) { log("mcp registry", e.message); }
    for (const { server: sv, _meta } of reg) {
      const m = _meta?.["io.modelcontextprotocol.registry/official"] || {};
      if (m.isLatest === false || (m.status && m.status !== "active")) continue;
      const remote = (sv.remotes || []).find((x) => x.type === "streamable-http" && x.url && !/[{}]/.test(x.url));
      const pkg = (sv.packages || []).find((x) => ["npm", "pypi"].includes(x.registryType) && (x.transport?.type || "stdio") === "stdio");
      if (!remote && !pkg) continue;
      const id = "reg:" + sv.name;
      if (out.some((o) => o.id === id)) continue;
      const needs = remote
        ? (remote.headers || []).filter((h) => h.isRequired || h.isSecret).map((h) => ({ key: h.name, label: h.name + (h.description ? " (" + clean(h.description, 80) + ")" : ""), secret: !!h.isSecret, required: !!h.isRequired, hint: h.value || "" }))
        : (pkg.environmentVariables || []).filter((v) => v.isRequired || v.isSecret).map((v) => ({ key: v.name, label: v.name + (v.description ? " (" + clean(v.description, 80) + ")" : ""), secret: !!v.isSecret, required: !!v.isRequired, hint: v.default || "" }));
      const short = sv.name.split("/").pop();
      const cmd = pkg && (pkg.registryType === "npm" ? `npx -y ${pkg.identifier}@${pkg.version || "latest"}` : `uvx ${pkg.identifier}${pkg.version ? "==" + pkg.version : ""}`);
      const o = { id, name: sv.title || short, description: clean(sv.description, 200), publisher: sv.name.split("/")[0], kind: remote ? "hosted" : "local",
        ...(remote ? { url: remote.url } : { command: cmd }), signIn: null, needs, website: sv.websiteUrl || sv.repository?.url || undefined,
        connected: have.some((h) => (remote && h.url === remote.url) || (cmd && h.cmd === cmd)) };
      found.set(id, remote ? { url: remote.url, name: short, title: sv.title || short, needs, view: o } : { command: cmd, name: short, title: sv.title || short, needs, view: o });
      out.push(o);
      if (out.length >= 14) break;
    }
    return out;
  }
  const lookup = (id) => found.get(id) || null;
  // Adds a server the agent asked for, after the user said yes and filled in what it needs.
  async function addFound(id, values = {}) {
    const f = found.get(id); if (!f) throw new Error("That result has expired. Search again.");
    for (const n of f.needs || []) if (n.required && !String(values[n.key] || "").trim()) throw new Error(n.label + " is required");
    if (f.catalog) return add({ catalog: f.catalog, token: values.token, login: true });
    const pairs = (f.needs || []).filter((n) => String(values[n.key] || "").trim()).map((n) => [n.key, String(values[n.key]).trim()]);
    if (f.url) return add({ url: f.url, name: f.name, headers: pairs.map(([k, v]) => `${k}: ${v}`).join("\n"), login: "auto" });
    return add({ command: f.command, name: f.name, env: pairs.map(([k, v]) => `${k}=${v}`).join("\n"), login: "auto" });
  }

  return { view, refresh, add, update, remove, startLogin, finish, cancelLogin, logins, search, lookup, addFound };
}
