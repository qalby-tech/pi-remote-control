// pi extension: pi remote's "remote control". A pi you start in a terminal on this computer shows up live in
// pi remote (phone, browser, the apps): its replies stream there as they stream here, and a message typed there
// arrives here as if typed in this terminal. Like Claude Code's Remote Control, but on by default.
//
//   /remote        shows whether this session is connected
//   /remote off    disconnects this session (pi remote keeps its history, not the live view)
//   /remote on     connects it again
//   PI_REMOTE_BRIDGE=0 in the environment keeps every session off.
//
// How it connects: the pi remote server writes its local address and a token to ~/.pi-remote/bridge.json when it
// starts. This extension registers the session there, sends every session event as it happens, and long-polls for
// commands (send a message, stop, change model or thinking level, ...), which it runs through pi's own API.
// It only talks to 127.0.0.1. pi processes that pi remote starts itself are already connected and skip all this.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const STATE = path.join(os.homedir(), ".pi-remote", "bridge.json");

// Session events pi remote needs to draw the chat; the same records pi prints in RPC mode.
const EVENTS = [
  "agent_start", "agent_end", "agent_settled", "turn_start", "turn_end",
  "message_start", "message_update", "message_end",
  "tool_execution_start", "tool_execution_update", "tool_execution_end",
  "session_compact", "model_select", "thinking_level_select",
] as const;

const THINK = ["off", "minimal", "low", "medium", "high"];
const THINK_EXTRA = ["xhigh", "max"];

