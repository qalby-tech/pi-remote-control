"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import type { Conv } from "@/lib/conv";
import { Check, Close, Cross, File as FileIcon, Stop } from "./Icons";
import { Lightbox, raw } from "./Conversation";

export type Job = {
  kind: "task" | "subagent"; id: string; name: string; command?: string; task?: string; summary?: string;
  status: "running" | "completed" | "failed" | "killed" | "lost" | string; started: number; ended: number | null; exitCode?: number | null; model?: string | null;
};
type FileRow = { path: string; action: "Created" | "Edited" | "Shared"; at: number };

const WRITE = /^(write|create_file|write_file)$/i, EDIT = /^(edit|multi_?edit|apply_?patch|str_replace|edit_file)$/i;
const dur = (ms: number) => ms < 60e3 ? `${Math.max(0, Math.round(ms / 1000))} s` : ms < 3600e3 ? `${Math.floor(ms / 60e3)} min ${Math.round((ms % 60e3) / 1000)} s` : `${Math.floor(ms / 3600e3)} h ${Math.round((ms % 3600e3) / 60e3)} min`;
const base = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() || p;
const dir = (p: string) => p.slice(0, Math.max(0, p.length - base(p).length)).replace(/[\\/]$/, "");

/** Files the agent created or changed in this chat, newest first. */
export function useFiles(conv: Conv) {
  const v = useSyncExternalStore(conv.subscribe, conv.snapshot, conv.snapshot);
  return useMemo(() => {
    const m = new Map<string, FileRow>(); let i = 0;
    for (const t of conv.tools.values()) {
      i++;
      if (t.name === "show_files" && t.status === "ok") {
        for (const f of (t.output || "").split("\n").map((l) => l.trim()).filter((l) => /^([A-Za-z]:[\\/]|\/)/.test(l))) {
          const prev = m.get(f); m.delete(f); m.set(f, { path: f, action: prev?.action || "Shared", at: i });
        }
        continue;
      }
      const p = t.args?.path || t.args?.file_path || t.args?.filePath;
      if (!p || t.status === "fail") continue;
      const act = WRITE.test(t.name) ? "Created" : EDIT.test(t.name) ? "Edited" : null;
      if (!act) continue;
      const prev = m.get(p); m.delete(p);
      m.set(p, { path: p, action: prev?.action === "Created" ? "Created" : act, at: i });
    }
    return [...m.values()].reverse();
  }, [v]); // eslint-disable-line
}

type Props = { conv: Conv; jobs: Job[]; open: boolean; onClose: () => void; onChanged: () => void; toast: (m: string, k?: string) => void };

