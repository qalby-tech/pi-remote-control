"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Clip, Close, File as FileIcon, Mic, Stop, Up } from "./Icons";

export type Attachment = { id: string; file: File; url?: string };
export type Command = { name: string; description?: string; source: string; args?: string };
/** Handled here, not by pi's prompt: pi's terminal commands are separate RPC calls. */
export const BUILTINS: Command[] = [
  { name: "new", description: "Start a new chat", source: "app" },
  { name: "compact", description: "Summarize the conversation to free context", source: "app", args: "[focus]" },
  { name: "name", description: "Rename this chat", source: "app", args: "<title>" },
];
type Props = {
  streaming: boolean; onSend: (text: string, files: Attachment[]) => Promise<boolean>; onStop: () => void;
  levels: string[]; level: string; onLevel: (l: string) => void; toast: (m: string, k?: string) => void;
  mode: "auto" | "ask" | "plan"; onMode: (m: "auto" | "ask" | "plan") => void;
  commands: Command[]; onBuiltin: (name: string, args: string) => void;
  dictation: boolean; onSetupDictation: () => void;
  /** This chat's model; the list holds only models that work right now. */
  model: string; models: { id: string; label: string; local: boolean }[]; onModel: (id: string) => void;
};

/** The badge stays small: "Qwen4 35B-A3B (local Basalt)" becomes "Qwen4 35B-A3B", or "Qwen4" on a phone. */
const shortModel = (label: string, narrow: boolean) => {
  const t = label.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  return narrow ? t.split(" ")[0] : t;
};
const NARROW_LEVEL: Record<string, string> = { minimal: "Min", medium: "Med", xhigh: "XHigh" };
const MOBILE = () => typeof window !== "undefined" && matchMedia("(pointer: coarse)").matches;
let aid = 0;

