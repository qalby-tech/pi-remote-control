"use client";
import { memo, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Conv } from "@/lib/conv";
import type { Block, Item, Tool } from "@/lib/types";
import { short } from "@/lib/api";
import { Check, Chevron, Copy, Cross } from "./Icons";

type ModelOf = (agent: string) => { label: string; local: boolean } | null;

function Pre(props: any) {
  const ref = useRef<HTMLPreElement>(null);
  const [done, setDone] = useState(false);
  return (
    <div className="code">
      <pre ref={ref} {...props} />
      <button className="code-copy" aria-label="Copy code" onClick={() => { navigator.clipboard?.writeText(ref.current?.innerText || ""); setDone(true); setTimeout(() => setDone(false), 1200); }}>
        {done ? <Check size={14} /> : <Copy size={14} />}
      </button>
    </div>
  );
}
const mdComponents = { pre: Pre, a: (p: any) => <a {...p} target="_blank" rel="noopener noreferrer" /> };
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return <div className="md"><ReactMarkdown remarkPlugins={[remarkGfm]} components={mdComponents}>{text}</ReactMarkdown></div>;
});

const VERB: Record<string, string> = { bash: "Run", read: "Read", edit: "Edit", write: "Write", grep: "Search", find: "Find", ls: "List", transcribe: "Transcribe", watch_video: "Watch", web_search: "Search web", fetch: "Fetch", mcp_search: "Find MCP", mcp_request: "Ask to add", bg_status: "Job status", bg_logs: "Job output", preview: "Preview", screenshot: "Look at", show_files: "Show" };
function toolArg(args: any) {
  if (!args) return "";
  if (typeof args === "string") return short(args, 160);
  const v = args.command ?? args.path ?? args.file_path ?? args.pattern ?? args.url ?? args.query ?? args.task ?? args.id ?? args.taskId;
  return short(v ?? JSON.stringify(args), 160);
}
const secs = (a?: number, b?: number) => (a && b && b >= a ? ((b - a) / 1000).toFixed((b - a) < 10000 ? 1 : 0) + " s" : "");

function Status({ s }: { s: Tool["status"] }) {
  if (s === "run") return <span className="st st-run" aria-label="Running" />;
  if (s === "ok") return <span className="st st-ok" aria-label="Done"><Check size={13} /></span>;
  return <span className="st st-fail" aria-label="Failed"><Cross size={12} /></span>;
}

function isSubagent(t: Tool) { return /subagent|delegate|spawn_agent/i.test(t.name); }

function ToolRow({ t, modelOf }: { t: Tool; modelOf: ModelOf }) {
  const [open, setOpen] = useState(false);
  if (isSubagent(t)) {
    const tasks: any[] = Array.isArray(t.args?.tasks) ? t.args.tasks : [t.args || {}];
    return (
      <div className="sub">
        {tasks.map((task, i) => {
          const agent = task.agent || task.role || task.name || "subagent";
          const m = modelOf(agent);
          return (
            <div key={i} className="sub-head">
              <Status s={t.status} />
              <span className="sub-name">{agent}</span>
              {m && <span className={"chip " + (m.local ? "chip-local" : "chip-cloud")}><i />{m.label}</span>}
              {i === 0 && <span className="dur">{secs(t.started, t.ended)}</span>}
              {task.task && <p className="sub-task">{short(task.task, 220)}</p>}
            </div>
          );
        })}
        {t.status === "run" && <div className="bar"><div /></div>}
        {t.output && <button className="linkish" onClick={() => setOpen(!open)}>{open ? "Hide report" : "Report"}</button>}
        {open && <div className="sub-out"><Markdown text={t.output || ""} /></div>}
      </div>
    );
  }
  const verb = VERB[t.name] || t.name;
  return (
    <div className={"tool" + (open ? " open" : "")}>
      <button className="tool-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Status s={t.status} />
        <span className="tool-verb">{verb}</span>
        <code className="tool-arg">{toolArg(t.args)}</code>
        <span className="dur">{secs(t.started, t.ended)}</span>
      </button>
      {open && (
        <div className="tool-body">
          {t.args && typeof t.args === "object" && Object.keys(t.args).length > 0 && <pre>{JSON.stringify(t.args, null, 2)}</pre>}
          {t.output && <pre className="tool-out">{t.output.length > 30000 ? t.output.slice(0, 30000) + "\n…" : t.output}</pre>}
        </div>
      )}
    </div>
  );
}