export default function Activity({ conv, jobs, open, onClose, onChanged, toast }: Props) {
  const files = useFiles(conv);
  const [openJob, setOpenJob] = useState<string | null>(null);
  const [view, setView] = useState<string | null>(null);
  const running = jobs.filter((j) => j.status === "running").length;
  const [, tick] = useState(0);
  useEffect(() => { if (!running) return; const t = setInterval(() => tick((x) => x + 1), 1000); return () => clearInterval(t); }, [running]);

  return (
    <aside className={"act" + (open ? " open" : "")} aria-label="Activity">
      <div className="act-h">
        <h2>Activity</h2>
        <button className="ibtn act-x" aria-label="Close activity" onClick={onClose}><Close size={15} /></button>
      </div>
      <div className="act-body">
        <section>
          <h3>Jobs{running > 0 && <span className="act-n run">{running} running</span>}</h3>
          {jobs.length === 0 && <p className="muted act-empty">Background commands and subagents of this chat appear here.</p>}
          <ul className="act-list">
            {jobs.map((j) => {
              const k = j.kind + j.id, isOpen = openJob === k;
              const ms = (j.ended || Date.now()) - j.started;
              return (
                <li key={k} className={"job " + j.status + (isOpen ? " open" : "")}>
                  <button className="job-main" aria-expanded={isOpen} onClick={() => setOpenJob(isOpen ? null : k)}>
                    <span className="job-ic" aria-hidden="true">{j.status === "running" ? <span className="spin" /> : j.status === "completed" ? <Check size={13} /> : <Cross size={13} />}</span>
                    <span className="job-t">
                      <b className="ell">{j.kind === "subagent" ? `${j.name} ${j.id}` : j.name}</b>
                      <small className="ell">{j.kind === "subagent" ? (j.task || "Subagent") : j.command}</small>
                    </span>
                    <span className="job-m">{j.status === "running" ? dur(ms) : j.status === "lost" ? "Lost" : j.status === "killed" ? "Stopped" : dur(ms)}</span>
                  </button>
                  {isOpen && <JobOutput job={j} onStopped={onChanged} toast={toast} />}
                </li>
              );
            })}
          </ul>
        </section>
        <section>
          <h3>Files{files.length > 0 && <span className="act-n">{files.length}</span>}</h3>
          {files.length === 0 && <p className="muted act-empty">Files the agent creates, edits or shows you appear here.</p>}
          <ul className="act-list">
            {files.map((f) => (
              <li key={f.path}>
                <button className="file-row" onClick={() => setView(f.path)} title={f.path}>
                  <FileIcon size={15} />
                  <span className="job-t"><b className="ell">{base(f.path)}</b><small className="ell">{dir(f.path)}</small></span>
                  <span className={"file-act " + f.action.toLowerCase()}>{f.action}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {view && <FileView path={view} onClose={() => setView(null)} />}
    </aside>
  );
}

function JobOutput({ job, onStopped, toast }: { job: Job; onStopped: () => void; toast: (m: string, k?: string) => void }) {
  const [out, setOut] = useState<{ text: string; cut?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let dead = false;
    const load = () => api<{ text: string; cut?: boolean }>(`/api/activity/output?kind=${job.kind}&id=${encodeURIComponent(job.id)}`).then((r) => !dead && setOut(r)).catch(() => {});
    load();
    if (job.status !== "running" || job.kind !== "task") return () => { dead = true; };
    const t = setInterval(load, 2000);
    return () => { dead = true; clearInterval(t); };
  }, [job.kind, job.id, job.status]);
  async function stop() {
    setBusy(true);
    try { await api("/api/activity/kill", { id: job.id }); toast("Stopped " + job.name); onStopped(); }
    catch (e: any) { toast(e.message, "error"); } finally { setBusy(false); }
  }
  return (
    <div className="job-more">
      {job.kind === "subagent" && job.task && <p className="job-task">{job.task}</p>}
      {out === null ? <p className="muted small">Loading</p>
        : out.text ? <pre className="job-out">{out.cut ? "…\n" : ""}{out.text}</pre>
        : <p className="muted small">{job.status === "running" ? (job.kind === "subagent" ? "Output arrives when the run ends." : "No output yet.") : "No output."}</p>}
      {job.kind === "task" && job.status === "running" && (
        <div className="mcp-acts"><span className="grow" /><button className="btn btn-sm btn-del" disabled={busy} onClick={stop}><Stop size={11} />Stop</button></div>
      )}
    </div>
  );
}

const IMG = /\.(png|jpe?g|gif|webp|svg)$/i;
const MEDIA = /\.(mp4|webm|mov|m4v)$/i, AUDIO = /\.(mp3|wav|m4a|ogg|opus|flac)$/i;
function FileView({ path, onClose }: { path: string; onClose: () => void }) {
  const [r, setR] = useState<{ text?: string; binary?: boolean; cut?: boolean; size?: number; error?: string } | null>(null);
  const img = IMG.test(path), vid = MEDIA.test(path), aud = AUDIO.test(path);
  useEffect(() => { if (img || vid || aud) return; api<any>("/api/file?path=" + encodeURIComponent(path)).then(setR).catch((e) => setR({ error: e.message })); }, [path, img, vid, aud]);
  useEffect(() => { if (img) return; const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose, img]);
  if (img) return <Lightbox files={[path]} start={0} onClose={onClose} />;
  return (
    <div className="modal sheet-modal" role="dialog" aria-modal="true" aria-label={base(path)} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="card sheet file-card">
        <div className="card-h">
          <div className="file-h"><h3 className="ell">{base(path)}</h3><code className="ell">{path}</code></div>
          <a className="btn btn-sm" href={raw(path, true)} download={base(path)}>Download</a>
          <button className="ibtn" aria-label="Close" onClick={onClose}><Close /></button>
        </div>
        {vid ? <video className="file-img" src={raw(path)} controls playsInline autoPlay />
          : aud ? <audio src={raw(path)} controls autoPlay style={{ width: "100%" }} />
          : !r ? <p className="muted">Loading</p>
          : r.error ? <p className="err-text">{r.error}</p>
          : r.binary ? <p className="muted">Binary file, {Math.round((r.size || 0) / 1024)} KB. Use Download to open it.</p>
          : <pre className="file-pre">{r.text}{r.cut ? "\n…" : ""}</pre>}
      </div>
    </div>
  );
}
