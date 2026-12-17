"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, AuthError, cmd, currentAgent, onAgentMoved, prettyModel, setAgent, setSession, short, upload } from "@/lib/api";
import { Conv } from "@/lib/conv";
import type { Agents, McpView, PreviewView, ProviderLogin, Session, Sidebar as SB, SttView } from "@/lib/types";
import Conversation from "./Conversation";
import Composer, { type Attachment, type Command } from "./Composer";
import Activity, { type Job } from "./Activity";
import Sidebar from "./Sidebar";
import SettingsSheet, { type SettingsTab } from "./SettingsSheet";
import Canvas from "./Canvas";
import { setPresenceFile, showNotice, startPresence } from "@/lib/notify";
import AgentSheet from "./AgentSheet";
import McpSheet from "./McpSheet";
import McpRequestCard, { type McpReq } from "./McpRequest";
import { Arrow, Frame, Menu, Panel, Plus, Trash } from "./Icons";

type Toast = { id: number; text: string; kind: string };
type UIReq = { id: string; method: string; title?: string; message?: string; options?: string[]; prefill?: string; placeholder?: string };
type Mode = "auto" | "ask" | "plan";
type Snap = { state: any; messages: any[]; ctx: number | null; levels: string[]; cwd: string; kind: "chat" | "project"; mode?: Mode; seq?: number; sid?: string; live?: any; aid?: string; statuses?: Record<string, string>; preview?: PreviewView | null };
let tid = 0;

const toB64 = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = rej; r.readAsDataURL(f); });

