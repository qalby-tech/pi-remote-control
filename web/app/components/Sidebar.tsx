"use client";
import { useEffect, useRef, useState } from "react";
import { api, ago } from "@/lib/api";
import type { McpView, Sidebar as SB, Session, TerminalChat } from "@/lib/types";
import { stateKind, stateText } from "./McpSheet";
import { Chevron, Close, Folder, Gear, Pencil, Plus, TerminalIcon, Trash } from "./Icons";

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
  // A pi started in a terminal: its chat sits in its project (or in Chats). Before its first message it has no
  // session file yet, so it is listed from the live list until the file appears.
  const known = new Set([...(data?.sessions || []), ...(data?.chats || [])].map((s) => s.file.toLowerCase()));
  const liveIn = (pred: (t: TerminalChat) => boolean) => (data?.terminal || []).filter((t) => pred(t) && !(t.file && known.has(t.file.toLowerCase())));
  const termRow = (t: TerminalChat) => (
    <li key={t.id} className="row">
      <button className={"item" + (same(t.file || "", currentFile) ? " active" : "")} title={t.cwd}
        onClick={() => onOpen({ file: t.file || "", cwd: t.cwd, kind: t.kind, title: t.name, mtime: Date.now() })}>
        <span className="term-dot" title="Open in a terminal"><TerminalIcon size={12} /></span><span className="ell">{t.name}</span>
        {t.running ? <span className="when running"><span className="spin" />Working</span> : <span className="when">now</span>}
      </button>
    </li>
  );
  // A terminal chat that just connected opens its project in the list.
  const seenTerm = useRef(new Set<string>());
  useEffect(() => {
    for (const t of data?.terminal || []) {
      if (seenTerm.current.has(t.id)) continue; seenTerm.current.add(t.id);
      if (t.kind === "project") setOpenProj(t.cwd.toLowerCase());
    }
  }, [data?.terminal]);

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
                  {(data.terminal || []).some((t) => same(t.cwd, p.path)) && <span className="term-dot" title="pi is running here in a terminal"><TerminalIcon size={12} /></span>}
                  <span className="count">{p.chats || ""}</span><Chevron size={12} open={open} />
                </button>
                {open && (
                  <ul className="list nested">
                    <li><button className="item item-new" onClick={() => onNewInProject(p.path)}><Plus size={12} />New chat in {p.name}</button></li>
                    {liveIn((t) => t.kind === "project" && same(t.cwd, p.path)).map(termRow)}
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
          {liveIn((t) => t.kind === "chat").map(termRow)}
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
        {s.terminal && <span className="term-dot" title="Open in a terminal"><TerminalIcon size={12} /></span>}<span className="ell">{s.title}</span>
        {s.running ? <span className="when running" title="Working"><span className="spin" />Working</span> : <span className="when">{ago(s.mtime)}</span>}
      </button>
      <button className="row-ren" aria-label={"Rename " + s.title} onClick={() => setEdit(s.title)}><Pencil size={14} /></button>
      <button className="row-del" aria-label={"Delete " + s.title} onClick={() => onDelete(s)}><Trash size={14} /></button>
    </li>
  );
}

type Dir = { name: string; path: string; at?: number };
const SEP = /[\\/]/;
const looksLikePath = (v: string) => /^(~|\/|\\|[a-zA-Z]:)/.test(v);
// "C:\Users\kamil\Desktop" -> C:\ · Users · kamil · Desktop, each with the path up to it.
function crumbs(p: string) {
  const win = /^[a-zA-Z]:/.test(p), sep = win ? "\\" : "/";
  const parts = p.split(SEP).filter(Boolean);
  const out: { name: string; path: string }[] = [];
  let acc = win ? "" : "/";
  parts.forEach((part, i) => {
    acc = win ? (i === 0 ? part + sep : acc + (acc.endsWith(sep) ? "" : sep) + part) : acc + (acc.endsWith("/") ? "" : "/") + part;
    out.push({ name: i === 0 && win ? part + sep : part, path: acc });
  });
  return out;
}

