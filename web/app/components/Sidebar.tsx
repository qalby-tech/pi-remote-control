"use client";
import { useEffect, useState } from "react";
import { api, ago } from "@/lib/api";
import type { McpView, Sidebar as SB, Session } from "@/lib/types";
import { stateKind, stateText } from "./McpSheet";
import { Chevron, Close, Folder, Gear, Pencil, Plus, Trash } from "./Icons";

type Props = {
  data: SB | null; mcp: McpView | null; onMcp: (tab: "servers" | "add") => void; currentFile?: string; currentCwd?: string;
  online: boolean; model: string; modelLocal: boolean; statuses: Record<string, string>; onModel: () => void; onSettings: () => void;
  onNewChat: () => void; onNewInProject: (path: string) => void; onOpen: (s: Session) => void; onDelete: (s: Session) => void; onRename: (s: Session, name: string) => Promise<void>; onChanged: () => void; onClose: () => void;
  toast: (m: string, k?: string) => void;
};
// Extension statuses are made for a terminal: drop colour codes.
const clean = (t: string) => t.replace(/\x1b\[[0-9;]*m/g, "").trim();
const same = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export default function Sidebar({ data, mcp, onMcp, currentFile, currentCwd, online, model, modelLocal, statuses, onModel, onSettings, onNewChat, onNewInProject, onOpen, onDelete, onRename, onChanged, onClose, toast }: Props) {
  const [openProj, setOpenProj] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  useEffect(() => { if (currentCwd && data?.projects.some((p) => same(p.path, currentCwd))) setOpenProj(currentCwd.toLowerCase()); }, [currentCwd, data]);

  return (
    <aside className="side" aria-label="Projects and chats">
      <div className="brand">
        <span className="logo" aria-hidden="true">π</span>
        <span className="brand-name">pi remote</span>
        <button className="ibtn side-close" aria-label="Close menu" onClick={onClose}><Close /></button>
      </div>
      <button className="btn-primary" onClick={onNewChat}><Plus size={15} />New chat</button>

      <nav className="side-scroll">
        <div className="side-h">
          <h2>Projects</h2>
          <button className="ibtn ibtn-sm" aria-label="Add project" onClick={() => setAdding(true)}><Plus size={13} /></button>
        </div>
        <ul className="list">
          {data?.projects.map((p) => {
            const open = openProj === p.path.toLowerCase();
            const sessions = data.sessions.filter((s) => same(s.cwd, p.path));
            const active = same(currentCwd, p.path);
            return (
              <li key={p.path}>
                <button className={"proj" + (active ? " active" : "")} aria-expanded={open} onClick={() => setOpenProj(open ? null : p.path.toLowerCase())} title={p.path}>
                  <Folder size={15} /><span className="ell">{p.name}</span>
                  <span className="count">{p.chats || ""}</span><Chevron size={12} open={open} />
                </button>
                {open && (
                  <ul className="list nested">
                    <li><button className="item item-new" onClick={() => onNewInProject(p.path)}><Plus size={12} />New chat in {p.name}</button></li>
                    {sessions.slice(0, 30).map((s) => <SessionRow key={s.file} s={s} active={same(s.file, currentFile)} onOpen={onOpen} onDelete={onDelete} onRename={onRename} />)}
                  </ul>
                )}
              </li>
            );
          })}
          {data && data.projects.length === 0 && <li className="hint">Add a folder to work in it.</li>}
        </ul>

        <div className="side-h">
          <h2>MCP</h2>
          <button className="ibtn ibtn-sm" aria-label="Add MCP server" onClick={() => onMcp("add")}><Plus size={13} /></button>
        </div>
        <ul className="list">
          {mcp?.servers.map((s) => (
            <li key={s.name}>
              <button className={"item mcp-item" + (s.enabled ? "" : " off")} onClick={() => onMcp("servers")}>
                <i className={"sdot " + stateKind(s)} aria-hidden="true" /><span className="ell">{s.title}</span><span className="when">{stateText(s)}</span>
              </button>
            </li>
          ))}
          {mcp && mcp.servers.length === 0 && <li><button className="item item-new" onClick={() => onMcp("add")}><Plus size={12} />Connect a server</button></li>}
        </ul>

        <div className="side-h"><h2>Chats</h2></div>
        <ul className="list">
          {data?.chats.slice(0, 80).map((s) => <SessionRow key={s.file} s={s} active={same(s.file, currentFile)} onOpen={onOpen} onDelete={onDelete} onRename={onRename} />)}
          {data && data.chats.length === 0 && <li className="hint">No chats yet.</li>}
        </ul>

      </nav>

      {/* Nothing here is fixed: the model is whatever pi runs, the rest is what pi's extensions report (ctx.ui.setStatus). */}
      <div className="side-foot">
        <div className="foot-row">
          <button className={"foot-model " + (modelLocal ? "local" : "cloud")} onClick={onModel} title="Change model"><i className={online ? "" : "off"} /><span className="ell">{model || "No model"}</span></button>
          <button className="ibtn ibtn-sm" aria-label="Settings" title="Settings" onClick={onSettings}><Gear size={15} /></button>
        </div>
        {Object.entries(statuses).length > 0 && <div className="foot-stat">{Object.entries(statuses).map(([k, v]) => <span key={k} className="ell" title={k}>{clean(v)}</span>)}</div>}
      </div>
      {adding && <AddProject onClose={() => setAdding(false)} onDone={(path) => { setAdding(false); onChanged(); onNewInProject(path); }} toast={toast} projects={data?.projects.map((p) => p.path) || []} />}
    </aside>
  );
}

function SessionRow({ s, active, onOpen, onDelete, onRename }: { s: Session; active: boolean; onOpen: (s: Session) => void; onDelete: (s: Session) => void; onRename: (s: Session, name: string) => Promise<void> }) {
  const [edit, setEdit] = useState<string | null>(null);
  const save = async () => {
    const v = (edit || "").replace(/\s+/g, " ").trim(); setEdit(null);
    if (v && v !== s.title) await onRename(s, v);
  };
  if (edit !== null) return (
    <li className="row">
      <input className="row-edit" aria-label="Chat name" value={edit} maxLength={80} autoFocus onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setEdit(e.target.value)} onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } else if (e.key === "Escape") { e.preventDefault(); setEdit(null); } }} />
    </li>
  );
  return (
    <li className="row">
      <button className={"item" + (active ? " active" : "")} onClick={() => onOpen(s)} onDoubleClick={() => setEdit(s.title)} aria-current={active ? "page" : undefined}>
        <span className="ell">{s.title}</span>
        {s.running ? <span className="when running" title="Working"><span className="spin" />Working</span> : <span className="when">{ago(s.mtime)}</span>}
      </button>
      <button className="row-ren" aria-label={"Rename " + s.title} onClick={() => setEdit(s.title)}><Pencil size={14} /></button>
      <button className="row-del" aria-label={"Delete " + s.title} onClick={() => onDelete(s)}><Trash size={14} /></button>
    </li>
  );
}

