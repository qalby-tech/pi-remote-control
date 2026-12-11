"use client";
import { useEffect, useMemo, useState } from "react";
import { api, ago } from "@/lib/api";
import { askBrowserPermission, platform } from "@/lib/notify";
import type { LoginEvent, Provider, ProviderLogin, ProvidersView, PushView, SttView } from "@/lib/types";
import { isApp } from "./McpSheet";
import { Chevron, Close, Plus, Trash } from "./Icons";

export type SettingsTab = "providers" | "speech" | "notifications" | "device";
type Props = { tab: SettingsTab; onTab: (t: SettingsTab) => void; logins: ProviderLogin[]; onClose: () => void; toast: (m: string, k?: string) => void; onModelsChanged: () => void };

const SOURCE: Record<string, string> = { stored: "Signed in", environment: "From environment", runtime: "Signed in", fallback: "Ready", models_json_key: "Key in models.json", models_json_command: "Key command" };
const target = () => (isApp() ? undefined : "_blank");

export default function SettingsSheet({ tab, onTab, logins, onClose, toast, onModelsChanged }: Props) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const tabs: [SettingsTab, string][] = [["providers", "Providers"], ["speech", "Speech"], ["notifications", "Notifications"], ...(platform() !== "browser" ? [["device", "This device"] as [SettingsTab, string]] : [])];
  return (
    <div className="modal sheet-modal" role="dialog" aria-modal="true" aria-labelledby="set-h" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card sheet set-card">
        <div className="grip" aria-hidden="true" />
        <div className="card-h">
          <h3 id="set-h">Settings</h3>
          <button className="ibtn" aria-label="Close" onClick={onClose}><Close /></button>
        </div>
        <div className="set-tabs" role="tablist">
          {tabs.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => onTab(k)}>{label}</button>)}
        </div>
        {tab === "providers" && <ProvidersPane logins={logins} toast={toast} onModelsChanged={onModelsChanged} />}
        {tab === "speech" && <SpeechPane toast={toast} />}
        {tab === "notifications" && <NotifyPane toast={toast} />}
        {tab === "device" && <DevicePane />}
      </div>
    </div>
  );
}

