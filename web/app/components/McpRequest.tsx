"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { SignIn } from "./McpSheet";

export type Need = { key: string; label: string; secret: boolean; required: boolean; hint?: string };
export type McpReq = {
  rid: string; agent: string; reason: string; status: string; error?: string | null; name?: string;
  login?: { name: string; authUrl: string } | null;
  item: { id: string; name: string; description?: string; publisher?: string; kind?: "hosted" | "local"; url?: string; command?: string; signIn?: boolean | null; needs?: Need[]; website?: string; connected?: boolean };
};

/** The agent asked to add an MCP server: the user decides here, signs in or types keys here. */
export default function McpRequestCard({ r, toast, onChange }: { r: McpReq; toast: (m: string, k?: string) => void; onChange: (r: McpReq) => void }) {
  const [vals, setVals] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const it = r.item; const needs = it.needs || [];
  const done = ["added", "declined", "failed", "cancelled", "expired"].includes(r.status);

  async function decide(approve: boolean) {
    setBusy(true);
    try { onChange(await api<McpReq>("/api/mcp/decide", { rid: r.rid, approve, values: vals })); }
    catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); }
  }

  if (done) {
    const text = { added: `Added ${it.name}`, declined: `Declined ${it.name}`, failed: r.error || `Could not add ${it.name}`, cancelled: `Request for ${it.name} cancelled`, expired: `Request for ${it.name} timed out` }[r.status];
    return <div className={"note" + (r.status === "failed" ? " note-bad" : "")}>{text}</div>;
  }
  return (
    <section className="mcpreq" aria-label={"Add " + it.name}>
      <div className="mcpreq-h">
        <b>Add {it.name}?</b>
        <span className="mcpreq-src">{it.publisher}{it.kind === "local" ? ", runs on this computer" : ", hosted"}</span>
      </div>
      {r.reason && <p className="mcpreq-why">{r.reason}</p>}
      {it.description && <p className="muted small">{it.description}</p>}
      {it.kind === "local" && it.command && <p className="mcpreq-warn">Starts <code>{it.command}</code> on the workstation. Add it only if you trust the publisher.</p>}
      {it.website && <a className="linkish small" href={it.website} target="_blank" rel="noreferrer">About this server</a>}

      {r.status === "signin" && r.login ? (
        <>
          <SignIn login={r.login} title={it.name} onData={() => {}} toast={toast} />
          <div className="mcpreq-act"><button className="linkish" disabled={busy} onClick={() => decide(false)}>Cancel</button></div>
        </>
      ) : (
        <form className="mcpreq-form" onSubmit={(e) => { e.preventDefault(); decide(true); }}>
          {needs.map((n) => (
            <label key={n.key} className="mcpreq-field">
              <span>{n.label}{n.required ? "" : " (optional)"}</span>
              <input type={n.secret ? "password" : "text"} autoComplete="off" spellCheck={false} placeholder={n.hint || ""}
                value={vals[n.key] || ""} onChange={(e) => setVals({ ...vals, [n.key]: e.target.value })} />
            </label>
          ))}
          {r.error && <p className="mcpreq-err">{r.error}</p>}
          <div className="mcpreq-act">
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => decide(false)}>Decline</button>
            <button className="btn-primary" disabled={busy || r.status === "adding" || needs.some((n) => n.required && !vals[n.key]?.trim())}>
              {r.status === "adding" || busy ? "Adding" : it.signIn ? "Add and sign in" : "Add"}
            </button>
          </div>
          {needs.some((n) => n.secret) && <p className="muted small">Keys go into the workstation's MCP settings, not into the chat.</p>}
        </form>
      )}
    </section>
  );
}
