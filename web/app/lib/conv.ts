import { textOf } from "./api";
import type { Block, Item, Tool } from "./types";

let seq = 0;

/** pi extensions report finished background work as <…-notification> blocks; pull them out of the text. */
const NOTE_RE = /<([a-z-]+-notification)>([\s\S]*?)<\/\1>/g;
const tag = (x: string, t: string) => x.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`))?.[1]?.trim();
export function splitNotes(text: string) {
  const events: { name: string; status: string; detail?: string; ok: boolean }[] = [];
  const rest = text.replace(NOTE_RE, (_m, _t, body: string) => {
    const status = tag(body, "status") || "done";
    const code = tag(body, "exit-code");
    const ok = /^(completed|done|success|succeeded|ok)$/i.test(status) && (!code || code === "0");
    const detail = [code && code !== "0" ? `exit ${code}` : "", tag(body, "error") && !/^exited with code/i.test(tag(body, "error")!) ? tag(body, "error") : ""].filter(Boolean).join(", ");
    events.push({ name: tag(body, "task-name") || tag(body, "name") || tag(body, "role") || tag(body, "task-id") || "Background task", status, detail: detail || undefined, ok });
    return "";
  }).trim();
  return { events, rest };
}
const key = () => "k" + ++seq;

/** Conversation state outside React; components subscribe and re-render at most once per frame. */
export class Conv {
  items: Item[] = [];
  tools = new Map<string, Tool>();
  live: Extract<Item, { kind: "assistant" }> | null = null;
  version = 0;
  private subs = new Set<() => void>();
  private raf = 0;

  subscribe = (f: () => void) => { this.subs.add(f); return () => { this.subs.delete(f); }; };
  snapshot = () => this.version;
  private bump() {
    if (this.raf) return;
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.version++; this.subs.forEach((f) => f()); });
  }

  /** Rebuild from pi's history. `live` is the reply still being written (rebuilt by the server from deltas);
   *  its blocks keep their content indexes so the deltas that follow land in the right place. */
  reset(messages: any[], opts: { streaming?: boolean; live?: any } = {}) {
    const keep = new Map([...this.tools].map(([id, t]) => [id, t.started]));
    this.items = []; this.tools.clear(); this.live = null;
    for (const m of messages) this.addMessage(m, false);
    for (const t of this.tools.values()) {
      t.started = keep.get(t.id) || 0; t.ended = t.status === "run" ? undefined : t.started ? Date.now() : 0;
      if (t.status === "run" && opts.streaming === false) t.status = "fail";
    }
    if (opts.live?.content?.length) {
      const it: Extract<Item, { kind: "assistant" }> = { kind: "assistant", key: key(), blocks: [], live: true };
      opts.live.content.forEach((b: any, i: number) => {
        if (b?.type === "thinking") it.blocks[i] = { type: "thinking", text: b.thinking || "", started: 0 };
        else if (b?.type === "text") it.blocks[i] = { type: "text", text: b.text || "" };
        else if (b?.type === "toolCall") {
          if (!this.tools.has(b.id)) this.tools.set(b.id, { id: b.id, name: b.name, args: b.arguments, status: "run", started: keep.get(b.id) || 0 });
          it.blocks[i] = { type: "tool", id: b.id };
        }
      });
      this.items.push(it); this.live = it;
    }
    for (const it of this.items) if (it.kind === "assistant") for (const b of it.blocks) if (b?.type === "thinking") { b.started = 0; b.ended = 0; }
    this.bump();
  }

  private assistantFrom(m: any, item?: Extract<Item, { kind: "assistant" }>) {
    const it = item || ({ kind: "assistant", key: key(), blocks: [] } as Extract<Item, { kind: "assistant" }>);
    const prevThinking = it.blocks.filter((b) => b.type === "thinking") as Extract<Block, { type: "thinking" }>[];
    let ti = 0;
    it.blocks = [];
    for (const b of m.content || []) {
      if (b.type === "thinking" && (b.thinking || "").trim()) {
        const prev = prevThinking[ti++];
        it.blocks.push({ type: "thinking", text: b.thinking, started: prev?.started ?? 0, ended: prev?.ended ?? (prev ? Date.now() : 0) });
      } else if (b.type === "text" && b.text) it.blocks.push({ type: "text", text: b.text });
      else if (b.type === "toolCall") {
        if (!this.tools.has(b.id)) this.tools.set(b.id, { id: b.id, name: b.name, args: b.arguments, status: "run", started: Date.now() });
        else this.tools.get(b.id)!.args = b.arguments;
        it.blocks.push({ type: "tool", id: b.id });
      }
    }
    it.error = m.stopReason === "error" ? m.errorMessage || "The model returned an error" : undefined;
    it.aborted = m.stopReason === "aborted";
    return it;
  }

  /** Show the user's message right away; the echo from pi replaces it. */
  addPending(text: string, images: { mime: string; data: string }[]) {
    this.items.push({ kind: "user", key: key(), text, images, pending: true });
    this.bump();
  }
  dropPending() { this.items = this.items.filter((i) => !(i.kind === "user" && i.pending)); this.bump(); }

  addMessage(m: any, live = true) {
    switch (m.role) {
      case "user": {
        const c = m.content;
        let text = textOf(c);
        if (text.startsWith("[pi remote] ")) {
          const n = /"([^"]+)"/.exec(text)?.[1];
          this.items.push({ kind: "note", key: key(), text: n ? `${n} connected, continuing` : "Continuing" });
          break;
        }
        if (text.includes("-notification>")) {
          const { events, rest } = splitNotes(text);
          for (const e of events) this.items.push({ kind: "event", key: key(), ...e });
          if (events.length && !rest) break;
          text = rest;
        }
        const images = Array.isArray(c) ? c.filter((x: any) => x.type === "image").map((x: any) => ({ mime: x.mimeType, data: x.data })) : [];
        // Loop extensions (Ralph and the like) send a long instruction every iteration: show one quiet line instead.
        if (/<!--\s*ralph-prompt:/.test(text)) {
          const it = /iteration\s+(\d+)(?:\s+of\s+(\d+))?/i.exec(text);
          this.items.push({ kind: "note", key: key(), text: it ? `Ralph loop · iteration ${it[1]}${it[2] ? " of " + it[2] : ""}` : "Ralph loop · next iteration" });
          const pend = this.items.findIndex((i) => i.kind === "user" && i.pending);
          if (pend >= 0) this.items.splice(pend, 1);
          break;
        }
        // /skill:name expands to the whole SKILL.md inside <skill> tags: show only which skill was used.
        const skills: string[] = [];
        text = text.replace(/<skill\s+name="([^"]+)"[^>]*>[\s\S]*?<\/skill>\s*/g, (_m: string, n: string) => { skills.push(n); return ""; });
        const item = { kind: "user" as const, key: key(), text: text.replace(/\[Image:[^\]]*\]\s*/g, "").trim(), images, ...(skills.length ? { skills } : {}) };
        const pend = this.items.findIndex((i) => i.kind === "user" && i.pending);
        if (pend >= 0) { item.key = this.items[pend].key; this.items[pend] = item; } else this.items.push(item);
        break;
      }
      case "assistant": this.items.push(this.assistantFrom(m)); break;
      case "toolResult": {
        const t = this.tools.get(m.toolCallId);
        if (t) { t.status = m.isError ? "fail" : "ok"; t.output = textOf(m.content); t.ended ??= t.started; }
        break;
      }
      case "bashExecution": {
        const id = key();
        this.tools.set(id, { id, name: "bash", args: { command: m.command }, status: m.exitCode === 0 ? "ok" : "fail", output: m.output, started: 0, ended: 0 });
        this.items.push({ kind: "assistant", key: key(), blocks: [{ type: "tool", id }] });
        break;
      }
      case "custom": {
        if (m.display === false) break;
        const { events, rest } = splitNotes(textOf(m.content));
        for (const e of events) this.items.push({ kind: "event", key: key(), ...e });
        if (rest) this.items.push({ kind: "assistant", key: key(), blocks: [{ type: "text", text: rest }] });
        break;
      }
      case "branchSummary": case "compactionSummary": this.items.push({ kind: "note", key: key(), text: "Context compacted" }); break;
    }
    if (live) this.bump();
  }

  private ensureLive() {
    if (!this.live) { this.live = { kind: "assistant", key: key(), blocks: [], live: true }; this.items.push(this.live); }
    return this.live;
  }

  /** Returns true when the event changed the conversation. */
  onEvent(e: any): boolean {
    switch (e.type) {
      case "message_start":
        if (e.message?.role === "assistant") { this.live = null; this.ensureLive(); this.bump(); return true; }
        return false;
      case "message_update": {
        const ev = e.assistantMessageEvent || {}; const it = this.ensureLive(); const i = ev.contentIndex ?? it.blocks.length;
        switch (ev.type) {
          case "text_start": it.blocks[i] = { type: "text", text: "" }; break;
          case "text_delta": { const b = it.blocks[i]; if (b?.type === "text") b.text += ev.delta; else it.blocks[i] = { type: "text", text: ev.delta }; break; }
          case "thinking_start": it.blocks[i] = { type: "thinking", text: "", started: Date.now() }; break;
          case "thinking_delta": { const b = it.blocks[i]; if (b?.type === "thinking") b.text += ev.delta; else it.blocks[i] = { type: "thinking", text: ev.delta, started: Date.now() }; break; }
          case "thinking_end": { const b = it.blocks[i]; if (b?.type === "thinking") b.ended = Date.now(); break; }
          case "toolcall_start": this.tools.set(ev.id, { id: ev.id, name: ev.toolName, status: "run", started: Date.now() }); it.blocks[i] = { type: "tool", id: ev.id }; break;
          case "toolcall_end": { const t = ev.toolCall && this.tools.get(ev.toolCall.id); if (t) t.args = ev.toolCall.arguments; break; }
        }
        this.bump(); return true;
      }
      case "message_end": {
        const m = e.message || {};
        if (m.role === "assistant") {
          if (this.live) { const idx = this.items.indexOf(this.live); const it = this.assistantFrom(m, this.live); it.live = false; if (idx < 0) this.items.push(it); this.live = null; }
          else this.addMessage(m, false);
        } else this.addMessage(m, false);
        this.bump(); return true;
      }
      case "tool_execution_start": {
        let t = this.tools.get(e.toolCallId);
        if (!t) { t = { id: e.toolCallId, name: e.toolName, args: e.args, status: "run", started: Date.now() }; this.tools.set(t.id, t); this.ensureLive().blocks.push({ type: "tool", id: t.id }); }
        t.started = Date.now(); t.args ??= e.args; this.bump(); return true;
      }
      case "tool_execution_update": { const t = this.tools.get(e.toolCallId); if (t) { t.output = textOf(e.partialResult?.content); this.bump(); } return true; }
      case "tool_execution_end": {
        const t = this.tools.get(e.toolCallId);
        if (t) { t.status = e.isError ? "fail" : "ok"; t.output = textOf(e.result?.content); t.ended = Date.now(); this.bump(); }
        return true;
      }
      case "agent_settled": case "pi_exit":
        if (this.live) { this.live.live = false; this.live = null; }
        for (const t of this.tools.values()) if (t.status === "run" && e.type === "pi_exit") t.status = "fail";
        this.bump(); return true;
    }
    return false;
  }
}
