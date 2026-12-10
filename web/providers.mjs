// Model providers and speech-to-text, the pi way.
// - The provider list comes from pi itself (extensions/providers.ts in the pi-remote-tools package reports it).
// - Signing in runs pi's own login flow inside a background pi process; this file relays its prompts
//   (open a link, enter a code, paste a key) to the app and the answers back.
// - Custom OpenAI-compatible endpoints are written to pi's models.json, as pi documents.
// - Speech to text reads the pi-transcribe package's ~/.pi/agent/transcribe.json.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export function createProviders({ agentDir, log, broadcast, startLoginAgent, afterLogin }) {
  const MODELS = path.join(agentDir, "models.json");
  const AUTH = path.join(agentDir, "auth.json");
  const TRANSCRIBE = path.join(agentDir, "transcribe.json");

  // ---------- catalog reported by pi ----------
  let catalog = { at: 0, providers: [] };
  function setCatalog(list) {
    if (!Array.isArray(list)) return;
    catalog = { at: Date.now(), providers: list.map((p) => ({ ...p })).sort((a, b) => (b.configured - a.configured) || String(a.name).localeCompare(String(b.name))) };
    broadcast({ type: "providers_changed" });
  }
  async function readModelsJson() { try { return JSON.parse(await fsp.readFile(MODELS, "utf8")); } catch { return { providers: {} }; } }
  async function view() {
    const mj = await readModelsJson();
    const custom = new Set(Object.keys(mj.providers || {}));
    return { at: catalog.at, providers: catalog.providers.map((p) => ({ ...p, custom: custom.has(p.id) })), logins: [...logins.values()].filter((l) => !l.closed).map(loginView) };
  }

  // ---------- sign-in, relayed ----------
  const logins = new Map();
  const loginView = (l) => ({ lid: l.lid, provider: l.provider, method: l.method, status: l.status, prompt: l.prompt, events: l.events.slice(-6), error: l.error });
  const push = (l) => broadcast({ type: "provider_login", login: loginView(l) });
  async function startLogin(provider, method) {
    if (!/^[\w.:-]{1,80}$/.test(provider || "")) throw new Error("bad provider");
    if (method !== "oauth" && method !== "api_key") throw new Error("bad method");
    for (const l of logins.values()) if (!l.closed && l.provider === provider) cancel(l.lid);
    const l = { lid: "l" + crypto.randomBytes(6).toString("hex"), provider, method, status: "starting", prompt: null, events: [], answers: [], waiters: [], agent: null, closed: false };
    logins.set(l.lid, l); push(l);
    try { l.agent = await startLoginAgent(`/remote-login ${provider} ${method} ${l.lid}`); }
    catch (e) { finish(l, "error", e.message); }
    setTimeout(() => { if (!l.closed) finish(l, "error", "Sign-in timed out"); }, 15 * 60e3);
    return loginView(l);
  }
  function finish(l, status, error) {
    if (l.closed) return;
    l.status = status; l.error = error || null; l.prompt = null; l.closed = true; push(l);
    for (const w of l.waiters.splice(0)) w({ cancelled: status !== "done" });
    setTimeout(() => { try { l.agent?.stop(); } catch {} }, 1500);
    if (status === "done") afterLogin?.(l.provider);
    setTimeout(() => logins.delete(l.lid), 10 * 60e3);
  }
  function step(lid, s) {
    const l = logins.get(lid); if (!l || l.closed) return;
    if (s.kind === "event") { l.events.push(s.event); if (l.status === "starting") l.status = "waiting"; push(l); }
    else if (s.kind === "prompt") { l.prompt = s.prompt; l.status = "prompt"; push(l); }
    else if (s.kind === "done") finish(l, "done");
    else if (s.kind === "error") finish(l, /cancel/i.test(s.message || "") ? "cancelled" : "error", s.message);
  }
  // Long poll from pi: the next answer, or nothing after 40 s (pi asks again).
  function nextAnswer(lid) {
    const l = logins.get(lid); if (!l) return Promise.resolve({ cancelled: true });
    if (l.closed) return Promise.resolve({ cancelled: true });
    if (l.answers.length) return Promise.resolve({ value: l.answers.shift() });
    return new Promise((ok) => { l.waiters.push(ok); setTimeout(() => { const i = l.waiters.indexOf(ok); if (i >= 0) { l.waiters.splice(i, 1); ok({}); } }, 40000); });
  }
  function answer(lid, value) {
    const l = logins.get(lid); if (!l || l.closed) throw new Error("This sign-in is over");
    l.prompt = null; l.status = "waiting"; push(l);
    const w = l.waiters.shift(); if (w) w({ value: String(value) }); else l.answers.push(String(value));
  }
  function cancel(lid) { const l = logins.get(lid); if (l) finish(l, "cancelled"); }
  // A browser that finished the provider's sign-in lands on http://127.0.0.1:<port>/... (pi's callback
  // listener, on this machine). The apps forward that address here, and a browser on another device can paste it:
  // the server opens it locally, so pi receives the code as if the browser had been on this machine.
  async function finishCallback(raw) {
    let u; try { u = new URL(String(raw || "").trim()); } catch { throw new Error("That is not an address"); }
    if (!/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) throw new Error("Expected an address that starts with http://localhost or http://127.0.0.1");
    const l = [...logins.values()].reverse().find((x) => !x.closed);
    if (!l) throw new Error("No sign-in is waiting. Start it again.");
    if (u.searchParams.get("error")) { finish(l, "error", u.searchParams.get("error_description") || u.searchParams.get("error")); throw new Error(l.error); }
    const target = `http://127.0.0.1:${u.port || 80}${u.pathname}${u.search}`;
    const r = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (!r) {
      // Nothing listens there: this provider asks for the code instead, so hand the address to its prompt.
      answer(l.lid, u.toString());
    }
    const t0 = Date.now();
    while (!l.closed && Date.now() - t0 < 30000) await new Promise((ok) => setTimeout(ok, 300));
    if (!l.closed) throw new Error("pi has not finished the sign-in yet. Check the Providers tab.");
    if (l.status !== "done") throw new Error(l.error || "Sign-in failed");
    return { provider: l.provider, ok: true };
  }

  // ---------- custom OpenAI-compatible endpoints (models.json) ----------
  async function writeModelsJson(mj) {
    if (fs.existsSync(MODELS) && !fs.existsSync(MODELS + ".bak-pi-remote")) await fsp.copyFile(MODELS, MODELS + ".bak-pi-remote");
    const tmp = MODELS + ".tmp"; await fsp.writeFile(tmp, JSON.stringify(mj, null, 2)); await fsp.rename(tmp, MODELS);
  }
  async function discover(baseUrl, apiKey) {
    const r = await fetch(baseUrl.replace(/\/+$/, "") + "/models", { headers: apiKey ? { authorization: "Bearer " + apiKey } : {}, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`${baseUrl}/models returned ${r.status}`);
    const j = await r.json();
    return (j.data || j.models || []).map((m) => (typeof m === "string" ? m : m.id || m.name)).filter(Boolean);
  }
  async function addCustom({ id, name, baseUrl, apiKey, models }) {
    id = String(id || "").trim().toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
    if (!id) throw new Error("Give the provider a short name");
    let u; try { u = new URL(baseUrl); } catch { throw new Error("The base URL is not a web address"); }
    const base = u.toString().replace(/\/+$/, "");
    let ids = (Array.isArray(models) ? models : String(models || "").split(/[\s,]+/)).map((s) => String(s).trim()).filter(Boolean);
    if (!ids.length) ids = await discover(base, apiKey);
    if (!ids.length) throw new Error("The endpoint lists no models; type the model ids");
    const mj = await readModelsJson(); mj.providers ??= {};
    const prev = mj.providers[id] || {};
    mj.providers[id] = {
      ...prev, baseUrl: base, api: prev.api || "openai-completions", apiKey: apiKey || prev.apiKey || "none",
      ...(name ? { name } : {}),
      models: ids.map((mid) => (prev.models || []).find((m) => m.id === mid) || { id: mid }),
    };
    await writeModelsJson(mj);
    return { id, models: ids };
  }
  async function removeCustom(id) {
    const mj = await readModelsJson();
    if (!mj.providers?.[id]) throw new Error("Not a custom provider");
    delete mj.providers[id]; await writeModelsJson(mj);
  }

  // ---------- speech to text (pi-transcribe's config) ----------
  const BASES = { openai: "https://api.openai.com/v1", groq: "https://api.groq.com/openai/v1", mistral: "https://api.mistral.ai/v1", together: "https://api.together.xyz/v1" };
  const ENV = { openai: "OPENAI_API_KEY", groq: "GROQ_API_KEY", mistral: "MISTRAL_API_KEY", together: "TOGETHER_API_KEY", fireworks: "FIREWORKS_API_KEY" };
  const DEFAULT_MODEL = { openai: "gpt-4o-mini-transcribe", groq: "whisper-large-v3-turbo", mistral: "voxtral-mini-latest", together: "openai/whisper-large-v3" };
  async function sttConfig() { try { return JSON.parse(await fsp.readFile(TRANSCRIBE, "utf8")); } catch { return null; } }
  async function sttTarget(cfg) {
    if (cfg.endpoint) return { url: cfg.endpoint, key: cfg.apiKey, model: cfg.model, name: cfg.name || new URL(cfg.endpoint).host };
    if (!cfg.provider) throw new Error("Speech to text is not set up");
    let key = cfg.apiKey;
    if (!key) { try { const a = JSON.parse(await fsp.readFile(AUTH, "utf8"))[cfg.provider]; if (a?.type === "api_key" && a.key && !a.key.startsWith("!")) key = a.key; } catch {} }
    key ||= process.env[ENV[cfg.provider] || ""];
    const base = cfg.baseUrl || BASES[cfg.provider];
    if (!base) throw new Error(`No speech endpoint known for ${cfg.provider}`);
    if (!key) throw new Error(`No API key for ${cfg.provider}: sign in to it under Providers`);
    return { url: base.replace(/\/+$/, "") + "/audio/transcriptions", key, model: cfg.model || DEFAULT_MODEL[cfg.provider], name: cfg.name || cfg.provider };
  }
  async function sttView() {
    const cfg = await sttConfig();
    if (!cfg || (!cfg.endpoint && !cfg.provider)) return { configured: false };
    let ok = null, error = null;
    try {
      const t = await sttTarget(cfg);
      if (cfg.endpoint) { try { await fetch(new URL("/health", t.url), { signal: AbortSignal.timeout(1500) }); ok = true; } catch { ok = false; } }
      else ok = true;
    } catch (e) { ok = false; error = e.message; }
    return { configured: true, name: cfg.name || cfg.provider || "", endpoint: cfg.endpoint || null, provider: cfg.provider || null, model: cfg.model || null, language: cfg.language || null, hasKey: !!cfg.apiKey, ok, error };
  }
  async function sttSave(body) {
    const prev = (await sttConfig()) || {};
    if (body.off) { await fsp.rm(TRANSCRIBE, { force: true }); return sttView(); }
    const next = {};
    for (const k of ["name", "endpoint", "provider", "baseUrl", "model", "language"]) { const v = String(body[k] ?? "").trim(); if (v) next[k] = v; }
    if (next.endpoint) { try { new URL(next.endpoint); } catch { throw new Error("The endpoint is not a web address"); } delete next.provider; }
    if (!next.endpoint && !next.provider) throw new Error("Choose a provider or give an endpoint");
    const key = String(body.apiKey ?? "").trim(); if (key) next.apiKey = key; else if (prev.apiKey && body.keepKey !== false) next.apiKey = prev.apiKey;
    const tmp = TRANSCRIBE + ".tmp"; await fsp.writeFile(tmp, JSON.stringify(next, null, 2), { mode: 0o600 }); await fsp.rename(tmp, TRANSCRIBE);
    broadcast({ type: "transcribe_changed" });
    return sttView();
  }
  async function transcribe(buf, mime, language) {
    const cfg = await sttConfig(); if (!cfg) throw new Error("Speech to text is not set up");
    const t = await sttTarget(cfg);
    const fd = new FormData();
    const ext = /ogg/.test(mime) ? "ogg" : /mp4|m4a|aac/.test(mime) ? "m4a" : /wav/.test(mime) ? "wav" : "webm";
    fd.append("file", new Blob([buf], { type: mime || "audio/webm" }), "audio." + ext);
    if (t.model) fd.append("model", t.model);
    const lang = language || cfg.language; if (lang) fd.append("language", lang);
    fd.append("response_format", "json");
    const r = await fetch(t.url, { method: "POST", body: fd, headers: t.key ? { authorization: "Bearer " + t.key } : {}, signal: AbortSignal.timeout(180000) });
    const raw = await r.text();
    if (!r.ok) throw new Error(`${t.name} returned ${r.status}: ${raw.slice(0, 200)}`);
    try { return { text: String(JSON.parse(raw).text ?? "").trim() }; } catch { return { text: raw.trim() }; }
  }

  return { setCatalog, view, startLogin, step, nextAnswer, answer, cancel, finishCallback, addCustom, removeCustom, discover, sttView, sttSave, transcribe };
}