export default function App() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  // No answer from the server while starting (the phone lost the network): show it and keep trying.
  const [offline, setOffline] = useState(false); const [bootTry, setBootTry] = useState(0);
  const conv = useMemo(() => new Conv(), []);
  const [state, setState] = useState<any>(null);
  const [cwd, setCwd] = useState(""); const [kind, setKind] = useState<"chat" | "project">("chat");
  const [side, setSide] = useState<SB | null>(null);
  const [agents, setAgents] = useState<Agents | null>(null);
  const [levels, setLevels] = useState<string[]>([]);
  const [ctx, setCtx] = useState<number | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [status, setStatus] = useState("");
  const [queued, setQueued] = useState<string[]>([]);
  const [reqs, setReqs] = useState<McpReq[]>([]);
  const [health, setHealth] = useState<{ pi?: string }>({});
  const [settings, setSettings] = useState<SettingsTab | null>(null);
  const [logins, setLogins] = useState<ProviderLogin[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [stt, setStt] = useState<SttView | null>(null);
  // Canvas: the page the agent is showing (preview tool), live beside the chat.
  const [canvas, setCanvas] = useState<PreviewView | null>(null);
  const [canvasOn, setCanvasOn] = useState(false);
  const [canvasKey, setCanvasKey] = useState(0);
  const canvasId = useRef<string | null>(null);
  canvasId.current = canvas?.id || null;
  const refreshStt = useCallback(() => api<SttView>("/api/transcribe").then(setStt).catch(() => {}), []);
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [ui, setUi] = useState<UIReq | null>(null);
  const [opening, setOpening] = useState(false);
  const [confirmDel, setConfirmDel] = useState<Session | null>(null);
  const [mode, setMode] = useState<Mode>("auto");
  const [mcp, setMcp] = useState<McpView | null>(null);
  const [mcpSheet, setMcpSheet] = useState<"servers" | "add" | null>(null);
  const es = useRef<EventSource | null>(null);
  // Event bookkeeping: events carry the server run (_s) and a number (_n). A snapshot says which number
  // it includes; while one is being fetched, events wait in `held` and only newer ones are applied after.
  const resyncRef = useRef<() => void>(() => {});
  const lastN = useRef(0); const sid = useRef(""); const held = useRef<any[] | null>(null);
  const sideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const toast = useCallback((text: string, kind = "info") => {
    const id = ++tid; setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 6000 : 2500);
  }, []);
  const guard = useCallback((e: any) => { if (e instanceof AuthError) setAuthed(false); else toast(e.message || String(e), "error"); }, [toast]);

  const refreshSide = useCallback(() => {
    clearTimeout(sideTimer.current);
    sideTimer.current = setTimeout(() => api<SB>("/api/sidebar").then(setSide).catch(() => {}), 400);
  }, []);
  const refreshMcp = useCallback(() => api<McpView>("/api/mcp").then(setMcp).catch(() => {}), []);
  const refreshAgents = useCallback(() => api<Agents>("/api/agents").then(setAgents).catch(() => {}), []);
  const refreshStats = useCallback(() => cmd({ type: "get_session_stats" }).then((s: any) => setCtx(s?.contextUsage?.percent ?? null)).catch(() => {}), []);
  // Activity panel and slash commands
  const [jobs, setJobs] = useState<Job[]>([]);
  const [commands, setCommands] = useState<Command[]>([]);
  const [act, setAct] = useState(false);
  useEffect(() => { try { const v = localStorage.getItem("pr-act"); setAct(v ? v === "1" : matchMedia("(min-width: 1180px)").matches); } catch {} }, []);
  const toggleAct = (v: boolean) => { setAct(v); try { if (matchMedia("(min-width: 1180px)").matches) localStorage.setItem("pr-act", v ? "1" : "0"); } catch {} };
  const refreshJobs = useCallback(() => api<{ jobs: Job[] }>("/api/activity").then((r) => setJobs(r.jobs)).catch(() => {}), []);
  const refreshCommands = useCallback(() => cmd<{ commands: any[] }>({ type: "get_commands" })
    .then((r) => setCommands((r?.commands || []).map((c: any) => ({ name: c.name, description: c.description, source: c.source })))).catch(() => {}), []);
  const refreshState = useCallback(() => cmd({ type: "get_state" }).then((st: any) => { setState(st); setStreaming(!!st?.isStreaming); }).catch(() => {}), []);

  const apply = useCallback((s: Snap | null) => {
    if (!s) return;
    setState(s.state); setStreaming(!!s.state?.isStreaming); setCwd(s.cwd); setKind(s.kind);
    setLevels(s.levels); setCtx(s.ctx); setQueued([]); setMode(s.mode || "auto");
    if (s.aid) setAgent(s.aid);
    setSession(s.state?.sessionFile);
    setStatuses(s.statuses || {});
    setCanvas(s.preview || null); if (!s.preview) setCanvasOn(false);
    setReqs([]);
    if (s.aid) api<{ requests: McpReq[] }>("/api/mcp/requests").then((r) => setReqs(r.requests.filter((x) => x.agent === s.aid))).catch(() => {});
    conv.reset(s.messages, { streaming: !!s.state?.isStreaming, live: s.live });
    if (s.sid) { sid.current = s.sid; lastN.current = s.seq || 0; }
    if (!s.state?.isStreaming) setStatus("");
  }, [conv]);

  const open = useCallback(async (body: Record<string, unknown>) => {
    setDrawer(false); setOpening(true); conv.reset([]);
    try { apply(await api<Snap>("/api/open", body)); refreshSide(); }
    catch (e) { guard(e); } finally { setOpening(false); }
  }, [apply, conv, guard, refreshSide]);

  // Open a chat by its session file (a tapped notification, ?open= from the Android app).
  const openRef = useRef<(file: string) => void>(() => {});
  openRef.current = (file: string) => {
    const all = [...(side?.chats || []), ...(side?.sessions || [])];
    const s = all.find((x) => x.file.toLowerCase() === file.toLowerCase());
    if (s && s.file === state?.sessionFile) return;
    open({ kind: s?.kind || "chat", cwd: s?.cwd, sessionFile: file });
  };
  useEffect(() => { if (authed) startPresence(); }, [authed]);
  useEffect(() => {
    const h = (e: Event) => api<PreviewView>("/api/preview", { path: (e as CustomEvent).detail }).then((v) => { setCanvas(v); setCanvasOn(true); setCanvasKey((k) => k + 1); }).catch(guard);
    addEventListener("pi-preview", h); return () => removeEventListener("pi-preview", h);
  }, [guard]);
  useEffect(() => { setPresenceFile(state?.sessionFile); if (state?.sessionFile) setSession(state.sessionFile); }, [state?.sessionFile]);
  // The server reopened this chat in a new process (the old one was closed): pick up its events from now on.
  useEffect(() => { onAgentMoved(() => resyncRef.current()); return () => onAgentMoved(null); }, []);

  // ---- events from pi ----
  const onEvent = useCallback((e: any) => {
    conv.onEvent(e);
    switch (e.type) {
      case "agent_start": setStreaming(true); setStatus("Working"); refreshSide(); break;
      case "agent_settled": setStreaming(false); setStatus(""); refreshStats(); refreshSide(); break;
      case "message_start": if (e.message?.role === "assistant") setStatus("Writing"); break;
      case "tool_execution_start": setStatus(e.toolName === "bash" ? "Running" : e.toolName); break;
      case "auto_retry_start": setStatus(`Retry ${e.attempt}/${e.maxAttempts}`); break;
      case "compaction_start": setStatus("Compacting"); break;
      case "compaction_end": if (e.errorMessage) toast("Compaction failed: " + e.errorMessage, "error"); break;
      case "queue_update": setQueued([...(e.steering || []), ...(e.followUp || [])]); break;
      case "mcp_request": setReqs((cur) => [...cur.filter((x) => x.rid !== e.req.rid), e.req]); if (e.req.status === "added") refreshMcp(); break;
      case "pi_start": setCwd(e.cwd); setKind(e.kind); break;
      case "pi_exit": setStreaming(false); setStatus(""); if (e.code) toast(`pi stopped (exit ${e.code})`, "error"); break;
      case "session_info_changed": refreshState(); refreshSide(); break;
      case "thinking_level_changed": setState((s: any) => ({ ...s, thinkingLevel: e.level })); break;
      case "agents_changed": refreshAgents(); refreshState(); refreshCommands(); break;
      case "sidebar_changed": refreshSide(); break;
      case "tool_execution_end": setTimeout(refreshJobs, 400); break;
      case "mode_changed": setMode(e.mode); break;
      case "preview": setCanvas(e.preview); setCanvasOn(true); setCanvasKey((k) => k + 1); break;
      case "mcp_status": refreshMcp(); break;
      case "mcp_pending": toast("MCP changes apply after this reply"); break;
      case "mcp_login": refreshMcp(); if (e.ok) toast("Connected " + e.name); else toast(e.name + ": " + (e.error || "sign-in failed"), "error"); break;
      case "extension_ui_request":
        if (e.method === "notify") { if (e.notifyType === "error") toast(short(e.message, 160), "error"); }
        else if (e.method === "setStatus" && e.statusKey) setStatuses((cur) => { const n = { ...cur }; if (e.statusText) n[e.statusKey] = e.statusText; else delete n[e.statusKey]; return n; });
        else if (["select", "confirm", "input", "editor"].includes(e.method)) setUi(e);
        break;
      case "response": if (e.success === false) toast(e.error || "Command failed", "error"); break;
    }
  }, [conv, refreshAgents, refreshCommands, refreshJobs, refreshMcp, refreshSide, refreshState, refreshStats, toast]);

  // ---- boot: one request brings a fresh chat, the sidebar, models and health ----
  useEffect(() => {
    if (authed === false) return;
    let dead = false;
    (async () => {
      try {
        const q = new URLSearchParams(location.search);
        if (q.get("app")) { try { localStorage.setItem("pr-app", "1"); if (q.get("home")) localStorage.setItem("pr-app-home", q.get("home")!); } catch {} }
        const b = await api<{ snap: Snap; side: SB; agents: Agents; health: any; mcp: McpView }>("/api/boot");
        if (dead) return;
        setOffline(false); setAuthed(true); refreshStt(); apply(b.snap); setSide(b.side); setAgents(b.agents); setHealth(b.health); setMcp(b.mcp);
        // Back from an app sign-in: /api/mcp/finish redirects here with the result.
        if (q.get("mcp")) { toast("Connected " + q.get("mcp")); setMcpSheet("servers"); }
        if (q.get("mcp_error")) { toast(q.get("mcp_error")!, "error"); setMcpSheet("servers"); }
        if (q.get("signed_in")) { toast("Signed in to " + q.get("signed_in")); setSettings("providers"); }
        if (q.get("login_error")) { toast(q.get("login_error")!, "error"); setSettings("providers"); }
        const want = q.get("open");
        if (want) { const s = [...(b.side?.chats || []), ...(b.side?.sessions || [])].find((x) => x.file.toLowerCase() === want.toLowerCase()); open({ kind: s?.kind || "chat", cwd: s?.cwd, sessionFile: want }); }
        if ([...q.keys()].length) history.replaceState(null, "", "/");
      } catch (e) {
        if (dead) return;
        if (e instanceof AuthError) setAuthed(false);
        else if (e instanceof TypeError) { setOffline(true); setTimeout(() => !dead && setBootTry((n) => n + 1), 4000); } // network
        else { setAuthed(true); guard(e); }
      }
    })();
    return () => { dead = true; };
  }, [authed === false, bootTry]); // eslint-disable-line
  useEffect(() => {
    if (!offline) return;
    const again = () => setBootTry((n) => n + 1);
    addEventListener("online", again); return () => removeEventListener("online", again);
  }, [offline]);
  // Keep a copy of the app on the device so it opens without a network (see public/sw.js).
  useEffect(() => { try { navigator.serviceWorker?.register("/sw.js").catch(() => {}); } catch {} }, []);
  useEffect(() => {
    if (!authed) return;
    let lastMsg = Date.now(), tick = Date.now(), dropped = false, dead = false;
    const take = (rec: any) => {
      if (rec._s && sid.current && rec._s !== sid.current) { resync(); return; } // server restarted
      if (rec.type === "ka") return;
      if (rec.type === "notify") { showNotice(rec, (f) => openRef.current(f)); return; }
      if (rec.type === "provider_login") { setLogins((cur) => [...cur.filter((l) => l.lid !== rec.login.lid), rec.login]); if (rec.login.status === "done") toast("Signed in to " + rec.login.provider); return; }
      if (rec.type === "providers_changed") { refreshAgents(); return; }
      if (rec.type === "transcribe_changed") { refreshStt(); return; }
      if (rec.type === "preview_reload") { if (rec.id === canvasId.current) setCanvasKey((k) => k + 1); return; }
      // Another chat working in the background: only its running state matters here.
      if (rec._a && currentAgent() && rec._a !== currentAgent()) {
        if (rec.type === "agent_start" || rec.type === "agent_settled" || rec.type === "pi_exit") { refreshSide(); refreshHealthSoon(); }
        return;
      }
      if (held.current) { held.current.push(rec); return; }
      if (rec._n && rec._n <= lastN.current) return; // already part of the last snapshot
      if (rec._n) lastN.current = rec._n;
      onEvent(rec);
    };
    let hT: any; const refreshHealthSoon = () => { clearTimeout(hT); hT = setTimeout(() => api("/api/health").then(setHealth).catch(() => {}), 300); };
    // Pull the whole conversation again, then apply only the events newer than it.
    const resync = async () => {
      if (held.current || dead) return;
      held.current = [];
      try {
        const snap = await api<Snap | null>("/api/snapshot");
        if (snap) apply(snap);
      } catch (e) { if (e instanceof AuthError) setAuthed(false); }
      const q = held.current || []; held.current = null;
      for (const rec of q) take(rec);
      refreshSide(); api("/api/health").then(setHealth).catch(() => {});
    };
    resyncRef.current = resync;
    const connect = () => {
      es.current?.close();
      const s = new EventSource("/api/events"); es.current = s; lastMsg = Date.now();
      s.onmessage = (m) => { lastMsg = Date.now(); try { take(JSON.parse(m.data)); } catch (err) { console.error(err); } };
      s.onerror = () => { dropped = true; setHealth((h) => ({ ...h, pi: "offline" })); };
      s.onopen = () => { if (dropped) { dropped = false; resync(); } else api("/api/health").then(setHealth).catch(() => {}); };
    };
    // Phones freeze background pages and drop or stall the stream: reconnect and resync on return.
    const wake = () => { if (document.visibilityState !== "visible") return; connect(); resync(); };
    const onVis = () => { if (document.visibilityState === "hidden") dropped = true; else if (dropped) { dropped = false; wake(); } };
    const watch = setInterval(() => {
      const now = Date.now(), frozen = now - tick > 12000; tick = now;
      if (document.visibilityState !== "visible") return;
      if (frozen || now - lastMsg > 40000) wake(); // timers were paused, or no keepalive for 40 s
    }, 4000);
    connect();
    document.addEventListener("visibilitychange", onVis);
    addEventListener("pageshow", onVis); addEventListener("online", wake);
    const t = setInterval(() => api("/api/health").then(setHealth).catch(() => {}), 30000);
    return () => {
      dead = true; clearInterval(t); clearInterval(watch); es.current?.close();
      document.removeEventListener("visibilitychange", onVis); removeEventListener("pageshow", onVis); removeEventListener("online", wake);
    };
  }, [authed, onEvent, apply, refreshSide]); // eslint-disable-line

  // ---- actions ----
  // Jobs: poll fast while something runs, slowly otherwise; reload commands when the chat changes.
  const anyRunning = jobs.some((j) => j.status === "running");
  useEffect(() => {
    if (!authed) return;
    refreshJobs();
    const t = setInterval(refreshJobs, anyRunning || streaming ? 2500 : 12000);
    return () => clearInterval(t);
  }, [authed, anyRunning, streaming, state?.sessionFile, refreshJobs]);
  useEffect(() => { if (authed) refreshCommands(); }, [authed, state?.sessionFile, refreshCommands]);

  async function builtin(name: string, args: string) {
    try {
      if (name === "new") return void open(kind === "project" ? { kind: "project", cwd } : { kind: "chat" });
      if (name === "compact") {
        if (streaming) return toast("Wait for the reply to finish", "error");
        toast("Compacting"); setStatus("Compacting"); setStreaming(true);
        await cmd({ type: "compact", ...(args ? { customInstructions: args } : {}) });
        const snap = await api<any>("/api/snapshot"); if (snap) apply(snap);
        toast("Compacted"); return;
      }
      if (name === "name") {
        if (!args) return toast("Usage: /name <title>", "error");
        await cmd({ type: "set_session_name", name: args }); refreshState(); refreshSide(); toast("Renamed"); return;
      }
    } catch (e: any) { toast(e.message, "error"); setStreaming(false); }
  }

  async function send(text: string, files: Attachment[]) {
    const mainId = state?.model ? `${state.model.provider}/${state.model.id}` : "";
    const imgOk = agents?.models.find((m) => m.id === mainId)?.image ?? true;
    const preview: { mime: string; data: string }[] = [];
    const images: { type: "image"; data: string; mimeType: string }[] = [];
    try {
      for (const a of files) if (a.file.type.startsWith("image/") && imgOk) { const d = await toB64(a.file); images.push({ type: "image", data: d, mimeType: a.file.type }); preview.push({ mime: a.file.type, data: d }); }
      const others = files.filter((a) => !(a.file.type.startsWith("image/") && imgOk));
      const shown = text + (others.length ? `${text ? "\n\n" : ""}Attached files:\n${others.map((a) => "- " + a.file.name).join("\n")}` : "");
      if (!streaming) conv.addPending(shown, preview);
      const paths = await Promise.all(others.map((a) => upload(a.file).then((r) => r.rel.replace(/\\/g, "/"))));
      const message = text + (paths.length ? `${text ? "\n\n" : ""}Attached files:\n${paths.map((p) => "- " + p).join("\n")}` : "");
      const c: Record<string, unknown> = { type: "prompt", message };
      if (images.length) c.images = images;
      if (streaming) c.streamingBehavior = "steer";
      await cmd(c);
      return true;
    } catch (e) { conv.dropPending(); guard(e); return false; }
  }
  async function changeMode(m: Mode) {
    const prev = mode; setMode(m);
    try { await api("/api/mode", { mode: m }); } catch (e) { setMode(prev); guard(e); }
  }
  async function runPlan(m: Mode) { await changeMode(m); await send("Go ahead and carry out the plan.", []); }
  // Abort, then re-read pi's state: if the screen was stale (events missed in the background), this fixes it.
  const stop = async () => {
    setStatus("Stopping");
    try { await cmd({ type: "clear_queue" }).catch(() => {}); await cmd({ type: "abort" }); } catch (e) { guard(e); }
    resyncRef.current();
  };
  // A queued message goes out at once: stop the current step; pi then sends what is queued.
  // Take the queued messages back, stop the current step, then send them as a fresh prompt.
  const sendNow = async () => {
    setStatus("Sending");
    try {
      const q: any = await cmd({ type: "clear_queue" }).catch(() => null);
      const texts: string[] = [...(q?.steering || []), ...(q?.followUp || [])].filter(Boolean);
      const message = (texts.length ? texts : queued).join("\n\n");
      setQueued([]);
      await cmd({ type: "abort" });
      for (let i = 0; i < 60; i++) { const st: any = await cmd({ type: "get_state" }).catch(() => null); if (!st?.isStreaming) break; await new Promise((r) => setTimeout(r, 250)); }
      if (message.trim()) { conv.addPending(message, []); await cmd({ type: "prompt", message }); }
    } catch (e) { conv.dropPending(); guard(e); }
  };
  // This chat only: pi records the switch in the session (new chats keep the default from the models sheet).
  const setModel = (id: string) => {
    const [provider, ...rest] = id.split("/");
    setState((s: any) => s && ({ ...s, model: { ...(s.model || {}), provider, id: rest.join("/") } }));
    cmd({ type: "set_model", provider, modelId: rest.join("/") }).then(() => refreshState(), (e) => { guard(e); refreshState(); });
  };
  const setLevel = (level: string) => { setState((s: any) => ({ ...s, thinkingLevel: level })); cmd({ type: "set_thinking_level", level }).catch(guard); };
  const answerUi = (resp: Record<string, unknown>) => { if (ui) api("/api/cmd", { type: "extension_ui_response", id: ui.id, ...resp }).catch(() => {}); setUi(null); };
  async function del(s: Session) {
    setConfirmDel(null);
    setSide((cur) => cur && ({ ...cur, chats: cur.chats.filter((x) => x.file !== s.file), sessions: cur.sessions.filter((x) => x.file !== s.file) }));
    try {
      const r = await api<{ reopened: boolean; snap: Snap | null }>("/api/delete", { file: s.file });
      if (r.reopened) apply(r.snap);
      toast("Deleted"); refreshSide();
    } catch (e) { guard(e); refreshSide(); }
  }

  // ---- derived ----
  const names = useMemo(() => new Map((agents?.models || []).map((m) => [m.id, m.name])), [agents]);
  const isLocal = (id?: string | null) => !!id && !!agents?.models.find((m) => m.id === id)?.local;
  const mainId = state?.model ? `${state.model.provider}/${state.model.id}` : agents?.main || null;
  const subIds = Object.values(agents?.subagents || {}).map((v) => v || mainId);
  const distinct = [...new Set(subIds)];
  const subLabel = distinct.slice(0, 2).map((id) => prettyModel(id, names)).join(" + ") + (distinct.length > 2 ? ` +${distinct.length - 2}` : "");
  const subKind = distinct.length && distinct.every(isLocal) ? "local" : distinct.some(isLocal) ? "mixed" : "cloud";
  const modelOf = useCallback((agent: string) => {
    const id = agents?.subagents?.[agent] ?? mainId; if (!id) return null;
    return { label: prettyModel(id, names), local: isLocal(id) };
  }, [agents, mainId, names]); // eslint-disable-line
  const projName = kind === "project" ? (side?.projects.find((p) => p.path.toLowerCase() === cwd.toLowerCase())?.name || cwd.split(/[\\/]/).pop()) : "";
  const firstUser = conv.items.find((i) => i.kind === "user") as any;
  const title = state?.sessionName || firstUser?.text?.replace(/Attached files:[\s\S]*$/, "").trim().slice(0, 80) || (kind === "project" ? projName : "New chat");
  const lastItem = conv.items[conv.items.length - 1];
  const planReady = mode === "plan" && !streaming && lastItem?.kind === "assistant" && !lastItem.live && lastItem.blocks.some((b) => b?.type === "text");
  const current: Session | null = state?.sessionFile && state?.messageCount ? { file: state.sessionFile, cwd, title, mtime: Date.now(), kind } : null;

  if (authed === null) return (
    <div className="boot grid-bg">
      <span className="logo big boot-logo" aria-hidden="true">π</span>
      {offline && <p className="boot-off" role="status"><span className="spin" />No connection. Trying again…</p>}
    </div>
  );
  if (!authed) return <Login onOk={() => setAuthed(null)} />;

  return (
    <div className={"app grid-bg" + (drawer ? " drawer-open" : "") + (act && !(canvasOn && canvas) ? " act-on" : "") + (canvasOn && canvas ? " canvas-on" : "")}>
      <Sidebar data={side} mcp={mcp} onMcp={(t) => { setDrawer(false); setMcpSheet(t); }} currentFile={state?.sessionFile} currentCwd={kind === "project" ? cwd : undefined}
        online={health.pi !== "offline"} model={mainId ? prettyModel(mainId, names) : ""} modelLocal={!!mainId && isLocal(mainId)} statuses={statuses}
        onModel={() => { setDrawer(false); setSheet(true); }} onSettings={() => { setDrawer(false); setSettings("providers"); }}
        onNewChat={() => open({ kind: "chat" })} onNewInProject={(p) => open({ kind: "project", cwd: p })}
        onOpen={(s: Session) => open({ kind: s.kind, cwd: s.cwd, sessionFile: s.file })} onDelete={setConfirmDel}
        onRename={async (s: Session, name: string) => {
          setSide((cur) => cur && ({ ...cur, chats: cur.chats.map((x) => (x.file === s.file ? { ...x, title: name } : x)), sessions: cur.sessions.map((x) => (x.file === s.file ? { ...x, title: name } : x)) }));
          try { await api("/api/rename", { file: s.file, name }); if (s.file === state?.sessionFile) refreshState(); } catch (e) { guard(e); } finally { refreshSide(); }
        }}
        onChanged={refreshSide} onClose={() => setDrawer(false)} toast={toast} />
      <div className="scrim" onClick={() => setDrawer(false)} aria-hidden="true" />

      <main className="main">
        <header className="top">
          <button className="ibtn menu-btn" aria-label="Projects and chats" onClick={() => setDrawer(true)}><Menu /></button>
          <div className="titles">
            <h1 className="ell">{title}</h1>
            <div className="loc ell">{kind === "project" ? projName : "Chat"}{state?.terminal && <span className="term-tag"> · in terminal</span>}{ctx != null && <span className="ctx-m"> · {Math.round(ctx)}%</span>}</div>
          </div>
          {canvas && <button className={"ibtn canvas-btn" + (canvasOn ? " on" : "")} aria-label="Canvas" aria-pressed={canvasOn} title={canvas.title} onClick={() => setCanvasOn(!canvasOn)}><Frame size={16} /></button>}
          <button className={"ibtn act-btn" + (act ? " on" : "")} aria-label="Activity" aria-pressed={act && !(canvasOn && canvas)} onClick={() => { if (canvasOn && canvas) { setCanvasOn(false); toggleAct(true); } else toggleAct(!act); }}>
            <Panel size={16} />{anyRunning && <span className="act-badge">{jobs.filter((j) => j.status === "running").length}</span>}
          </button>
          {current && <button className="ibtn del-btn" aria-label="Delete chat" onClick={() => setConfirmDel(current)}><Trash size={16} /></button>}
          <button className="ibtn new-btn" aria-label="New chat" onClick={() => open({ kind: "chat" })}><Plus size={16} /></button>
          {agents && mainId && (
            <button className="rail" aria-label="Agent models" onClick={() => setSheet(true)}>
              <span className="rail-l">Main</span>
              <span className={"rail-m " + (isLocal(mainId) ? "local" : "cloud")}><i /><span className="rail-t">{prettyModel(mainId, names)}</span></span>
              <Arrow className="rail-a" />
              <span className="rail-l">Subagents</span>
              <span className={"rail-m rail-sub " + subKind}><i /><span className="rail-t">{subLabel}</span></span>
            </button>
          )}
          {ctx != null && <div className="ctx" title="Context used"><div className="ctx-bar"><div style={{ width: Math.min(100, ctx) + "%" }} /></div>{Math.round(ctx)}%</div>}
        </header>

        <Conversation conv={conv} modelOf={modelOf} queued={queued} onSendNow={sendNow}
          footer={reqs.map((r) => <McpRequestCard key={r.rid} r={r} toast={toast} onChange={(n) => setReqs((cur) => cur.map((x) => (x.rid === n.rid ? n : x)))} />)}
          empty={
          <div className="empty">
            {opening ? <p className="muted opening"><span className="spin" />Opening</p> : kind === "project"
              ? <><h2>{projName}</h2><p className="muted mono-path">{cwd}</p></>
              : <><h2>New chat</h2><p className="muted">Scratch folder, your projects stay untouched.</p></>}
          </div>} />

        {streaming && status && <div className="status" role="status"><span className="spin" />{status}</div>}
        {planReady && (
          <div className="plan-bar">
            <span>Plan ready</span>
            <button className="btn" onClick={() => runPlan("ask")}>Run with approvals</button>
            <button className="btn-primary" onClick={() => runPlan("auto")}>Run plan</button>
          </div>
        )}
        <Composer streaming={streaming} onSend={send} onStop={stop} levels={levels} level={state?.thinkingLevel || ""} onLevel={setLevel} toast={toast} mode={mode} onMode={changeMode} commands={commands} onBuiltin={builtin} dictation={!!stt?.configured} onSetupDictation={() => setSettings("speech")}
          model={mainId || ""} models={(agents?.models || []).filter((m) => m.up !== false).map((m) => ({ id: m.id, label: prettyModel(m.id, names), local: m.local }))} onModel={setModel} />
      </main>
      {canvas && canvasOn && <Canvas preview={canvas} reloadKey={canvasKey} onReload={() => setCanvasKey((k) => k + 1)} onClose={() => setCanvasOn(false)} />}
      <Activity conv={conv} jobs={jobs} open={act && !(canvasOn && canvas)} onClose={() => toggleAct(false)} onChanged={refreshJobs} toast={toast} />
      <div className="act-scrim" onClick={() => toggleAct(false)} aria-hidden="true" />

      {settings && <SettingsSheet tab={settings} onTab={setSettings} logins={logins} onClose={() => { setSettings(null); setLogins((c) => c.filter((l) => !["done", "error", "cancelled"].includes(l.status))); }} toast={toast} onModelsChanged={refreshAgents} />}
      {sheet && agents && <AgentSheet agents={{ ...agents, current: mainId }} busy={streaming} onClose={() => setSheet(false)}
        onChanged={(a) => setAgents((cur) => cur && { ...cur, ...a })} onMain={(id) => setState((s: any) => s && ({ ...s, model: { ...(s.model || {}), provider: id.split("/")[0], id: id.split("/").slice(1).join("/") } }))} toast={toast} />}
      {mcpSheet && mcp && <McpSheet data={mcp} start={mcpSheet} busy={streaming} onClose={() => setMcpSheet(null)} onData={setMcp} toast={toast} />}
      {confirmDel && (
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="del-h" onClick={(e) => e.target === e.currentTarget && setConfirmDel(null)}>
          <div className="card confirm">
            <h3 id="del-h">Delete chat?</h3>
            <p className="muted ell">{confirmDel.title}</p>
            <div className="ui-actions">
              <button className="btn" onClick={() => setConfirmDel(null)} autoFocus>Cancel</button>
              <button className="btn-danger" onClick={() => del(confirmDel)}>Delete</button>
            </div>
          </div>
        </div>
      )}
      {ui && <ExtUI req={ui} answer={answerUi} />}
      <div className="toasts" aria-live="assertive">{toasts.map((t) => <div key={t.id} className={"toast " + t.kind}>{t.text}</div>)}</div>
    </div>
  );
}

