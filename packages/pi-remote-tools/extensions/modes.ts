// pi extension: Auto / Ask / Plan modes, controlled from pi-remote.
//   auto — everything runs.
//   ask  — reading is free; anything that changes files or runs commands asks first (Allow / Allow all in this chat / Deny).
//   plan — read-only; the agent investigates and writes a plan, nothing is changed.
// The mode lives in ~/.pi-remote/modes.json ({ default, current, sessions: { <sessionFile>: mode } }), written by the
// pi-remote server, and is read on every tool call, so switching needs no restart. Subagents run without a UI
// (ctx.hasUI is false): in ask and plan they may only read, and they follow the mode of the chat that is open.
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Mode = "auto" | "ask" | "plan";
const FILE = path.join(os.homedir(), ".pi-remote", "modes.json");
const READ_ONLY = new Set(["read", "grep", "find", "ls", "transcribe", "watch_video", "web_search", "web_fetch", "fetch", "todo", "memory_search"]);
const CHANGING = /^(bash|edit|write|multi_?edit|apply_?patch)$|bash|shell|exec|write|edit|delete|remove|move|rename|background|bg_run/i;

function readModes(): { default?: Mode; current?: Mode; sessions?: Record<string, Mode> } {
  try { return JSON.parse(fs.readFileSync(FILE, "utf8")); } catch { return {}; }
}
const norm = (p?: string) => (p ? path.resolve(p).toLowerCase() : "");
function modeFor(ctx: any): Mode {
  const m = readModes();
  if (!ctx.hasUI) return m.current || m.default || "auto"; // subagent: follow the open chat
  const file = norm(ctx.sessionManager?.getSessionFile?.());
  for (const [k, v] of Object.entries(m.sessions || {})) if (norm(k) === file) return v;
  return m.default || "auto";
}
function isSubagentTool(name: string) { return /^subagent_|^delegate_|spawn_agent/i.test(name); }
let toolHints: (name: string) => any = () => undefined;
function changes(name: string) {
  if (/^(list_mcp_resources|list_mcp_resource_templates|read_mcp_resource|tool_search|codemode)$/.test(name)) return false; // codemode's own calls are checked one by one
  if (name.startsWith("mcp__")) return toolHints(name)?.readOnlyHint !== true; // MCP: only tools the server marks read-only are free
  return !READ_ONLY.has(name) && !isSubagentTool(name) && CHANGING.test(name);
}

function describe(name: string, input: any): string {
  if (!input) return name;
  if (input.command) return String(input.command);
  const p = input.path || input.file_path || "";
  if (name === "write") return `${p}\n\n${String(input.content ?? "").slice(0, 1500)}`;
  if (name === "edit") {
    const edits = Array.isArray(input.edits) ? input.edits : [input];
    return [p, ...edits.slice(0, 4).map((e: any) => `- ${String(e.oldText ?? e.old_string ?? e.old_str ?? "").slice(0, 400)}\n+ ${String(e.newText ?? e.new_string ?? e.new_str ?? "").slice(0, 400)}`)].join("\n\n");
  }
  return JSON.stringify(input, null, 2).slice(0, 1500);
}
const VERB: Record<string, string> = { bash: "Run command?", edit: "Edit file?", write: "Write file?" };

export default function (pi: ExtensionAPI) {
  toolHints = (name) => { try { return (pi as any).getAllTools().find((t: any) => t.name === name)?.annotations; } catch { return undefined; } };
  const allowAll = new Set<string>(); // sessions where "Allow all in this chat" was chosen (until pi restarts)

  pi.on("before_agent_start", async (event: any, ctx: any) => {
    const mode = modeFor(ctx);
    if (mode === "plan") {
      return { systemPrompt: event.systemPrompt + "\n\n<plan_mode>\nPLAN MODE is on. You may only read and search (read, grep, find, ls, read-only subagents). Do not edit or write files and do not run shell commands: those calls are blocked. Investigate what you need, then reply with a short numbered plan: the steps, the files involved, and how you will check the result. Stop after the plan; the user will approve it and switch modes before anything runs.\n</plan_mode>" };
    }
    if (mode === "ask") {
      return { systemPrompt: event.systemPrompt + "\n\n<ask_mode>\nThe user approves each command and file change. Prefer fewer, well-batched commands. If a call is denied, do not retry it; ask what to do instead.\n</ask_mode>" };
    }
  });

  pi.on("tool_call", async (event: any, ctx: any) => {
    const name = String(event.toolName || "");
    if (!changes(name)) return;
    const mode = modeFor(ctx);
    if (mode === "auto") return;
    if (mode === "plan") return { block: true, reason: `Plan mode: ${name} is disabled. Only read and search, then present the plan.` };
    // ask
    if (!ctx.hasUI) return { block: true, reason: `Ask mode: subagents may only read. Report what should change; the main agent will ask the user.` };
    const key = norm(ctx.sessionManager?.getSessionFile?.());
    if (allowAll.has(key)) return;
    const title = `${VERB[name] || `Use ${name}?`}\n${describe(name, event.input)}`;
    const choice = await ctx.ui.select(title, ["Allow", "Allow all in this chat", "Deny"]);
    if (choice === "Allow") return;
    if (choice === "Allow all in this chat") { allowAll.add(key); return; }
    return { block: true, reason: "The user denied this. Do not retry it; ask what to do instead." };
  });
}
