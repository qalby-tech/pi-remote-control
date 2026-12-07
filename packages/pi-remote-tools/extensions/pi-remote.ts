// pi extension: tools that only work inside pi remote (the web/phone front on this workstation).
//   show_files  -> puts images, videos and other files into the chat so the user sees them
//   mcp_search  -> finds MCP servers (pi remote's own list, then the official MCP registry)
//   mcp_request -> asks the user, in the chat, to add one; waits for their answer
// pi remote passes PI_REMOTE_URL, PI_REMOTE_TOKEN and PI_REMOTE_AGENT when it starts pi; without them the tools stay off.
import { type ExtensionAPI, isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const URL_ = process.env.PI_REMOTE_URL;
const TOKEN = process.env.PI_REMOTE_TOKEN;
const AGENT = process.env.PI_REMOTE_AGENT || "";

const text = (t: string, details: Record<string, unknown> = {}) => ({ content: [{ type: "text" as const, text: t }], details });
const resolve = (p: string, cwd?: string) => path.resolve(cwd || process.cwd(), p.replace(/^~(?=[\\/]|$)/, os.homedir()));

async function call(p: string, init: RequestInit = {}, signal?: AbortSignal) {
  const r = await fetch(URL_ + p, { ...init, signal, headers: { "content-type": "application/json", "x-agent-token": TOKEN!, ...(init.headers || {}) } });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `pi remote returned ${r.status}`);
  return j;
}

export default function (pi: ExtensionAPI) {
  if (!URL_ || !TOKEN) return;

  // read on a video, audio or archive pours raw bytes into the context and overflows it: send the agent elsewhere.
  const NO_READ = /\.(mp4|mov|webm|mkv|avi|m4v|wmv|flv|mp3|wav|m4a|ogg|opus|flac|aac|zip|gz|tgz|7z|rar|tar|exe|dll|bin|so|npy|npz|pt|pth|ckpt|safetensors|onnx|gguf|pkl|parquet|sqlite|db)$/i;
  pi.on("tool_call", async (event) => {
    if (!isToolCallEventType("read", event)) return;
    const p = String((event.input as any)?.path || (event.input as any)?.file_path || "");
    if (!NO_READ.test(p)) return;
    return { block: true, reason: `read cannot open ${path.extname(p)} files: their bytes would overflow the context. To let the user see or download it, call show_files. To understand a video use watch_video, for speech use transcribe, and inspect anything else with bash (ffprobe, unzip -l, python).` };
  });

  pi.registerTool({
    name: "show_files",
    label: "Show files",
    promptSnippet: "Show images, videos, audio and other files to the user in the chat",
    promptGuidelines: [
      "Use show_files to show the user any file you produced or found (images, videos, audio, pdf, csv, archives…); the user cannot open paths on the workstation, and read only shows files to you, not to the user.",
      "Videos and audio go to the user with show_files as they are; never try to read them or convert them to GIFs just to display them.",
    ],
    description:
      "Show files to the user in the chat: images and videos appear inline, audio gets a player, any other file (pdf, zip, csv, html, docs…) appears as a download card. " +
      "Use it whenever you made or found something the user should look at — a generated image, a chart, a rendered video, a report, a result file — instead of only naming its path. " +
      "The user cannot see the workstation's disk otherwise.",
    parameters: Type.Object({
      paths: Type.Array(Type.String(), { description: "Files to show, absolute or relative to the working folder", minItems: 1, maxItems: 20 }),
      caption: Type.Optional(Type.String({ description: "One short line shown above the files" })),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const ok: string[] = [], missing: string[] = [];
      for (const p of params.paths) {
        const abs = resolve(p, (ctx as any)?.cwd);
        try { const st = await fs.stat(abs); if (st.isFile()) ok.push(abs); else missing.push(p + " (a folder)"); } catch { missing.push(p); }
      }
      if (!ok.length) throw new Error("Not found: " + missing.join(", "));
      const lines = ["Shown in the chat:", ...ok];
      if (missing.length) lines.push("", "Not found: " + missing.join(", "));
      return text(lines.join("\n"), { files: ok, caption: params.caption || "" });
    },
  });

  pi.registerTool({
    name: "mcp_search",
    label: "Find MCP servers",
    promptSnippet: "Find MCP servers that add tools for a service you cannot reach yet",
    promptGuidelines: ["When a task needs a service or tool you do not have (Jira, a database, a browser, a design tool…), use mcp_search, then mcp_request so the user can add it."],
    description:
      "Search for MCP servers that would give you tools you lack (for a service such as Jira, Postgres, Slack, a browser, a docs source…). " +
      "Returns candidates from pi remote's checked list first, then from the official MCP registry, with an id for mcp_request. " +
      "Prefer the service's own official server (publisher matching the vendor) and hosted servers over local ones.",
    parameters: Type.Object({ query: Type.String({ description: "One or two words: the service or the job, e.g. jira, postgres, figma" }) }),
    async execute(_id, params, signal) {
      const { results } = await call("/api/agent/mcp/search?q=" + encodeURIComponent(params.query), {}, signal);
      if (!results.length) return text(`No MCP servers found for "${params.query}". Try another word.`);
      const rows = results.map((r: any, i: number) => {
        const bits = [r.kind === "hosted" ? "hosted" : "runs locally: " + r.command, r.signIn ? "sign-in" : "", r.needs?.length ? "needs " + r.needs.map((n: any) => n.key).join(", ") : "", r.connected ? "ALREADY CONNECTED" : ""].filter(Boolean).join("; ");
        return `${i + 1}. ${r.name} — id: ${r.id}\n   publisher: ${r.publisher}; ${bits}\n   ${r.description || ""}`;
      });
      return text(rows.join("\n") + "\n\nTo add one, call mcp_request with its id and a short reason. The user approves it in the chat and types any keys themselves; never ask them to paste secrets to you.", { results });
    },
  });

  pi.registerTool({
    name: "mcp_request",
    label: "Ask to add MCP server",
    description:
      "Ask the user to add an MCP server found with mcp_search. A card appears in the chat with Add and Decline; the user signs in or enters keys there. " +
      "This call waits for the answer (up to 15 minutes). If they approve, finish your reply in one short line: the chat reopens with the new tools and you are asked to continue.",
    parameters: Type.Object({
      id: Type.String({ description: "The id from mcp_search" }),
      reason: Type.String({ description: "One sentence for the user: what you need it for" }),
    }),
    async execute(_id, params, signal, onUpdate) {
      const { rid } = await call("/api/agent/mcp/request", { method: "POST", body: JSON.stringify({ agent: AGENT, id: params.id, reason: params.reason }) }, signal);
      const onAbort = () => { call("/api/agent/mcp/cancel", { method: "POST", body: JSON.stringify({ rid }) }).catch(() => {}); };
      signal?.addEventListener("abort", onAbort);
      onUpdate?.(text("Waiting for the user to approve in the chat…"));
      try {
        for (;;) {
          const r = await call("/api/agent/mcp/wait?rid=" + encodeURIComponent(rid), {}, signal);
          if (r.message) return text(r.message, { status: r.status, name: r.name });
          if (r.status === "signin") onUpdate?.(text("The user is signing in…"));
          else if (r.status === "adding") onUpdate?.(text("Adding…"));
        }
      } finally { signal?.removeEventListener("abort", onAbort); }
    },
  });
}