export default function Composer({ streaming, onSend, onStop, levels, level, onLevel, toast, mode, onMode, commands, onBuiltin, dictation, onSetupDictation, model, models, onModel }: Props) {
  const [text, setText] = useState("");
  const [files, setFiles] = useState<Attachment[]>([]);
  const [rec, setRec] = useState<"idle" | "rec" | "busy">("idle");
  const [secs, setSecs] = useState(0);
  const ta = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const sttAbort = useRef<AbortController | null>(null);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => { const q = matchMedia("(max-width: 480px)"); const f = () => setNarrow(q.matches); f(); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, []);

  useEffect(() => { const t = ta.current; if (!t) return; t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, window.innerHeight * 0.4) + "px"; }, [text]);
  useEffect(() => () => files.forEach((f) => f.url && URL.revokeObjectURL(f.url)), []); // eslint-disable-line

  const cur = models.find((m) => m.id === model);
  const add = (list: FileList | File[]) => setFiles((cur) => [...cur, ...[...list].map((file) => ({ id: "a" + ++aid, file, url: file.type.startsWith("image/") ? URL.createObjectURL(file) : undefined }))]);
  const remove = (id: string) => setFiles((cur) => cur.filter((f) => { if (f.id === id && f.url) URL.revokeObjectURL(f.url); return f.id !== id; }));

  async function submit() {
    const t = text.trim();
    if (!t && !files.length) return;
    const b = /^\/(\S+)\s*([\s\S]*)$/.exec(t);
    if (b && !files.length && BUILTINS.some((c) => c.name === b[1])) { setText(""); onBuiltin(b[1], b[2].trim()); return; }
    const keep = { t: text, f: files };
    setText(""); setFiles([]);
    const ok = await onSend(t, keep.f);
    if (!ok) { setText(keep.t); setFiles(keep.f); }
    ta.current?.focus();
  }

  async function mic() {
    if (rec === "rec") { recorder.current?.stop(); return; }
    if (rec === "busy") { sttAbort.current?.abort(); return; } // tap again to give up on a stuck upload
    if (!navigator.mediaDevices?.getUserMedia) return toast("No microphone in this browser", "error");
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { return toast("Microphone access denied", "error"); }
    const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    const r = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = []; const t0 = Date.now();
    const tick = setInterval(() => setSecs(Math.round((Date.now() - t0) / 1000)), 250);
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = async () => {
      clearInterval(tick); stream.getTracks().forEach((t) => t.stop()); setRec("busy");
      try {
        const blob = new Blob(chunks, { type: r.mimeType || "audio/webm" });
        // On a phone the upload can stall when the network drops, and fetch then waits forever. Give each try a
        // deadline (longer for longer recordings), try once more after a network error, and let a tap on the mic
        // cancel. The recording stays in memory until it is transcribed or given up on.
        const ac = new AbortController(); sttAbort.current = ac;
        const send = async () => {
          const tc = new AbortController(), stop = () => tc.abort();
          const timer = setTimeout(stop, 45000 + Math.round(blob.size / 20)); ac.signal.addEventListener("abort", stop);
          try { return await fetch("/api/stt", { method: "POST", headers: { "content-type": blob.type }, body: blob, signal: tc.signal }); }
          finally { clearTimeout(timer); ac.signal.removeEventListener("abort", stop); }
        };
        let res: Response;
        try { res = await send(); }
        catch (e: any) {
          if (ac.signal.aborted) throw new Error("Transcription cancelled");
          try { res = await send(); }
          catch { throw new Error(ac.signal.aborted ? "Transcription cancelled" : "The recording didn't reach the computer. Check the connection and record again."); }
        }
        const j = await res.json(); if (!res.ok) throw new Error(j.detail || j.error || "Transcription failed");
        if (j.text) setText((v) => (v ? v.replace(/\s*$/, " ") : "") + j.text);
        else toast("No speech found");
      } catch (e: any) { toast(e.message, "error"); }
      finally { sttAbort.current = null; setRec("idle"); setSecs(0); ta.current?.focus(); }
    };
    recorder.current = r; r.start(); setRec("rec");
  }

  // Slash menu: open while the text is "/word" with no space yet.
  const [pick, setPick] = useState(0); const [hide, setHide] = useState("");
  const slash = /^\/(\S*)$/.exec(text);
  const matches = useMemo(() => {
    if (!slash) return [];
    const q = slash[1].toLowerCase(); const all = [...BUILTINS, ...commands];
    const starts = all.filter((c) => c.name.toLowerCase().startsWith(q));
    const has = all.filter((c) => !c.name.toLowerCase().startsWith(q) && (c.name.toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q)));
    return [...starts, ...has].slice(0, 40);
  }, [slash?.[1], commands]); // eslint-disable-line
  const menu = matches.length > 0 && hide !== text;
  useEffect(() => setPick(0), [slash?.[1]]); // eslint-disable-line
  useEffect(() => { document.getElementById("cmd-" + pick)?.scrollIntoView({ block: "nearest" }); }, [pick]);
  function choose(c: Command) {
    if (c.source === "app" && !c.args) { setText(""); onBuiltin(c.name, ""); return; }
    setText("/" + c.name + " "); ta.current?.focus();
  }
  function onKey(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (menu) {
      if (e.key === "ArrowDown") { e.preventDefault(); setPick((i) => (i + 1) % matches.length); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setPick((i) => (i - 1 + matches.length) % matches.length); return; }
      if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) { e.preventDefault(); choose(matches[pick]); return; }
      if (e.key === "Escape") { e.preventDefault(); setHide(text); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && !MOBILE()) { e.preventDefault(); submit(); }
  }

  const canSend = !!text.trim() || files.length > 0;
  return (
    <div className="composer-wrap">
      {menu && (
        <ul className="cmd-menu" id="cmd-menu" role="listbox" aria-label="Commands">
          {matches.map((c, i) => (
            <li key={c.source + c.name} id={"cmd-" + i} role="option" aria-selected={i === pick}
              className={i === pick ? "on" : ""} onMouseEnter={() => setPick(i)} onMouseDown={(e) => { e.preventDefault(); choose(c); }}>
              <code>/{c.name}{c.args ? <i> {c.args}</i> : null}</code>
              <span className="ell">{c.description}</span>
              <small>{c.source === "app" ? "" : c.source}</small>
            </li>
          ))}
        </ul>
      )}
      <form className={"composer mode-" + mode} onSubmit={(e) => { e.preventDefault(); submit(); }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (e.dataTransfer.files.length) add(e.dataTransfer.files); }}>
        {files.length > 0 && (
          <ul className="atts">
            {files.map((f) => (
              <li key={f.id} className={f.url ? "att att-img" : "att"}>
                {f.url ? <img src={f.url} alt={f.file.name} /> : <><FileIcon size={16} /><span>{f.file.name}</span></>}
                <button type="button" aria-label={"Remove " + f.file.name} onClick={() => remove(f.id)}><Close size={12} /></button>
              </li>
            ))}
          </ul>
        )}
        <label htmlFor="msg" className="sr">Message</label>
        <textarea id="msg" ref={ta} rows={1} value={text} placeholder={rec === "rec" ? `Listening… ${secs} s` : rec === "busy" ? "Transcribing… (tap the mic to cancel)" : "Message pi"}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => { const imgs = [...e.clipboardData.files]; if (imgs.length) { e.preventDefault(); add(imgs); } }}
          role="combobox" aria-expanded={menu} aria-controls="cmd-menu" aria-autocomplete="list" aria-activedescendant={menu ? "cmd-" + pick : undefined}
          onKeyDown={onKey} />
        <div className="row">
          <input ref={picker} type="file" multiple hidden onChange={(e) => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
          <button type="button" className="ibtn" aria-label="Attach" onClick={() => picker.current?.click()}><Clip /></button>
          <label className={"pill-select mode-pill " + mode}>
            <span className="sr">Mode</span>
            <select value={mode} onChange={(e) => onMode(e.target.value as any)}>
              <option value="auto">Auto</option>
              <option value="ask">Ask</option>
              <option value="plan">Plan</option>
            </select>
          </label>
          {models.length > 0 && (
            <label className={"model-pill " + (cur ? (cur.local ? "local" : "cloud") : "off")} title="Model for this chat">
              <span className="sr">Model for this chat</span>
              <i aria-hidden="true" />
              <span className="model-name" aria-hidden="true">{cur ? shortModel(cur.label, narrow) : "Offline"}</span>
              <select value={model} onChange={(e) => onModel(e.target.value)}>
                {!cur && <option value={model}>{model ? model.split("/").pop() + " (offline)" : "Model"}</option>}
                {models.map((m) => <option key={m.id} value={m.id}>{m.label}{m.local ? " · local" : ""}</option>)}
              </select>
            </label>
          )}
          {levels.length > 0 && (
            <label className="pill-select">
              <span className="sr">Thinking</span>
              <select value={level} onChange={(e) => onLevel(e.target.value)}>
                {levels.map((l) => <option key={l} value={l}>{l === "off" ? (narrow ? "Off" : "No thinking") : narrow ? NARROW_LEVEL[l] || l[0].toUpperCase() + l.slice(1) : "Thinking: " + l}</option>)}
              </select>
            </label>
          )}
          <span className="grow" />
          <button type="button" className={"mic mic-" + rec + (dictation ? "" : " mic-off")} aria-label={!dictation ? "Set up dictation" : rec === "rec" ? "Stop dictation" : "Dictate"} title={dictation ? undefined : "Set up speech to text"} aria-pressed={rec === "rec"} onClick={dictation ? mic : onSetupDictation}>
            {rec === "rec" ? <span className="mic-time">{secs}</span> : <Mic />}
          </button>
          {streaming && !canSend
            ? <button type="button" className="send stop" aria-label="Stop" onClick={onStop}><Stop /></button>
            : <button type="submit" className="send" aria-label={streaming ? "Steer" : "Send"} disabled={!canSend}><Up /></button>}
        </div>
      </form>
    </div>
  );
}