// Pick a folder: browse from home or a drive, type a path (with completion), find one by name, or reopen a recent one.
function AddProject({ onClose, onDone, toast, projects }: { onClose: () => void; onDone: (p: string) => void; toast: (m: string, k?: string) => void; projects: string[] }) {
  const [here, setHere] = useState<{ path: string; parent: string | null; dirs: Dir[] }>({ path: "", parent: null, dirs: [] });
  const [recent, setRecent] = useState<Dir[]>([]);
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Dir[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState<string | null>(null);
  const [moves, setMoves] = useState(0); // Recent shows until the user starts browsing
  const taken = new Set(projects.map((p) => p.toLowerCase()));

  const go = async (p: string) => {
    try { setHere(await api(`/api/fs?path=${encodeURIComponent(p)}`)); setQ(""); setFound(null); setMoves((n) => n + 1); }
    catch (e: any) { toast(e.message, "error"); }
  };
  useEffect(() => {
    api<{ folders: Dir[] }>("/api/fs/recent").then((r) => setRecent(r.folders)).catch(() => {});
    api<{ folders: Dir[] }>("/api/folders").then((r) => go(r.folders[0]?.path.replace(/[\\/][^\\/]+$/, "") || "")).catch(() => go(""));
  }, []); // eslint-disable-line

  // Typing: a path completes from its parent folder; anything else searches by name.
  useEffect(() => {
    const v = q.trim();
    if (!v) { setFound(null); return; }
    let dead = false;
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        if (looksLikePath(v)) {
          const cut = Math.max(v.lastIndexOf("\\"), v.lastIndexOf("/"));
          const parent = cut >= 0 ? v.slice(0, cut + 1) : v, rest = cut >= 0 ? v.slice(cut + 1).toLowerCase() : "";
          const r = await api<{ dirs: Dir[] }>(`/api/fs?path=${encodeURIComponent(parent)}`).catch(() => ({ dirs: [] as Dir[] }));
          if (!dead) setFound(r.dirs.filter((d) => d.name.toLowerCase().startsWith(rest)).slice(0, 40));
        } else if (v.length >= 2) {
          const r = await api<{ folders: Dir[] }>(`/api/fs/search?q=${encodeURIComponent(v)}`);
          if (!dead) setFound(r.folders);
        } else setFound([]);
      } catch { if (!dead) setFound([]); }
      finally { if (!dead) setBusy(false); }
    }, looksLikePath(v) ? 120 : 280);
    return () => { dead = true; clearTimeout(t); };
  }, [q]);

  const add = async (p: string) => { try { await api("/api/projects", { path: p }); onDone(p); } catch (e: any) { toast(e.message, "error"); } };
  const create = async () => {
    const n = (newName || "").trim(); if (!n) return;
    try { const r = await api<{ path: string }>("/api/projects", { create: n, in: here.path || undefined }); onDone(r.path); } catch (e: any) { toast(e.message, "error"); }
  };

  const row = (d: Dir, showPath: boolean) => (
    <li key={d.path} className="fp-row">
      <button className="item" onClick={() => go(d.path)} title={d.path}>
        <Folder size={15} />
        <span className="fp-name"><span className="ell">{d.name}</span>{showPath && <span className="fp-path ell">{d.path}</span>}</span>
        <Chevron size={12} />
      </button>
      {taken.has(d.path.toLowerCase()) ? <span className="fp-added">Added</span>
        : <button className="btn-ghost fp-add" onClick={() => add(d.path)} aria-label={"Add " + d.name}>Add</button>}
    </li>
  );

  const showing = found !== null;
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby="ap-h" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card fp">
        <div className="card-h"><h3 id="ap-h">Add project</h3><button className="ibtn" aria-label="Close" onClick={onClose}><Close /></button></div>

        <form className="path-form" onSubmit={(e) => { e.preventDefault(); const v = q.trim(); if (looksLikePath(v)) go(v); else if (found?.[0]) go(found[0].path); }}>
          <label htmlFor="ap-q" className="sr">Search folders or type a path</label>
          <input id="ap-q" placeholder="Search by name, or type a path" value={q} onChange={(e) => setQ(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
        </form>

        {showing ? (
          <ul className="list folder-list" aria-live="polite">
            {busy && !found?.length ? <li className="hint"><span className="spin" /> Looking…</li>
              : found!.length ? found!.map((d) => row(d, !looksLikePath(q.trim())))
              : <li className="hint">{looksLikePath(q.trim()) ? "No folder there." : q.trim().length < 2 ? "Type at least 2 letters." : "Nothing found in your home folder."}</li>}
          </ul>
        ) : <>
          {recent.length > 0 && moves <= 1 && <>
            <p className="ap-sub">Recent</p>
            <ul className="list">{recent.slice(0, 6).map((d) => row(d, true))}</ul>
          </>}
          <nav className="fp-crumbs" aria-label="Folder path">
            <button className="fp-crumb" onClick={() => go("")}>Places</button>
            {crumbs(here.path).map((c) => <span key={c.path} className="fp-crumb-w"><span aria-hidden="true">›</span><button className="fp-crumb" onClick={() => go(c.path)}>{c.name}</button></span>)}
          </nav>
          <ul className="list folder-list">
            {here.dirs.map((d) => row(d, false))}
            {here.path && here.dirs.length === 0 && <li className="hint">No folders inside.</li>}
          </ul>
          {here.path && (
            <div className="fp-foot">
              {newName === null ? <>
                <button className="btn-ghost" onClick={() => setNewName("")}><Plus size={13} />New folder here</button>
                {taken.has(here.path.toLowerCase()) ? <span className="fp-added">Already a project</span>
                  : <button className="btn-primary" onClick={() => add(here.path)}>Add {crumbs(here.path).pop()?.name || "this folder"}</button>}
              </> : (
                <form className="path-form fp-new" onSubmit={(e) => { e.preventDefault(); create(); }}>
                  <label htmlFor="ap-new" className="sr">New folder name</label>
                  <input id="ap-new" placeholder="New folder name" value={newName} onChange={(e) => setNewName(e.target.value)} autoFocus />
                  <button className="btn-primary" disabled={!newName.trim()}>Create</button>
                  <button type="button" className="btn-ghost" onClick={() => setNewName(null)}>Cancel</button>
                </form>
              )}
            </div>
          )}
        </>}
      </div>
    </div>
  );
}