// Files the agent put into the chat with show_files.
const KIND = (f: string) => /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(f) ? "img" : /\.(mp4|webm|mov|m4v)$/i.test(f) ? "video" : /\.(mp3|wav|m4a|ogg|opus|flac)$/i.test(f) ? "audio" : "file";
export const raw = (f: string, dl = false) => "/api/raw?path=" + encodeURIComponent(f) + (dl ? "&dl=1" : "");
const base = (f: string) => f.split(/[\\/]/).pop() || f;
/** Full-screen viewer for shared images: arrows or swipe to move, Esc to close. */
export function Lightbox({ files, start, onClose }: { files: string[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const n = files.length, f = files[i];
  const go = (d: number) => setI((x) => (x + d + n) % n);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); else if (e.key === "ArrowRight") go(1); else if (e.key === "ArrowLeft") go(-1); };
    addEventListener("keydown", k); return () => removeEventListener("keydown", k);
  }); // eslint-disable-line
  const x0 = useRef<number | null>(null);
  return (
    <div className="lb" role="dialog" aria-modal="true" aria-label={base(f)} onClick={(e) => e.target === e.currentTarget && onClose()}
      onTouchStart={(e) => { x0.current = e.touches[0].clientX; }}
      onTouchEnd={(e) => { if (x0.current == null || n < 2) return; const dx = e.changedTouches[0].clientX - x0.current; x0.current = null; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); }}>
      <div className="lb-bar">
        <span className="ell">{base(f)}{n > 1 ? `  ${i + 1} / ${n}` : ""}</span>
        <a className="lb-btn" href={raw(f, true)} download={base(f)}>Download</a>
        <a className="lb-btn" href={raw(f)} target="_blank" rel="noreferrer">Original</a>
        <button className="lb-btn" onClick={onClose} aria-label="Close"><Cross size={16} /></button>
      </div>
      <img className="lb-img" src={raw(f)} alt={base(f)} onClick={(e) => e.stopPropagation()} />
      {n > 1 && <>
        <button className="lb-nav lb-prev" aria-label="Previous" onClick={() => go(-1)}>‹</button>
        <button className="lb-nav lb-next" aria-label="Next" onClick={() => go(1)}>›</button>
      </>}
    </div>
  );
}

function Shared({ t }: { t: Tool }) {
  const [lb, setLb] = useState<number | null>(null);
  const files = (t.output || "").split("\n").map((l) => l.trim()).filter((l) => /^([A-Za-z]:[\\/]|\/)/.test(l));
  if (t.status === "run") return <div className="shared"><span className="muted small">Sharing files</span></div>;
  if (t.status === "fail" || !files.length) return null;
  const caption = typeof t.args?.caption === "string" ? t.args.caption : "";
  const media = files.filter((f) => KIND(f) !== "file"), other = files.filter((f) => KIND(f) === "file");
  const imgs = media.filter((f) => KIND(f) === "img");
  return (
    <div className="shared">
      {caption && <p className="shared-cap">{caption}</p>}
      {media.length > 0 && <div className={"shared-media" + (media.length === 1 ? " one" : "")}>
        {media.map((f) => KIND(f) === "img"
          ? <button key={f} className="shared-img" aria-label={"Open " + base(f)} onClick={() => setLb(imgs.indexOf(f))}><img src={raw(f)} alt={base(f)} loading="lazy" /></button>
          : KIND(f) === "video" ? <video key={f} src={raw(f)} controls playsInline preload="metadata" />
          : <div key={f} className="shared-audio"><div className="shared-audio-h"><span className="ell">{base(f)}</span><a className="muted small" href={raw(f, true)} download={base(f)}>Download</a></div><audio src={raw(f)} controls preload="metadata" /></div>)}
      </div>}
      {other.map((f) => /\.html?$/i.test(f) ? (
        <div key={f} className="shared-file">
          <span className="shared-ext">html</span>
          <span className="ell">{base(f)}</span>
          <button className="btn btn-sm" onClick={() => dispatchEvent(new CustomEvent("pi-preview", { detail: f }))}>Preview</button>
          <a className="muted small" href={raw(f, true)} download={base(f)}>Download</a>
        </div>
      ) : (
        <a key={f} className="shared-file" href={raw(f, true)} download={base(f)}>
          <span className="shared-ext">{(base(f).split(".").pop() || "file").slice(0, 4)}</span>
          <span className="ell">{base(f)}</span>
          <span className="muted small">Download</span>
        </a>
      ))}
      {lb != null && <Lightbox files={imgs} start={lb} onClose={() => setLb(null)} />}
    </div>
  );
}