function ExtUI({ req, answer }: { req: UIReq; answer: (r: Record<string, unknown>) => void }) {
  const [v, setV] = useState(req.prefill || "");
  const nl = (req.title || "").indexOf("\n");
  const head = nl >= 0 ? req.title!.slice(0, nl) : req.title;
  const detail = nl >= 0 ? req.title!.slice(nl + 1) : "";
  const approval = req.method === "select" && (req.options || []).includes("Deny");
  return (
    <div className="modal sheet-modal" role="dialog" aria-modal="true" aria-labelledby="ui-h">
      <div className={"card" + (approval ? " approval" : "")}>
        <div className="card-h"><h3 id="ui-h">{head || "pi asks"}</h3></div>
        {detail && <pre className="ui-detail">{detail}</pre>}
        {req.message && <p className="ui-msg">{req.message}</p>}
        {approval
          ? <div className="ui-actions approve">
              <button className="btn" onClick={() => answer({ value: "Deny" })}>Deny</button>
              <button className="btn" onClick={() => answer({ value: "Allow all in this chat" })}>Allow all in chat</button>
              <button className="btn-primary" onClick={() => answer({ value: "Allow" })} autoFocus>Allow</button>
            </div>
          : req.method === "select" && <div className="ui-opts">{(req.options || []).map((o) => <button key={o} className="item" onClick={() => answer({ value: o })}>{o}</button>)}</div>}
        {(req.method === "input" || req.method === "editor") && (req.method === "editor"
          ? <textarea className="field" rows={8} value={v} placeholder={req.placeholder} onChange={(e) => setV(e.target.value)} autoFocus />
          : <input className="field" value={v} placeholder={req.placeholder} onChange={(e) => setV(e.target.value)} autoFocus onKeyDown={(e) => e.key === "Enter" && answer({ value: v })} />)}
        {!approval && <div className="ui-actions">
          <button className="btn" onClick={() => answer({ cancelled: true })}>Cancel</button>
          {req.method === "confirm" && <><button className="btn" onClick={() => answer({ confirmed: false })}>No</button><button className="btn-primary" onClick={() => answer({ confirmed: true })}>Yes</button></>}
          {(req.method === "input" || req.method === "editor") && <button className="btn-primary" onClick={() => answer({ value: v })}>OK</button>}
        </div>}
      </div>
    </div>
  );
}

function Login({ onOk }: { onOk: () => void }) {
  const [pw, setPw] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  return (
    <div className="login grid-bg">
      <form className="card login-card" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setErr("");
        const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: pw }) });
        setBusy(false); if (r.ok) onOk(); else setErr("Wrong password");
      }}>
        <span className="logo big" aria-hidden="true">π</span>
        <h1>pi remote</h1>
        <label htmlFor="pw" className="sr">Password</label>
        <input id="pw" className="field" type="password" autoComplete="current-password" placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        {err && <p className="err-text" role="alert">{err}</p>}
        <button className="btn-primary" disabled={busy || !pw}>{busy ? "Signing in" : "Sign in"}</button>
      </form>
    </div>
  );
}
