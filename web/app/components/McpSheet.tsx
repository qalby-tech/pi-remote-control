"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import type { McpCatalogItem, McpServer, McpView } from "@/lib/types";
import { Chevron, Close, Plus, Trash } from "./Icons";

/** Running inside the desktop or Android app: the app catches the 127.0.0.1 sign-in redirect itself. */
export const isApp = () => { try { return localStorage.getItem("pr-app") === "1"; } catch { return false; } };

type Props = {
  data: McpView; start: "servers" | "add"; busy: boolean; onClose: () => void;
  onData: (v: McpView) => void; toast: (m: string, k?: string) => void;
};
const AUTH_TAG: Record<string, string> = { oauth: "Sign-in", token: "Token", none: "Open", local: "Local" };

export function stateText(s: McpServer) {
  if (!s.enabled) return "Off";
  if (s.signing) return "Signing in";
  switch (s.state) {
    case "connected": return `${s.tools.length} tool${s.tools.length === 1 ? "" : "s"}`;
    case "needs-auth": return "Sign in";
    case "failed": return "Error";
    default: return "Checking";
  }
}
export const stateKind = (s: McpServer) => (!s.enabled ? "off" : s.signing ? "wait" : s.state === "connected" ? "ok" : s.state === "needs-auth" ? "auth" : s.state === "failed" ? "bad" : "wait");

