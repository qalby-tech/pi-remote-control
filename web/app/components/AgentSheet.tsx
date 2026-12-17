"use client";
import { useEffect, useRef, useState } from "react";
import { api, prettyModel } from "@/lib/api";
import type { Agents } from "@/lib/types";
import { Close } from "./Icons";

const SUBS: [string, string][] = [["worker", "edits files"], ["explorer", "reads the codebase"], ["reviewer", "checks changes"], ["researcher", "searches the web"]];
type Props = {
  agents: Agents; busy: boolean; onClose: () => void;
  onChanged: (a: Partial<Agents>) => void; onMain: (id: string) => void; toast: (m: string, k?: string) => void;
};

/** Every tap applies at once. The chips switch the model of this chat only (pi keeps it with the chat);
 *  "New chats" sets the default. Subagent changes are batched for a moment and pi restarts with the same chat
 *  (after the current reply if one is running). Models that don't answer right now (a local server that is off) are hidden. */
export default function AgentSheet({ agents, busy, onClose, onChanged, onMain, toast }: Props) {
  const names = new Map(agents.models.map((m) => [m.id, m.name]));
  const working = agents.models.filter((m) => m.up !== false);
  const local = working.filter((m) => m.local);
  const cloud = working.filter((m) => !m.local);
  const [main, setMain] = useState(agents.current || agents.main || "");
  const [def, setDef] = useState(agents.main || "");
  // This chat may sit on a model that has gone offline: it stays visible (marked) so the switch away is clear.
  const stale = main && !working.some((m) => m.id === main) ? agents.models.find((m) => m.id === main) || { id: main, name: main, local: false } : null;
  const [subs, setSubs] = useState<Record<string, string | null>>({ ...agents.subagents });
  const [note, setNote] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const firstLocal = local[0]?.id;
  const defaultCloud = cloud.find((m) => m.id === (agents.main || ""))?.id || cloud[0]?.id;

  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function pickChat(id: string) {
    if (id === main) return;
    const prev = main; setMain(id); onMain(id); setNote("Saving");
    try { await api("/api/agents", { chat: id }); setNote("This chat"); }
    catch (e: any) { setMain(prev); onMain(prev); setNote(""); toast(e.message, "error"); }
  }
  async function pickDefault(id: string) {
    if (!id || id === def) return;
    const prev = def; setDef(id); setNote("Saving");
    try { await api("/api/agents", { main: id }); onChanged({ main: id }); setNote("Saved"); }
    catch (e: any) { setDef(prev); setNote(""); toast(e.message, "error"); }
  }
  function pickSub(agent: string, value: string | null) {
    const next = { ...subs, [agent]: value };
    setSubs(next); setNote("Saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      try {
        const r = await api<{ restart: string; subagents: Record<string, string | null> }>("/api/agents", { subagents: next });
        onChanged({ subagents: r.subagents });
        setNote(r.restart === "after-reply" ? "Applies after this reply" : "Saved");
      } catch (e: any) { setNote(""); toast(e.message, "error"); }
    }, 600);
  }

  const localCount = SUBS.filter(([a]) => { const v = subs[a] ?? main; return local.some((m) => m.id === v); }).length + (local.some((m) => m.id === main) ? 1 : 0);

  return (
    <div className="modal sheet-modal" role="dialog" aria-modal="true" aria-labelledby="ag-h" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card sheet">
        <div className="grip" aria-hidden="true" />
        <div className="card-h">
          <h3 id="ag-h">Agent models</h3>
          <span className="save-note" aria-live="polite">{note}</span>
          <button className="ibtn" aria-label="Close" onClick={onClose}><Close /></button>
        </div>

        <section className="ag-sec">
          <h4>This chat</h4>
          <div className="chips" role="radiogroup" aria-label="Model for this chat">
            {stale && (
              <button role="radio" aria-checked className={"mchip on off" + (stale.local ? " local" : " cloud")} disabled>
                <i />{prettyModel(stale.id, names)}<small>offline</small>
              </button>
            )}
            {[...local, ...cloud].map((m) => (
              <button key={m.id} role="radio" aria-checked={main === m.id} className={"mchip" + (main === m.id ? " on" : "") + (m.local ? " local" : " cloud")} onClick={() => pickChat(m.id)}>
                <i />{prettyModel(m.id, names)}{m.local && <small>local</small>}
              </button>
            ))}
          </div>
          <div className="sub-row">
            <div className="sub-label"><b>New chats</b><span>start with</span></div>
            <label className="seg-select def-select">
              <span className="sr">Model for new chats</span>
              <select value={working.some((m) => m.id === def) ? def : ""} onChange={(e) => pickDefault(e.target.value)}>
                {!working.some((m) => m.id === def) && <option value="">{def ? prettyModel(def, names) + " (offline)" : "Choose"}</option>}
                {[...local, ...cloud].map((m) => <option key={m.id} value={m.id}>{prettyModel(m.id, names)}{m.local ? " · local" : ""}</option>)}
              </select>
            </label>
          </div>
        </section>

        <section className="ag-sec">
          <h4>Subagents</h4>
          {SUBS.map(([a, hint]) => {
            const v = subs[a] ?? null;
            const isLocal = !!v && !!agents.models.find((m) => m.id === v)?.local;
            const isCloud = !!v && !isLocal;
            return (
              <div key={a} className="sub-row">
                <div className="sub-label"><b>{a}</b><span>{hint}</span></div>
                <div className="seg" role="radiogroup" aria-label={a}>
                  {firstLocal && <button role="radio" aria-checked={isLocal} className={isLocal ? "on local" : ""} onClick={() => pickSub(a, firstLocal)}>{prettyModel(firstLocal, names)}</button>}
                  <label className={"seg-select" + (isCloud ? " on" : "")}>
                    <span className="sr">{a} cloud model</span>
                    <select value={isCloud ? v! : ""} onChange={(e) => pickSub(a, e.target.value || null)} onClick={() => { if (!isCloud && defaultCloud) pickSub(a, defaultCloud); }}>
                      {!isCloud && <option value="">Cloud</option>}
                      {cloud.map((m) => <option key={m.id} value={m.id}>{prettyModel(m.id, names)}</option>)}
                    </select>
                  </label>
                  <button role="radio" aria-checked={!v} className={!v ? "on" : ""} onClick={() => pickSub(a, null)}>= Main</button>
                </div>
              </div>
            );
          })}
        </section>

        <p className="ag-foot muted">{localCount} of 5 on local GPU{busy ? " · subagent changes apply after this reply" : ""}</p>
      </div>
    </div>
  );
}
