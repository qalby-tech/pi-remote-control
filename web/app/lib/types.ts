export type Tool = {
  id: string; name: string; args?: any; status: "run" | "ok" | "fail";
  output?: string; started: number; ended?: number;
};
export type Block =
  | { type: "thinking"; text: string; started: number; ended?: number }
  | { type: "text"; text: string }
  | { type: "tool"; id: string };
export type Item =
  | { kind: "user"; key: string; text: string; images: { mime: string; data: string }[]; pending?: boolean; skills?: string[] }
  | { kind: "assistant"; key: string; blocks: Block[]; error?: string; aborted?: boolean; live?: boolean }
  | { kind: "note"; key: string; text: string }
  | { kind: "event"; key: string; name: string; status: string; detail?: string; ok: boolean };

export type Model = { id: string; name: string; provider: string; local: boolean; image: boolean; up?: boolean };
export type Agents = { main: string | null; current: string | null; subagents: Record<string, string | null>; models: Model[] };
export type Session = { file: string; cwd: string; title: string; mtime: number; kind: "chat" | "project"; running?: boolean; terminal?: boolean };
/** A pi running in a terminal on the computer, connected live (pi-remote-tools/extensions/bridge.ts). */
export type TerminalChat = { id: string; file: string | null; cwd: string; kind: "chat" | "project"; name: string; running: boolean };
export type Project = { name: string; path: string; chats: number };
export type Sidebar = { projects: Project[]; chats: Session[]; sessions: Session[]; terminal?: TerminalChat[] };
export type McpServer = {
  name: string; title: string; enabled: boolean; remote: boolean; target: string; exposure: string;
  state: "connected" | "needs-auth" | "failed" | "disabled" | "checking" | "unknown" | string;
  tools: string[]; error: string | null; catalog: string | null; token: boolean; signing: boolean;
};
export type McpCatalogItem = { id: string; name: string; desc: string; auth: "oauth" | "token" | "none" | "local"; target: string; tokenLabel?: string; added: boolean };
export type McpView = { servers: McpServer[]; errors: string[]; checking: boolean; checkedAt: number; catalog: McpCatalogItem[]; logins: { name: string; authUrl: string; port: number }[] };

export type Provider = {
  id: string; name: string; configured: boolean; source: string | null; label: string | null; local: boolean; models: number; custom?: boolean;
  oauth: { name: string; label: string | null; subscription: boolean } | null;
  apiKey: { name: string; canLogin: boolean } | null;
};
export type LoginEvent =
  | { type: "info"; message: string; links?: { url: string; label?: string }[] }
  | { type: "auth_url"; url: string; instructions?: string }
  | { type: "device_code"; userCode: string; verificationUri: string }
  | { type: "progress"; message: string };
export type LoginPrompt =
  | { type: "text" | "secret" | "manual_code"; message: string; placeholder?: string }
  | { type: "select"; message: string; options: { id: string; label: string; description?: string }[] };
export type ProviderLogin = { lid: string; provider: string; method: "oauth" | "api_key"; status: "starting" | "waiting" | "prompt" | "done" | "error" | "cancelled"; prompt: LoginPrompt | null; events: LoginEvent[]; error: string | null };
export type ProvidersView = { at: number; providers: Provider[]; logins: ProviderLogin[] };
export type SttView = { configured: boolean; name?: string; endpoint?: string | null; provider?: string | null; model?: string | null; language?: string | null; hasKey?: boolean; ok?: boolean | null; error?: string | null };
export type PushView = { fcm: boolean; keyFile: string; devices: { platform: string; name: string; seen: number; id: string }[] };
export type PreviewView = { id: string; title: string; url: string; root: string; entry: string; agent?: string };