export default function (pi: ExtensionAPI) {
  if (process.env.PI_REMOTE_AGENT) return; // started by pi remote: already connected the normal way
  if (process.env.PI_REMOTE_BRIDGE === "0") return;

  let ctx: any = null;            // the latest context pi gave us; commands run against it
  let enabled = true;             // /remote off turns this off for the session
  let id = "";                    // our id on the server, from hello
  let conf: { url: string; token: string } | null = null;
  let polling = false, connected = false, retry: ReturnType<typeof setTimeout> | undefined;
  let queue: any[] = [], flushing: ReturnType<typeof setTimeout> | undefined;

  const readConf = () => { try { const c = JSON.parse(fs.readFileSync(STATE, "utf8")); return c?.url && c?.token ? c : null; } catch { return null; } };
  const status = () => { try { ctx?.ui?.setStatus?.("pi-remote", connected ? "pi remote ●" : undefined); } catch {} };

  async function call(p: string, body?: unknown, timeoutMs = 10000): Promise<any> {
    if (!conf) throw new Error("pi remote is not running on this computer");
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const r = await fetch(conf.url + p, {
        method: body === undefined ? "GET" : "POST", signal: ac.signal,
        headers: { "content-type": "application/json", "x-agent-token": conf.token },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const j: any = await r.json().catch(() => ({}));
      if (r.status === 401 || r.status === 404) { const e: any = new Error(j.error || "gone"); e.gone = true; throw e; }
      if (!r.ok) throw new Error(j.error || `pi remote returned ${r.status}`);
      return j;
    } finally { clearTimeout(t); }
  }

  const info = () => {
    const sm = ctx?.sessionManager;
    return { id, cwd: ctx?.cwd || process.cwd(), file: sm?.getSessionFile?.() || null, name: pi.getSessionName?.() || null, pid: process.pid };
  };

  async function connect() {
    clearTimeout(retry);
    if (!enabled || !ctx) return;
    conf = readConf();
    try {
      const r = await call("/api/agent/bridge/hello", info());
      id = r.id; connected = true; status();
      if (!polling) poll();
    } catch {
      connected = false; status();
      retry = setTimeout(connect, 10000); // pi remote not running (yet): try again quietly
    }
  }

  function drop() { connected = false; status(); retry = setTimeout(connect, 2000); }

  async function poll() {
    polling = true;
    while (enabled && connected) {
      try {
        const r = await call("/api/agent/bridge/poll?id=" + encodeURIComponent(id), undefined, 35000);
        for (const c of r.cmds || []) run(c);
      } catch (e: any) { if (enabled) drop(); break; }
    }
    polling = false;
  }

  async function run(c: any) {
    let reply: any;
    try { reply = { success: true, data: await exec(c) }; }
    catch (e: any) { reply = { success: false, error: e?.message || String(e) }; }
    call("/api/agent/bridge/reply", { id, rid: c.id, command: c.type, ...reply }).catch(() => {});
  }

  function messages() {
    const out: any[] = [];
    for (const e of ctx?.sessionManager?.buildContextEntries?.() || []) {
      if (e.type === "message" && e.message) out.push(e.message);
      else if (e.type === "custom_message") out.push({ role: "custom", customType: e.customType, content: e.content, display: e.display, details: e.details });
      else if (e.type === "compaction") out.push({ role: "compactionSummary", summary: e.summary });
      else if (e.type === "branch_summary") out.push({ role: "branchSummary", summary: e.summary });
    }
    return out;
  }
  function levels() {
    const m = ctx?.model; if (!m?.reasoning) return ["off"];
    const map = m.thinkingLevelMap || {};
    return [...THINK, ...THINK_EXTRA.filter((l) => l in map)].filter((l) => map[l] !== null);
  }
  function usage() {
    const u = ctx?.getContextUsage?.(); if (!u) return null;
    const win = u.contextWindow ?? ctx?.model?.contextWindow;
    return { ...u, percent: u.percent ?? (u.tokens != null && win ? (u.tokens / win) * 100 : null) };
  }

  // The RPC commands pi remote's interface sends, answered with the same data pi's RPC mode returns.
  async function exec(c: any): Promise<any> {
    const sm = ctx?.sessionManager;
    switch (c.type) {
      case "get_state": return {
        model: ctx?.model, thinkingLevel: pi.getThinkingLevel(), isStreaming: !ctx?.isIdle?.(), isCompacting: false,
        sessionId: sm?.getSessionId?.(), sessionFile: sm?.getSessionFile?.(), sessionName: pi.getSessionName?.(),
        autoCompactionEnabled: true, messageCount: messages().length, pendingMessageCount: ctx?.hasPendingMessages?.() ? 1 : 0,
        terminal: true,
      };
      case "get_messages": return { messages: messages() };
      case "get_session_stats": return { contextUsage: usage() };
      case "get_available_thinking_levels": return { levels: levels() };
      case "get_commands": return { commands: pi.getCommands() };
      case "get_available_models": return { models: ctx?.modelRegistry?.getAvailable?.() || [] };
      case "prompt": case "steer": case "follow_up": {
        const content = c.images?.length ? [{ type: "text", text: c.message || "" }, ...c.images] : c.message;
        const idle = ctx?.isIdle?.();
        const as = c.type === "follow_up" || c.streamingBehavior === "followUp" ? "followUp" : "steer";
        pi.sendUserMessage(content, idle ? { expandPromptTemplates: true } : { deliverAs: as, expandPromptTemplates: true });
        return { disposition: idle ? "started" : "queued" };
      }
      case "abort": ctx?.abort?.(); return {};
      case "set_model": {
        const m = ctx?.modelRegistry?.find?.(c.provider, c.modelId);
        if (!m) throw new Error(`Model not found: ${c.provider}/${c.modelId}`);
        if (!(await pi.setModel(m))) throw new Error(`No credentials for ${c.provider}`);
        return {};
      }
      case "set_thinking_level": pi.setThinkingLevel(c.level); return {};
      case "set_session_name": pi.setSessionName(c.name); return {};
      case "compact": ctx?.compact?.(); return {};
      case "clear_queue": return {};
      default: throw new Error(`"${c.type}" can't be done here while this chat is open in a terminal`);
    }
  }

  // Events: the records pi prints in RPC mode, trimmed of what pi remote never reads (partial copies, contexts).
  function clean(type: string, e: any) {
    switch (type) {
      case "message_update": { const { partial, ...ev } = e.assistantMessageEvent || {}; return { type, assistantMessageEvent: ev }; }
      case "turn_end": return { type, turnIndex: e.turnIndex, message: e.message, toolResults: e.toolResults };
      case "agent_end": return { type };
      case "model_select": return { type, model: e.model ? { provider: e.model.provider, id: e.model.id, name: e.model.name } : null };
      case "thinking_level_select": return { type: "thinking_level_changed", level: e.level };
      default: { const { context, entries, ...rest } = e || {}; return { ...rest, type }; }
    }
  }
  function push(rec: any) {
    if (!connected) return;
    queue.push(rec);
    if (queue.length > 2000) queue.splice(0, queue.length - 2000);
    flushing ??= setTimeout(flush, 30);
  }
  async function flush() {
    flushing = undefined;
    if (!queue.length || !connected) return;
    const batch = queue; queue = [];
    try { await call("/api/agent/bridge/events", { id, events: JSON.parse(JSON.stringify(batch)) }); }
    catch (e: any) { if (e.gone) drop(); }
  }

  for (const name of EVENTS) {
    (pi.on as any)(name, (e: any, c: any) => { if (c) ctx = c; push(clean(name, e)); });
  }

  pi.on("session_start", async (_e, c) => {
    ctx = c;
    if ((c as any).mode !== "tui") { enabled = false; return; } // print/json/rpc runs have no one at a terminal
    if (connected) { call("/api/agent/bridge/hello", info()).catch(() => {}); return; } // another session in this pi
    connect();
  });
  pi.on("session_info_changed", async (_e, c) => { ctx = c; if (connected) call("/api/agent/bridge/hello", info()).catch(() => {}); });
  pi.on("session_shutdown", async () => {
    enabled = false; clearTimeout(retry);
    if (connected) { connected = false; await call("/api/agent/bridge/bye", { id }, 2000).catch(() => {}); }
  });

  pi.registerCommand("remote", {
    description: "pi remote: show the connection, or /remote off | on",
    handler: async (args, c) => {
      ctx = c;
      const a = String(args || "").trim().toLowerCase();
      if (a === "off") {
        enabled = false; clearTimeout(retry);
        if (connected) { connected = false; await call("/api/agent/bridge/bye", { id }, 2000).catch(() => {}); }
        status(); c.ui.notify("Disconnected from pi remote for this session. /remote on connects it again.", "info");
        return;
      }
      if (a === "on") { enabled = true; await connect(); }
      const where = readConf()?.url;
      c.ui.notify(connected ? `Connected to pi remote (${where}). This chat is live in the app. /remote off disconnects it.`
        : enabled ? "Not connected: pi remote isn't running on this computer. It connects by itself when pi remote starts."
        : "Disconnected for this session. /remote on connects it.", "info");
    },
  });
}
