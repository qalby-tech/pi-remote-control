// pi extension: model providers for pi remote, straight from pi.
//
// pi remote has no list of providers of its own. This extension tells it what pi knows: every provider
// pi has (built in, from models.json, or registered by other extensions), whether it is signed in,
// and how you can sign in. Sign-in runs through pi's own login flows, so credentials land in pi's
// auth.json exactly as with /login; pi remote only relays the prompts (a link to open, a code, a key
// to paste) to the person on the phone or in the browser.
//
// Like the other pi remote tools, this switches on only when pi runs under pi remote.
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const URL_ = process.env.PI_REMOTE_URL;
const TOKEN = process.env.PI_REMOTE_TOKEN;

async function call(p: string, body?: unknown, signal?: AbortSignal) {
  const r = await fetch(URL_ + p, {
    method: body === undefined ? "GET" : "POST", signal,
    headers: { "content-type": "application/json", "x-agent-token": TOKEN! },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `pi remote returned ${r.status}`);
  return j;
}

type Reg = ExtensionContext["modelRegistry"] & Record<string, any>;

function catalog(reg: Reg) {
  // Every provider pi knows: those with models in its catalog (built in and models.json) plus those registered by extensions.
  const all = reg.getAll();
  const extra: any[] = [];
  for (const t of ["image", "classifier"]) { try { extra.push(...(reg.getModelsOfType?.(t) || [])); } catch {} }
  const ids = [...new Set<string>([
    ...all.map((m: any) => m.provider),
    ...extra.map((m: any) => m.provider),
    ...(typeof reg.getRegisteredProviderIds === "function" ? reg.getRegisteredProviderIds() : []),
  ].filter(Boolean))];
  return ids.map((id: string) => {
    const p = reg.getProvider?.(id) as any;
    const auth = p?.auth || {};
    let status: any = {};
    try { status = reg.getProviderAuthStatus(id) || {}; } catch {}
    const models = all.filter((m: any) => m.provider === id);
    return {
      id,
      name: (() => { try { return reg.getProviderDisplayName(id); } catch { return id; } })(),
      configured: !!status.configured,
      source: status.source || null,
      label: status.label || null,
      oauth: auth.oauth ? { name: auth.oauth.name, label: auth.oauth.loginLabel || null, subscription: !!auth.oauth.isSubscription } : null,
      apiKey: auth.apiKey ? { name: auth.apiKey.name, canLogin: typeof auth.apiKey.login === "function" } : null,
      local: models.some((m: any) => /^https?:\/\/(127\.|localhost|\[::1\])/.test(m.baseUrl || "")),
      models: models.length,
    };
  });
}

async function report(ctx: ExtensionContext) {
  try { await call("/api/agent/providers", { providers: catalog(ctx.modelRegistry as Reg) }); } catch {}
}

function authFile() {
  const dir = process.env.PI_CODING_AGENT_DIR || path.join(os.homedir(), ".pi", "agent");
  return path.join(dir, "auth.json");
}

// Fallback for a pi without runtime.login: run the provider's own flow and store what it returns.
async function loginDirect(reg: Reg, id: string, type: "oauth" | "api_key", interaction: any) {
  const auth = (reg.getProvider?.(id) as any)?.auth;
  const flow = type === "oauth" ? auth?.oauth : auth?.apiKey;
  if (!flow?.login) throw new Error(`${id} has no ${type === "oauth" ? "account sign-in" : "API key"} login`);
  const cred = await flow.login(interaction, { agentName: "pi" });
  const file = authFile();
  let data: Record<string, unknown> = {};
  try { data = JSON.parse(await fs.readFile(file, "utf8")); } catch {}
  data[id] = type === "oauth" ? { ...cred, type: "oauth" } : { ...cred, type: "api_key" };
  const tmp = file + ".tmp-" + process.pid;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  await fs.rename(tmp, file);
}

export default function (pi: ExtensionAPI) {
  if (!URL_ || !TOKEN) return;

  pi.on("session_start", async (_e, ctx) => { await report(ctx); });

  pi.registerCommand("remote-providers", {
    description: "pi remote: send the list of model providers to the app",
    handler: async (_args, ctx) => { await (ctx.modelRegistry as Reg).refresh?.().catch(() => {}); await report(ctx); },
  });

  // /remote-login <provider> <oauth|api_key> <login id> — started by pi remote, never typed by a person.
  pi.registerCommand("remote-login", {
    description: "pi remote: sign in to a model provider from the app",
    handler: async (args, ctx) => {
      const [id, type, lid] = String(args || "").trim().split(/\s+/);
      if (!id || !lid || (type !== "oauth" && type !== "api_key")) return;
      const reg = ctx.modelRegistry as Reg;
      const ac = new AbortController();
      const step = (s: unknown) => call("/api/agent/login/step", { lid, ...(s as object) }).catch(() => {});
      const interaction = {
        signal: ac.signal,
        notify(event: any) { step({ kind: "event", event }); },
        async prompt(p: any) {
          const { signal: _s, ...prompt } = p || {};
          await step({ kind: "prompt", prompt });
          // Wait for the person's answer; a callback (or cancel) may settle the prompt first.
          for (;;) {
            if (ac.signal.aborted || p?.signal?.aborted) throw new Error("cancelled");
            const r = await call(`/api/agent/login/answer?lid=${encodeURIComponent(lid)}`, undefined, p?.signal).catch((e) => {
              if (p?.signal?.aborted) throw new Error("cancelled");
              throw e;
            });
            if (r.cancelled) { ac.abort(); throw new Error("Sign-in cancelled"); }
            if (typeof r.value === "string") return r.value;
          }
        },
      };
      try {
        const runtime = reg.runtime;
        if (runtime && typeof runtime.login === "function") await runtime.login(id, type, interaction, { agentName: "pi" });
        else await loginDirect(reg, id, type, interaction);
        await reg.refresh?.().catch(() => {});
        await step({ kind: "done" });
        await report(ctx);
      } catch (e: any) {
        await step({ kind: "error", message: e?.message || String(e) });
      }
    },
  });

  pi.registerCommand("remote-logout", {
    description: "pi remote: sign out of a model provider",
    handler: async (args, ctx) => {
      const id = String(args || "").trim(); if (!id) return;
      const reg = ctx.modelRegistry as Reg;
      try {
        if (typeof reg.runtime?.logout === "function") await reg.runtime.logout(id);
        else {
          const file = authFile(); const data = JSON.parse(await fs.readFile(file, "utf8").catch(() => "{}"));
          delete data[id]; await fs.writeFile(file, JSON.stringify(data, null, 2), { mode: 0o600 });
        }
        await reg.refresh?.().catch(() => {});
      } finally { await report(ctx); }
    },
  });
}