// ---------------- providers ----------------
function ProvidersPane({ logins, toast, onModelsChanged }: { logins: ProviderLogin[]; toast: Props["toast"]; onModelsChanged: () => void }) {
  const [data, setData] = useState<ProvidersView | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const load = () => api<ProvidersView>("/api/providers").then(setData).catch((e) => toast(e.message, "error"));
  useEffect(() => { load(); }, []); // eslint-disable-line
  // The list is refreshed by the parent on providers_changed; logins come live from events.
  useEffect(() => { if (logins.some((l) => l.status === "done")) { load(); onModelsChanged(); } }, [logins]); // eslint-disable-line

  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (data?.providers || []).filter((p) => !t || p.name.toLowerCase().includes(t) || p.id.includes(t));
  }, [data, q]);
  const ready = list.filter((p) => p.configured), rest = list.filter((p) => !p.configured);

  async function start(p: Provider, method: "oauth" | "api_key") {
    try { await api("/api/providers/login", { provider: p.id, method }); } catch (e: any) { toast(e.message, "error"); }
  }
  async function logout(p: Provider) {
    try { await api("/api/providers/logout", { provider: p.id }); toast("Signed out of " + p.name); setTimeout(() => { load(); onModelsChanged(); }, 3500); } catch (e: any) { toast(e.message, "error"); }
  }
  async function removeCustom(p: Provider) {
    try { await api("/api/providers/custom/remove", { id: p.id }); toast("Removed " + p.name); load(); onModelsChanged(); } catch (e: any) { toast(e.message, "error"); }
  }

  if (!data) return <p className="muted set-empty">Loading…</p>;
  if (!data.at) return <p className="muted set-empty">pi has not reported its providers yet. Open any chat and try again.</p>;
  const row = (p: Provider) => {
    const isOpen = open === p.id;
    return (
      <div key={p.id} className={"mcp-row" + (isOpen ? " open" : "")}>
        <div className="mcp-line">
          <button className="mcp-main" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : p.id)}>
            <span className={"tile" + (p.local ? " local" : "")} aria-hidden="true">{p.name[0]?.toUpperCase()}</span>
            <span className="mcp-names"><b className="ell">{p.name}</b><code className="ell">{p.id}{p.models ? ` · ${p.models} models` : ""}</code></span>
            <span className={"badge " + (p.configured ? "ok" : "")}>{p.configured ? SOURCE[p.source || ""] || "Ready" : "Not set up"}</span>
            <Chevron size={12} open={isOpen} />
          </button>
        </div>
        {isOpen && (
          <div className="mcp-more">
            {p.label && <p className="muted small">{p.label}</p>}
            <div className="mcp-acts">
              {p.oauth && <button className="btn-primary" onClick={() => start(p, "oauth")}>{p.oauth.label || (p.oauth.subscription ? "Sign in with subscription" : "Sign in")}</button>}
              {p.apiKey?.canLogin && <button className={p.oauth ? "btn" : "btn-primary"} onClick={() => start(p, "api_key")}>{p.configured && p.source === "stored" ? "Replace API key" : "Add API key"}</button>}
              <span className="grow" />
              {p.custom ? <button className="btn btn-del" onClick={() => removeCustom(p)}><Trash size={15} />Remove</button>
                : p.configured && p.source === "stored" && <button className="btn btn-del" onClick={() => logout(p)}>Sign out</button>}
            </div>
            {!p.oauth && !p.apiKey?.canLogin && !p.custom && <p className="muted small">pi reads this provider's credentials from your environment or cloud config.</p>}
          </div>
        )}
      </div>
    );
  };
  return (
    <section className="set-pane">
      {logins.map((l) => <LoginCard key={l.lid} login={l} name={data.providers.find((p) => p.id === l.provider)?.name || l.provider} toast={toast} />)}
      <input className="field" type="search" placeholder="Search providers" aria-label="Search providers" value={q} onChange={(e) => setQ(e.target.value)} />
      {ready.length > 0 && <h4 className="set-h4">Ready</h4>}
      {ready.map(row)}
      {rest.length > 0 && <h4 className="set-h4">Available in pi</h4>}
      {rest.map(row)}
      {adding ? <CustomForm onDone={() => { setAdding(false); load(); onModelsChanged(); }} onCancel={() => setAdding(false)} toast={toast} />
        : <button className="btn set-add" onClick={() => setAdding(true)}><Plus size={14} />Add an OpenAI-compatible endpoint</button>}
      <p className="muted small">The list comes from pi, so providers added by pi packages show up here too. Credentials are stored by pi in its auth.json, as with /login.</p>
    </section>
  );
}

function LoginCard({ login, name, toast }: { login: ProviderLogin; name: string; toast: Props["toast"] }) {
  const [v, setV] = useState(""); const [busy, setBusy] = useState(false);
  useEffect(() => { setV(""); }, [login.prompt]);
  const send = async (value: string) => {
    setBusy(true);
    try { await api("/api/providers/answer", { lid: login.lid, value }); } catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); }
  };
  const cancel = () => api("/api/providers/cancel", { lid: login.lid }).catch(() => {});
  if (login.status === "done") return <div className="mcp-sign ok" role="status"><b>Signed in to {name}.</b> Its models are in the model picker now.</div>;
  if (login.status === "error" || login.status === "cancelled")
    return <div className="mcp-sign bad" role="alert"><b>{login.status === "cancelled" ? "Sign-in cancelled" : `Sign-in to ${name} failed`}</b>{login.error && login.status === "error" && <p className="small">{login.error}</p>}</div>;
  const p = login.prompt;
  return (
    <div className="mcp-sign" role="status">
      <div className="mcp-sign-h"><b>Signing in to {name}</b><button className="linkish" onClick={cancel}>Cancel</button></div>
      {login.events.map((e, i) => <LoginStep key={i} e={e} toast={toast} />)}
      {login.status === "starting" && <p className="muted small">Starting…</p>}
      {!p && login.status !== "starting" && login.events.some((e) => e.type === "auth_url") && <PasteBack toast={toast} />}
      {p && p.type === "select" && (
        <div className="set-choices"><p className="small">{p.message}</p>
          {p.options.map((o) => <button key={o.id} className="btn set-choice" disabled={busy} onClick={() => send(o.id)}><b>{o.label}</b>{o.description && <span className="muted small">{o.description}</span>}</button>)}
        </div>
      )}
      {p && p.type !== "select" && (
        <form className="path-form" onSubmit={(e) => { e.preventDefault(); if (v.trim()) send(v.trim()); }}>
          <label htmlFor={"lp-" + login.lid} className="small">{p.message}</label>
          <div className="set-inline">
            <input id={"lp-" + login.lid} type={p.type === "secret" ? "password" : "text"} autoComplete="off" spellCheck={false} placeholder={p.placeholder || (p.type === "manual_code" ? "Paste the code or the final address" : "")} value={v} onChange={(e) => setV(e.target.value)} autoFocus />
            <button className="btn-primary" disabled={busy || !v.trim()}>Continue</button>
          </div>
          {p.type === "manual_code" && <p className="muted small">After you approve, the browser may stop on a 127.0.0.1 page that does not load. Paste that page's full address here.</p>}
        </form>
      )}
    </div>
  );
}