function Thinking({ b, live }: { b: Extract<Block, { type: "thinking" }>; live: boolean }) {
  const [open, setOpen] = useState(false);
  const running = live && !b.ended;
  const label = running ? "Thinking" : b.started && b.ended ? `Thought ${Math.max(1, Math.round((b.ended - b.started) / 1000))} s` : "Thought";
  return (
    <div className="think">
      <button className={"think-head" + (running ? " pulse" : "")} onClick={() => setOpen(!open)} aria-expanded={open}>
        <Chevron size={12} open={open} />{label}
      </button>
      {open && <div className="think-body">{b.text}</div>}
    </div>
  );
}

function AssistantItem({ it, tools, modelOf }: { it: Extract<Item, { kind: "assistant" }>; tools: Map<string, Tool>; modelOf: ModelOf }) {
  const groups: (Block | Block[])[] = [];
  for (const b of it.blocks) {
    if (!b) continue;
    if (b.type === "tool" && tools.get(b.id)?.name === "show_files") groups.push(b);
    else if (b.type === "tool") { const last = groups[groups.length - 1]; if (Array.isArray(last)) last.push(b); else groups.push([b]); }
    else groups.push(b);
  }
  return (
    <div className="asst">
      {groups.map((g, i) => Array.isArray(g)
        ? <div key={i} className="trace">{g.map((b) => { const t = tools.get((b as any).id); return t ? <ToolRow key={t.id} t={t} modelOf={modelOf} /> : null; })}</div>
        : g.type === "thinking" ? <Thinking key={i} b={g} live={!!it.live} />
        : g.type === "text" ? <Markdown key={i} text={g.text} />
        : g.type === "tool" ? (tools.get(g.id) ? <Shared key={i} t={tools.get(g.id)!} /> : null) : null)}
      {it.live && !it.blocks.length && <div className="typing" aria-label="Working"><i /><i /><i /></div>}
      {it.error && <div className="err">{it.error}</div>}
      {it.aborted && <div className="note">Stopped</div>}
    </div>
  );
}

function splitAttached(text: string): [string, string[]] {
  const i = text.lastIndexOf("Attached files:\n");
  if (i < 0) return [text, []];
  return [text.slice(0, i).trim(), text.slice(i + 16).split("\n").map((l) => l.replace(/^-\s*/, "").trim()).filter(Boolean)];
}

export default function Conversation({ conv, modelOf, empty, queued = [], onSendNow, footer }: { conv: Conv; modelOf: ModelOf; empty: React.ReactNode; queued?: string[]; onSendNow?: () => void; footer?: React.ReactNode }) {
  useSyncExternalStore(conv.subscribe, conv.snapshot, conv.snapshot);
  const box = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = box.current!; const on = () => { pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120; };
    el.addEventListener("scroll", on, { passive: true }); return () => el.removeEventListener("scroll", on);
  }, []);
  useLayoutEffect(() => { const el = box.current; if (el && pinned.current) el.scrollTop = el.scrollHeight; });
  return (
    <section ref={box} className="scroll" aria-live="polite">
      <div className="thread">
        {conv.items.length === 0 && empty}
        {conv.items.map((it) =>
          it.kind === "user" ? (
            <div key={it.key} className={"user" + (it.pending ? " pending" : "")}>
              {it.skills && <div className="user-files">{it.skills.map((n) => <span key={n} className="file-chip skill-chip" title="Skill instructions were given to pi">/skill:{n}</span>)}</div>}
              {it.images.length > 0 && <div className="user-imgs">{it.images.map((im, i) => <img key={i} src={`data:${im.mime};base64,${im.data}`} alt="Attached" />)}</div>}
              {(() => { const [body, files] = splitAttached(it.text); return <>
                {body && <p><span className="mark">{body}</span></p>}
                {files.length > 0 && <div className="user-files">{files.map((f) => <span key={f} className="file-chip">{f.split("/").pop()}</span>)}</div>}
              </>; })()}
            </div>
          ) : it.kind === "note" ? <div key={it.key} className="note">{it.text}</div>
          : it.kind === "event" ? (
            <div key={it.key} className={"bg-event" + (it.ok ? " ok" : " bad")} role="status">
              <span className="dot" aria-hidden="true" />
              <span className="ell"><b>{it.name}</b> {it.status.toLowerCase()}{it.detail ? `, ${it.detail}` : ""}</span>
            </div>
          )
          : <AssistantItem key={it.key} it={it} tools={conv.tools} modelOf={modelOf} />
        )}
        {queued.map((q, i) => (
          <div key={"q" + i} className="user queued-msg">
            <p><span className="mark">{q}</span></p>
            <div className="q-row"><span>Waiting for the current step</span>{onSendNow && <button className="linkish" onClick={onSendNow}>Send now</button>}</div>
          </div>
        ))}
        {footer}
      </div>
    </section>
  );
}