function AddProject({ onClose, onDone, toast, projects }: { onClose: () => void; onDone: (p: string) => void; toast: (m: string, k?: string) => void; projects: string[] }) {
  const [folders, setFolders] = useState<{ name: string; path: string }[]>([]);
  const [path, setPath] = useState("");
  useEffect(() => { api<{ folders: any[] }>("/api/folders").then((r) => setFolders(r.folders)).catch(() => {}); }, []);
  const [name, setName] = useState("");
  const add = async (p: string) => { try { await api("/api/projects", { path: p }); onDone(p); } catch (e: any) { toast(e.message, "error"); } };
  const create = async (n: string) => { try { const r = await api<{ path: string }>("/api/projects", { create: n }); onDone(r.path); } catch (e: any) { toast(e.message, "error"); } };
  const root = folders[0]?.path.replace(/[\\/][^\\/]+$/, "") || "Desktop";
  const taken = new Set(projects.map((p) => p.toLowerCase()));
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ap-h" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card">
        <div className="card-h"><h3 id="ap-h">Add project</h3><button className="ibtn" aria-label="Close" onClick={onClose}><Close /></button></div>
        <form className="path-form" onSubmit={(e) => { e.preventDefault(); if (name.trim()) create(name.trim()); }}>
          <label htmlFor="ap-new" className="sr">New folder name</label>
          <input id="ap-new" placeholder="New folder name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          <button className="btn-primary" disabled={!name.trim()}>Create</button>
        </form>
        <p className="ap-hint ell">Created in {root}</p>
        <p className="ap-sub">Or add an existing folder</p>
        <form className="path-form" onSubmit={(e) => { e.preventDefault(); if (path.trim()) add(path.trim()); }}>
          <label htmlFor="ap-path" className="sr">Folder path</label>
          <input id="ap-path" placeholder={typeof navigator !== "undefined" && /Win/.test(navigator.platform) ? "C:\\Users\\you\\Projects\\…" : "~/projects/…"} value={path} onChange={(e) => setPath(e.target.value)} />
          <button className="btn-ghost" disabled={!path.trim()}>Add</button>
        </form>
        <ul className="list folder-list">
          {folders.filter((f) => !taken.has(f.path.toLowerCase())).map((f) => (
            <li key={f.path}><button className="item" onClick={() => add(f.path)}><Folder size={15} /><span className="ell">{f.name}</span></button></li>
          ))}
        </ul>
      </div>
    </div>
  );
}