// After approving, the browser lands on http://localhost:<port>/… which only exists on the machine that runs pi.
// On a phone or another computer that page does not load: its address, pasted here, finishes the sign-in.
function PasteBack({ toast }: { toast: Props["toast"] }) {
  const [v, setV] = useState(""); const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { await api("/api/providers/finish", { url: v.trim() }); setV(""); } catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); }
  };
  return (
    <form className="path-form" onSubmit={(e) => { e.preventDefault(); if (v.trim()) go(); }}>
      <label htmlFor="paste-back" className="small">Page did not load after you approved? Copy its address from the browser and paste it here.</label>
      <div className="set-inline">
        <input id="paste-back" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="http://localhost:…/callback?code=…" value={v} onChange={(e) => setV(e.target.value)} />
        <button className="btn-primary" disabled={busy || !v.trim()}>{busy ? "Finishing…" : "Finish sign-in"}</button>
      </div>
    </form>
  );
}

function LoginStep({ e, toast }: { e: LoginEvent; toast: Props["toast"] }) {
  if (e.type === "auth_url") return <p className="small"><a className="btn btn-sm" href={e.url} target={target()} rel="noreferrer">Open the sign-in page</a>{e.instructions && <span className="muted"> {e.instructions}</span>}</p>;
  if (e.type === "device_code") return (
    <div className="set-code">
      <span className="small">Open <a href={e.verificationUri} target={target()} rel="noreferrer">{e.verificationUri.replace(/^https?:\/\//, "")}</a> and enter</span>
      <button className="set-code-v" title="Copy" onClick={() => navigator.clipboard?.writeText(e.userCode).then(() => toast("Code copied"), () => {})}>{e.userCode}</button>
    </div>
  );
  if (e.type === "info") return <p className="small">{e.message} {e.links?.map((l) => <a key={l.url} href={l.url} target={target()} rel="noreferrer">{l.label || l.url}</a>)}</p>;
  return <p className="muted small">{e.message}</p>;
}

function CustomForm({ onDone, onCancel, toast }: { onDone: () => void; onCancel: () => void; toast: Props["toast"] }) {
  const [f, setF] = useState({ id: "", name: "", baseUrl: "", apiKey: "", models: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  async function discover() {
    setBusy(true);
    try { const r = await api<{ models: string[] }>("/api/providers/discover", { baseUrl: f.baseUrl, apiKey: f.apiKey }); setF({ ...f, models: r.models.join(", ") }); toast(`Found ${r.models.length} models`); }
    catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const r = await api<{ id: string; models: string[] }>("/api/providers/custom", f); toast(`Added ${r.id} with ${r.models.length} models`); onDone(); }
    catch (err: any) { toast(err.message, "error"); } finally { setBusy(false); }
  }
  return (
    <form className="set-form" onSubmit={save}>
      <h4 className="set-h4">OpenAI-compatible endpoint</h4>
      <p className="muted small">Ollama, llama.cpp, vLLM, LM Studio, or any service with an OpenAI-style API. pi saves it in models.json.</p>
      <label>Short name<input className="field" required placeholder="ollama" value={f.id} onChange={set("id")} /></label>
      <label>Base URL<input className="field mono" required inputMode="url" placeholder="http://127.0.0.1:11434/v1" value={f.baseUrl} onChange={set("baseUrl")} /></label>
      <label><span>API key <span className="muted">(optional)</span></span><input className="field mono" type="password" autoComplete="off" value={f.apiKey} onChange={set("apiKey")} /></label>
      <label><span>Models <span className="muted">(empty: ask the endpoint)</span></span>
        <div className="set-inline"><input className="field mono" placeholder="llama3.3, qwen3" value={f.models} onChange={set("models")} /><button type="button" className="btn" disabled={busy || !f.baseUrl} onClick={discover}>Find</button></div>
      </label>
      <div className="mcp-acts"><button className="btn-primary" disabled={busy}>Add</button><button type="button" className="btn" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

// ---------------- speech to text ----------------
const STT_PROVIDERS = [["openai", "OpenAI"], ["groq", "Groq"], ["mistral", "Mistral"], ["together", "Together"]];
function SpeechPane({ toast }: { toast: Props["toast"] }) {
  const [v, setV] = useState<SttView | null>(null);
  const [mode, setMode] = useState<"endpoint" | "provider">("endpoint");
  const [f, setF] = useState({ name: "", endpoint: "", provider: "groq", model: "", language: "", apiKey: "" });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SttView>("/api/transcribe").then((r) => {
      setV(r);
      if (r.configured) { setMode(r.endpoint ? "endpoint" : "provider"); setF({ name: r.name || "", endpoint: r.endpoint || "", provider: r.provider || "groq", model: r.model || "", language: r.language || "", apiKey: "" }); }
    }).catch((e) => toast(e.message, "error"));
  }, []); // eslint-disable-line
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { const body = mode === "endpoint" ? { ...f, provider: "" } : { ...f, endpoint: "" }; setV(await api<SttView>("/api/transcribe", body)); toast("Saved"); }
    catch (err: any) { toast(err.message, "error"); } finally { setBusy(false); }
  }
  async function off() { setBusy(true); try { setV(await api<SttView>("/api/transcribe", { off: true })); toast("Speech to text is off"); } catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); } }
  if (!v) return <p className="muted set-empty">Loading…</p>;
  return (
    <section className="set-pane">
      <p className="set-status">
        {v.configured ? <><span className={"badge " + (v.ok ? "ok" : v.ok === false ? "bad" : "")}>{v.ok ? "Working" : v.ok === false ? "Not reachable" : "Set"}</span> <b>{v.name}</b>{v.error && <span className="muted small"> {v.error}</span>}</>
          : <><span className="badge">Off</span> The microphone button and the agent's transcribe tool need an engine.</>}
      </p>
      <form className="set-form" onSubmit={save}>
        <div className="seg seg-2" role="radiogroup" aria-label="Engine">
          <button type="button" role="radio" aria-checked={mode === "endpoint"} className={mode === "endpoint" ? "on" : ""} onClick={() => setMode("endpoint")}>Your server</button>
          <button type="button" role="radio" aria-checked={mode === "provider"} className={mode === "provider" ? "on" : ""} onClick={() => setMode("provider")}>A provider</button>
        </div>
        {mode === "endpoint" ? <>
          <p className="muted small">Any OpenAI-compatible /v1/audio/transcriptions endpoint: whisper.cpp server, faster-whisper-server, GigaAM.</p>
          <label>Endpoint<input className="field mono" required inputMode="url" placeholder="http://127.0.0.1:8091/v1/audio/transcriptions" value={f.endpoint} onChange={set("endpoint")} /></label>
          <label><span>Display name <span className="muted">(optional)</span></span><input className="field" placeholder="Whisper" value={f.name} onChange={set("name")} /></label>
          <label><span>API key <span className="muted">(optional{v.hasKey ? ", one is saved" : ""})</span></span><input className="field mono" type="password" autoComplete="off" value={f.apiKey} onChange={set("apiKey")} /></label>
        </> : <>
          <p className="muted small">Uses the key you signed in with under Providers.</p>
          <label>Provider<select className="field" value={f.provider} onChange={set("provider")}>{STT_PROVIDERS.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></label>
        </>}
        <label><span>Model <span className="muted">(optional)</span></span><input className="field mono" placeholder={mode === "provider" ? "default for the provider" : ""} value={f.model} onChange={set("model")} /></label>
        <label><span>Language <span className="muted">(optional, ISO code)</span></span><input className="field mono" placeholder="auto" maxLength={8} value={f.language} onChange={set("language")} /></label>
        <div className="mcp-acts"><button className="btn-primary" disabled={busy}>Save</button>{v.configured && <button type="button" className="btn" disabled={busy} onClick={off}>Turn off</button>}</div>
      </form>
      <p className="muted small">Saved to ~/.pi/agent/transcribe.json, which the pi-transcribe package also reads, so pi in a terminal uses the same engine.</p>
    </section>
  );
}

// ---------------- notifications ----------------
function NotifyPane({ toast }: { toast: Props["toast"] }) {
  const [v, setV] = useState<PushView | null>(null);
  const [perm, setPerm] = useState<string>(typeof Notification !== "undefined" ? Notification.permission : "denied");
  const plat = platform();
  useEffect(() => { api<PushView>("/api/push").then(setV).catch((e) => toast(e.message, "error")); }, []); // eslint-disable-line
  const test = async () => { try { const r = await api<{ sent: number }>("/api/push/test", {}); toast(r.sent ? `Sent to ${r.sent} phone${r.sent > 1 ? "s" : ""}` : "Sent"); } catch (e: any) { toast(e.message, "error"); } };
  return (
    <section className="set-pane">
      <p className="small">You get a notification when a chat finishes or needs your answer, unless you are looking at that chat.</p>
      <h4 className="set-h4">This device</h4>
      {plat === "android" && <p className="small">{v?.fcm ? "Push comes through Firebase, even when the app is closed." : "Push is off until the server has a Firebase key (below)."}</p>}
      {plat === "desktop" && <p className="small">System notifications. Closing the window keeps pi remote in the tray so they keep coming; quit it from the tray icon.</p>}
      {plat === "browser" && (
        perm === "granted" ? <p className="small">Browser notifications are on while this tab is open. For notifications with the app closed, install the pi remote app.</p>
          : <p className="small"><button className="btn btn-sm" onClick={async () => setPerm(String(await askBrowserPermission()))}>Allow browser notifications</button> {perm === "denied" && <span className="muted">Blocked in this browser's site settings.</span>}</p>
      )}
      <h4 className="set-h4">Phones</h4>
      {v && !v.fcm && <p className="muted small">To push to Android, put your Firebase service account key at <code>{v.keyFile}</code> and google-services.json into the app build. See docs/push.md.</p>}
      {v && v.devices.length === 0 && <p className="muted small">No phones registered yet. Open the pi remote app on your phone once.</p>}
      {v?.devices.map((d) => <p key={d.id} className="small set-dev"><b>{d.name || d.platform}</b> <span className="muted">· seen {ago(d.seen)}</span></p>)}
      <div className="mcp-acts"><button className="btn" onClick={test}>Send a test notification</button></div>
    </section>
  );
}

// ---------------- this device (apps) ----------------
function DevicePane() {
  const [v, setV] = useState(location.origin);
  const [err, setErr] = useState("");
  const inApp = (() => { try { return localStorage.getItem("pr-app") === "1" || "__TAURI_INTERNALS__" in window || "PiNative" in window; } catch { return false; } })();
  const home = (() => { try { return localStorage.getItem("pr-app-home"); } catch { return null; } })();
  const go = () => {
    let s = v.trim();
    if (s && !/^https?:\/\//i.test(s)) s = "https://" + s;
    let u: URL; try { u = new URL(s); } catch { setErr("That is not a web address. Example: https://pi.example.com"); return; }
    if (u.origin === location.origin) { setErr("You are already on this server."); return; }
    if (inApp) {
      // The app's start page keeps the server address; send the new one there so the app opens it from now on.
      // Older apps did not pass their start page: the Tauri start page lives at tauri.localhost (Windows, Android) or tauri://localhost.
      const start = home || (/Windows|Android/i.test(navigator.userAgent) ? "http://tauri.localhost/" : "tauri://localhost/");
      location.href = start + "?setup&server=" + encodeURIComponent(u.origin); // older start pages show their connect form
    } else location.href = u.origin;
  };
  return (
    <section className="set-pane">
      <p className="small">Connected to <b>{location.host}</b></p>
      <form className="path-form" onSubmit={(e) => { e.preventDefault(); go(); }}>
        <label htmlFor="srv" className="small">Switch to another pi remote server</label>
        <div className="set-inline">
          <input id="srv" type="text" inputMode="url" autoComplete="url" spellCheck={false} value={v} onChange={(e) => { setV(e.target.value); setErr(""); }} />
          <button className="btn-primary" disabled={!v.trim()}>Switch</button>
        </div>
        {err && <p className="err small" role="alert">{err}</p>}
      </form>
      {inApp && home && <a className="btn btn-sm" href={home + "?setup"}>Open the app's connect screen</a>}
    </section>
  );
}