export default function McpSheet({ data, start, busy, onClose, onData, toast }: Props) {
  const [tab, setTab] = useState<"servers" | "add">(data.servers.length ? start : "add");
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState<string | null>(null);

  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const saved = () => setNote(busy ? "Applies after this reply" : "Saved");

  /** Opens the provider's page. In a browser the tab is opened during the tap so it is not blocked as a pop-up. */
  async function signIn(get: () => Promise<{ name: string; authUrl: string } | null>) {
    const app = isApp();
    const w = app ? null : window.open("", "_blank");
    try {
      const r = await get();
      if (!r) { w?.close(); return; }
      if (app) { location.href = r.authUrl; return; }
      if (w) w.location.href = r.authUrl;
    } catch (e: any) { w?.close(); toast(e.message, "error"); }
  }
  const login = (name: string) => signIn(async () => {
    setPending(name);
    try { const r = await api<{ name: string; authUrl: string }>("/api/mcp/login", { name }); onData(await api<McpView>("/api/mcp")); return r; }
    finally { setPending(null); }
  });

  async function addCatalog(c: McpCatalogItem, token?: string) {
    if (c.auth === "oauth") {
      return signIn(async () => {
        setPending(c.id);
        try {
          const r = await api<McpView & { login: { name: string; authUrl: string } | null }>("/api/mcp/add", { catalog: c.id, login: true });
          onData(r); setTab("servers"); setOpen(r.login?.name || null); saved();
          return r.login;
        } finally { setPending(null); }
      });
    }
    setPending(c.id);
    try {
      const r = await api<McpView & { added: { name: string; state: string }[] }>("/api/mcp/add", { catalog: c.id, token });
      onData(r); setTab("servers"); setOpen(r.added[0]?.name || null); saved();
      report(r.added);
    } catch (e: any) { toast(e.message, "error"); } finally { setPending(null); }
  }
  function report(added: { name: string; state: string }[]) {
    const bad = added.filter((a) => a.state === "failed");
    if (bad.length) toast(`${bad.map((b) => b.name).join(", ")}: could not connect`, "error");
    else toast(added.length === 1 ? `Added ${added[0].name}` : `Added ${added.length} servers`);
  }
  async function toggle(s: McpServer) {
    onData({ ...data, servers: data.servers.map((x) => (x.name === s.name ? { ...x, enabled: !s.enabled, state: s.enabled ? "disabled" : "checking" } : x)) });
    try { onData(await api<McpView>("/api/mcp/update", { name: s.name, enabled: !s.enabled })); saved(); }
    catch (e: any) { toast(e.message, "error"); api<McpView>("/api/mcp").then(onData).catch(() => {}); }
  }
  async function remove(s: McpServer) {
    setPending(s.name);
    try { onData(await api<McpView>("/api/mcp/remove", { name: s.name })); setOpen(null); saved(); toast("Removed " + s.title); }
    catch (e: any) { toast(e.message, "error"); } finally { setPending(null); }
  }

  return (
    <div className="modal sheet-modal" role="dialog" aria-modal="true" aria-labelledby="mcp-h" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card sheet mcp-card">
        <div className="grip" aria-hidden="true" />
        <div className="card-h">
          <h3 id="mcp-h">MCP</h3>
          <span className="save-note" aria-live="polite">{data.checking ? "Checking" : note}</span>
          <button className="ibtn" aria-label="Close" onClick={onClose}><Close /></button>
        </div>
        <div className="seg seg-2" role="tablist">
          <button role="tab" aria-selected={tab === "servers"} className={tab === "servers" ? "on" : ""} onClick={() => setTab("servers")}>Servers{data.servers.length ? ` ${data.servers.length}` : ""}</button>
          <button role="tab" aria-selected={tab === "add"} className={tab === "add" ? "on" : ""} onClick={() => setTab("add")}>Add</button>
        </div>

        {data.logins.map((l) => <SignIn key={l.name} login={l} title={data.servers.find((s) => s.name === l.name)?.title || l.name} onData={onData} toast={toast} />)}

        {tab === "servers" ? (
          <section className="mcp-list">
            {data.servers.length === 0 && <div className="mcp-empty"><p className="muted">No servers yet.</p><button className="btn-primary" onClick={() => setTab("add")}><Plus size={15} />Add</button></div>}
            {data.servers.map((s) => {
              const isOpen = open === s.name;
              const k = stateKind(s);
              return (
                <div key={s.name} className={"mcp-row" + (isOpen ? " open" : "")}>
                  <div className="mcp-line">
                    <button className="mcp-main" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.name)}>
                      <span className={"tile" + (s.remote ? "" : " local")} aria-hidden="true">{s.title[0]?.toUpperCase()}</span>
                      <span className="mcp-names"><b className="ell">{s.title}</b><code className="ell">{s.target}</code></span>
                      <span className={"badge " + k}>{stateText(s)}</span>
                      <Chevron size={12} open={isOpen} />
                    </button>
                    <button role="switch" aria-checked={s.enabled} aria-label={(s.enabled ? "Turn off " : "Turn on ") + s.title} className={"switch" + (s.enabled ? " on" : "")} onClick={() => toggle(s)}><i /></button>
                  </div>
                  {isOpen && (
                    <div className="mcp-more">
                      {s.error && <pre className="ui-detail">{s.error}</pre>}
                      {s.tools.length > 0 && <div className="tools">{s.tools.map((t) => <code key={t}>{t}</code>)}</div>}
                      <div className="mcp-acts">
                        {s.remote && s.enabled && s.state === "needs-auth" && !s.signing && (
                          <button className="btn-primary" disabled={pending === s.name} onClick={() => login(s.name)}>Sign in</button>
                        )}
                        <span className="grow" />
                        <button className="btn btn-del" disabled={pending === s.name} onClick={() => remove(s)}><Trash size={15} />Remove</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {data.errors.map((e, i) => <p key={i} className="err-text">{e}</p>)}
            {data.servers.length > 0 && <button className="linkish recheck" disabled={data.checking} onClick={() => api<McpView>("/api/mcp?check=1").then(onData).catch(() => {})}>Check again</button>}
          </section>
        ) : (
          <AddPane data={data} pending={pending} onCatalog={addCatalog} onCustom={async (body) => {
            const r = await api<McpView & { added: { name: string; state: string }[] }>("/api/mcp/add", body);
            onData(r); setTab("servers"); setOpen(r.added[0]?.name || null); saved(); report(r.added);
          }} toast={toast} />
        )}
      </div>
    </div>
  );
}

export function SignIn({ login, title, onData, toast }: { login: { name: string; authUrl: string }; title: string; onData: (v: McpView) => void; toast: (m: string, k?: string) => void }) {
  const [v, setV] = useState(""); const [busy, setBusy] = useState(false);
  async function finish(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try { await api("/api/mcp/finish", { url: v }); toast("Connected " + title); onData(await api<McpView>("/api/mcp")); }
    catch (err: any) { toast(err.message, "error"); } finally { setBusy(false); }
  }
  return (
    <div className="mcp-sign" role="status">
      <div className="mcp-sign-h">
        <b>Signing in to {title}</b>
        <a className="btn btn-sm" href={login.authUrl} target={isApp() ? undefined : "_blank"} rel="noreferrer">Open page</a>
        <button className="linkish" onClick={() => api<McpView>("/api/mcp/login", { name: login.name, cancel: true }).then(onData).catch(() => {})}>Cancel</button>
      </div>
      <form className="path-form" onSubmit={finish}>
        <label htmlFor={"cb-" + login.name} className="sr">Redirect address</label>
        <input id={"cb-" + login.name} inputMode="url" autoComplete="off" spellCheck={false} placeholder="http://127.0.0.1:…/callback?code=…" value={v} onChange={(e) => setV(e.target.value)} />
        <button className="btn-primary" disabled={busy || !v.trim()}>Finish</button>
      </form>
      <p className="muted small">After you approve, the browser stops on a 127.0.0.1 page that does not load. Paste its address here.</p>
    </div>
  );
}

function AddPane({ data, pending, onCatalog, onCustom, toast }: {
  data: McpView; pending: string | null; onCatalog: (c: McpCatalogItem, token?: string) => void;
  onCustom: (body: Record<string, string>) => Promise<void>; toast: (m: string, k?: string) => void;
}) {
  const [mode, setMode] = useState<"directory" | "custom">("directory");
  const [kind, setKind] = useState<"url" | "command" | "json">("url");
  const [f, setF] = useState({ name: "", url: "", headers: "", command: "", env: "", json: "" });
  const [tokenFor, setTokenFor] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    const body: Record<string, string> = kind === "url" ? { name: f.name, url: f.url, headers: f.headers } : kind === "command" ? { name: f.name, command: f.command, env: f.env } : { name: f.name, json: f.json };
    try { await onCustom(body); setF({ name: "", url: "", headers: "", command: "", env: "", json: "" }); }
    catch (err: any) { toast(err.message, "error"); } finally { setBusy(false); }
  }
  const ready = kind === "url" ? f.url.trim() : kind === "command" ? f.command.trim() : f.json.trim();

  return (
    <section className="mcp-add">
      <div className="seg seg-2 seg-quiet" role="tablist">
        <button role="tab" aria-selected={mode === "directory"} className={mode === "directory" ? "on" : ""} onClick={() => setMode("directory")}>Directory</button>
        <button role="tab" aria-selected={mode === "custom"} className={mode === "custom" ? "on" : ""} onClick={() => setMode("custom")}>Custom</button>
      </div>

      {mode === "directory" ? (
        <ul className="cat">
          {data.catalog.map((c) => (
            <li key={c.id} className={"cat-i" + (tokenFor === c.id ? " open" : "")}>
              <span className={"tile" + (c.auth === "local" ? " local" : "")} aria-hidden="true">{c.name[0]}</span>
              <span className="cat-t"><b>{c.name}<small className={"tag " + c.auth}>{AUTH_TAG[c.auth]}</small></b><span className="muted ell">{c.desc}</span></span>
              {c.added ? <span className="added">Added</span>
                : <button className="btn btn-sm" disabled={pending === c.id} onClick={() => (c.auth === "token" ? setTokenFor(tokenFor === c.id ? null : c.id) : onCatalog(c))}>{pending === c.id ? "Adding" : "Add"}</button>}
              {tokenFor === c.id && !c.added && (
                <form className="path-form cat-token" onSubmit={(e) => { e.preventDefault(); onCatalog(c, token); setToken(""); setTokenFor(null); }}>
                  <label htmlFor={"tk-" + c.id} className="sr">{c.tokenLabel}</label>
                  <input id={"tk-" + c.id} type="password" autoComplete="off" placeholder={c.tokenLabel} value={token} onChange={(e) => setToken(e.target.value)} autoFocus />
                  <button className="btn-primary" disabled={!token.trim()}>Add</button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <form className="custom" onSubmit={submit}>
          <div className="seg seg-3" role="radiogroup" aria-label="Server type">
            {(["url", "command", "json"] as const).map((k) => (
              <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{k === "url" ? "URL" : k === "command" ? "Command" : "JSON"}</button>
            ))}
          </div>
          {kind !== "json" && <label className="fl"><span>Name</span><input className="field" placeholder="from the address" value={f.name} onChange={set("name")} autoComplete="off" /></label>}
          {kind === "url" && <>
            <label className="fl"><span>URL</span><input className="field mono" inputMode="url" placeholder="https://example.com/mcp" value={f.url} onChange={set("url")} autoComplete="off" spellCheck={false} /></label>
            <label className="fl"><span>Headers</span><textarea className="field mono" rows={2} placeholder="Authorization: Bearer …" value={f.headers} onChange={set("headers")} spellCheck={false} /></label>
          </>}
          {kind === "command" && <>
            <label className="fl"><span>Command</span><input className="field mono" placeholder="npx -y @scope/server-name" value={f.command} onChange={set("command")} autoComplete="off" spellCheck={false} /></label>
            <label className="fl"><span>Environment</span><textarea className="field mono" rows={2} placeholder="API_KEY=…" value={f.env} onChange={set("env")} spellCheck={false} /></label>
          </>}
          {kind === "json" && <label className="fl"><span>Config</span><textarea className="field mono" rows={8} placeholder={'{\n  "mcpServers": {\n    "name": { "command": "npx", "args": ["-y", "…"] }\n  }\n}'} value={f.json} onChange={set("json")} spellCheck={false} /></label>}
          <div className="ui-actions"><button className="btn-primary" disabled={busy || !ready}>{busy ? "Checking" : "Add"}</button></div>
        </form>
      )}
    </section>
  );
}
