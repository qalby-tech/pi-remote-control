// pi-transcribe: speech to text for pi.
//
// Gives the agent a `transcribe` tool for audio and video files, and shows the engine in pi's status line.
// The engine is any OpenAI-compatible /audio/transcriptions endpoint, set in ~/.pi/agent/transcribe.json:
//
//   Your own server (whisper.cpp, faster-whisper-server, GigaAM, …):
//     { "name": "Whisper", "endpoint": "http://127.0.0.1:8091/v1/audio/transcriptions" }
//   A provider you already use in pi (the key comes from pi's own login or environment):
//     { "provider": "groq", "model": "whisper-large-v3-turbo" }
//     { "provider": "openai", "model": "gpt-4o-mini-transcribe" }
//
// Optional fields: "apiKey", "model", "language" (ISO code), "baseUrl" (for a provider pi does not know).
// pi remote reads the same file for its microphone button, so one setting covers the agent and the app.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export type TranscribeConfig = {
  name?: string; endpoint?: string; provider?: string; baseUrl?: string; apiKey?: string; model?: string; language?: string;
};

const agentDir = () => process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
export const configFile = () => path.join(agentDir(), "transcribe.json");

// Providers whose speech endpoint lives under their usual OpenAI-compatible base URL.
const BASES: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  groq: "https://api.groq.com/openai/v1",
  fireworks: "https://audio-prod.us-virginia-1.direct.fireworks.ai/v1",
  together: "https://api.together.xyz/v1",
  mistral: "https://api.mistral.ai/v1",
};
const DEFAULT_MODEL: Record<string, string> = { openai: "gpt-4o-mini-transcribe", groq: "whisper-large-v3-turbo", fireworks: "whisper-v3-turbo", together: "openai/whisper-large-v3", mistral: "voxtral-mini-latest" };

async function readConfig(): Promise<TranscribeConfig | null> {
  try { return JSON.parse(await fs.readFile(configFile(), "utf8")); } catch { return null; }
}

type Target = { url: string; headers: Record<string, string>; model?: string; name: string };

async function target(cfg: TranscribeConfig, ctx?: ExtensionContext): Promise<Target> {
  if (cfg.endpoint) {
    return { url: cfg.endpoint, headers: cfg.apiKey ? { authorization: "Bearer " + cfg.apiKey } : {}, model: cfg.model, name: cfg.name || new URL(cfg.endpoint).host };
  }
  if (!cfg.provider) throw new Error(`Transcription is not set up. Add an "endpoint" or a "provider" to ${configFile()}.`);
  let key = cfg.apiKey, base = cfg.baseUrl;
  const auth: any = await (ctx?.modelRegistry as any)?.getProviderAuth?.(cfg.provider).catch(() => undefined);
  if (auth?.auth) { key ||= auth.auth.apiKey; if (!base && auth.auth.baseUrl) base = auth.auth.baseUrl; }
  base ||= BASES[cfg.provider];
  if (!base) throw new Error(`No speech endpoint known for provider "${cfg.provider}". Set "baseUrl" in ${configFile()}.`);
  if (!key) throw new Error(`Not signed in to ${cfg.provider}. Sign in to it in pi (/login), or set "apiKey" in ${configFile()}.`);
  return { url: base.replace(/\/+$/, "") + "/audio/transcriptions", headers: { authorization: "Bearer " + key }, model: cfg.model || DEFAULT_MODEL[cfg.provider], name: cfg.name || cfg.provider };
}

export async function transcribeBytes(data: Uint8Array, filename: string, cfg: TranscribeConfig, opts: { language?: string; signal?: AbortSignal; ctx?: ExtensionContext } = {}) {
  const t = await target(cfg, opts.ctx);
  const fd = new FormData();
  fd.append("file", new Blob([data]), filename);
  if (t.model) fd.append("model", t.model);
  const lang = opts.language || cfg.language;
  if (lang) fd.append("language", lang);
  fd.append("response_format", "json");
  const r = await fetch(t.url, { method: "POST", body: fd, headers: t.headers, signal: opts.signal });
  const raw = await r.text();
  if (!r.ok) throw new Error(`${t.name} returned ${r.status}: ${raw.slice(0, 300)}`);
  try { return String(JSON.parse(raw).text ?? "").trim(); } catch { return raw.trim(); }
}

export default function (pi: ExtensionAPI) {
  pi.on("session_start", async (_e, ctx) => {
    const cfg = await readConfig();
    if (!cfg || (!cfg.endpoint && !cfg.provider)) { ctx.ui.setStatus("transcribe", undefined); return; }
    let label = "🎙 " + (cfg.name || cfg.provider || "transcribe");
    if (cfg.endpoint) {
      // Local servers usually answer /health; a missing route still proves the server is up.
      try { await fetch(new URL("/health", cfg.endpoint), { signal: AbortSignal.timeout(1500) }); } catch { label += " (offline)"; }
    }
    ctx.ui.setStatus("transcribe", label);
  });

  pi.registerTool({
    name: "transcribe",
    label: "Transcribe",
    promptSnippet: "Transcribe speech from audio and video files",
    promptGuidelines: ["Use transcribe when the user gives you an audio file, a voice message or a video whose speech matters."],
    description: "Transcribe speech from a local audio or video file (mp3, wav, m4a, ogg, opus, webm, mp4, mkv…). Returns plain text.",
    parameters: Type.Object({
      path: Type.String({ description: "Path to the file, absolute or relative to the working folder" }),
      language: Type.Optional(Type.String({ description: "ISO code such as en or ru; omit to use the configured default or auto-detect" })),
    }),
    async execute(_id, params, signal, onUpdate, ctx) {
      const cfg = await readConfig();
      if (!cfg) throw new Error(`Transcription is not set up: create ${configFile()} (see the pi-transcribe README).`);
      const file = path.resolve((ctx as any)?.cwd || process.cwd(), params.path.replace(/^~(?=[\\/]|$)/, os.homedir()));
      const data = await fs.readFile(file);
      onUpdate?.({ content: [{ type: "text", text: `Transcribing ${path.basename(file)}…` }], details: {} });
      const text = await transcribeBytes(data, path.basename(file), cfg, { language: params.language, signal, ctx: ctx as ExtensionContext });
      return { content: [{ type: "text", text: text || "(no speech found)" }], details: { file, chars: text.length } };
    },
  });
}
