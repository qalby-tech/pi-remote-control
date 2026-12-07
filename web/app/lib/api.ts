export class AuthError extends Error {}

/** The chat process this page shows; the server routes commands to it. */
let agent = "";
export const setAgent = (id: string) => { agent = id || ""; };
export const currentAgent = () => agent;

export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const h: Record<string, string> = agent ? { "x-agent": agent } : {};
  const r = await fetch(path, body === undefined ? { cache: "no-store", headers: h } : {
    method: "POST", headers: { ...h, "content-type": "application/json" }, body: JSON.stringify(body),
  });
  if (r.status === 401) throw new AuthError("login required");
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j as T;
}

export async function cmd<T = any>(c: Record<string, unknown>): Promise<T> {
  const r = await api<any>("/api/cmd", c);
  if (r && r.success === false) throw new Error(r.error || `${c.type} failed`);
  return r?.data as T;
}

export async function upload(file: File): Promise<{ path: string; rel: string }> {
  const r = await fetch("/api/upload?name=" + encodeURIComponent(file.name), { method: "POST", body: file, headers: agent ? { "x-agent": agent } : {} });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "Upload failed");
  return j;
}

export const textOf = (c: any): string =>
  typeof c === "string" ? c : (c || []).filter((x: any) => x.type === "text").map((x: any) => x.text).join("\n");

export const short = (s: unknown, n = 140) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? t.slice(0, n) + "…" : t;
};

export function ago(ms: number) {
  const d = (Date.now() - ms) / 1000;
  if (d < 60) return "now";
  if (d < 3600) return Math.round(d / 60) + "m";
  if (d < 86400) return Math.round(d / 3600) + "h";
  if (d < 7 * 86400) return Math.round(d / 86400) + "d";
  return new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function prettyModel(id?: string | null, names?: Map<string, string>) {
  if (!id) return "";
  const n = names?.get(id);
  if (n) return n.replace(/\s*\((local )?NInfer\)/i, "").replace(/^Qwen3\.8 27B.*/i, "Qwen 3.8");
  const m = id.split("/").pop() || id;
  return m.replace(/^gpt-/i, "GPT-").replace(/-(sol|luna|terra|astra)$/i, (_, x) => " " + x[0].toUpperCase() + x.slice(1)).replace(/^qwen3\.8-27b$/i, "Qwen 3.8");
}
