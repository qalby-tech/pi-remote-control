// pi extension: names a chat after what it is about, once the first reply is done.
// Uses the chat's own model with thinking off, after the agent has settled, so it never competes with the reply.
// A name set by hand (/name, pi remote's rename) is never replaced.
import { type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const PROMPT =
  "Write a title for this chat: 2 to 6 words that say what it is about, like a good email subject. " +
  "Use the language the user wrote in. Sentence case, no quotes, no trailing period, no emoji, no words like 'chat' or 'request'. " +
  "Reply with the title only.";

const textOf = (c: any): string =>
  typeof c === "string" ? c : Array.isArray(c) ? c.filter((x: any) => x?.type === "text").map((x: any) => x.text).join(" ") : "";

function tidy(raw: string): string {
  let t = raw.replace(/<think>[\s\S]*?<\/think>/gi, "").split("\n").map((l) => l.trim()).filter(Boolean)[0] || "";
  t = t.replace(/^(title|название)\s*[:\-–]\s*/i, "").replace(/^["'«“`*#\s]+|["'»”`*\s.]+$/g, "").replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 60).replace(/\s+\S*$/, "") : t;
}

export default function (pi: ExtensionAPI) {
  let working = false, done = false;

  pi.on("agent_settled", async (_event, ctx: any) => {
    if (working || done) return;
    if (pi.getSessionName()) { done = true; return; }
    const msgs = (ctx.sessionManager.getBranch?.() || ctx.sessionManager.getEntries?.() || [])
      .filter((e: any) => e?.type === "message").map((e: any) => e.message);
    const user = msgs.find((m: any) => m?.role === "user");
    const first = textOf(user?.content).replace(/\[Image:[^\]]*\]/g, "").replace(/Attached files:[\s\S]*$/, "").trim();
    if (!first || !ctx.model) return;
    const reply = msgs.filter((m: any) => m?.role === "assistant").map((m: any) => textOf(m.content)).join("\n").trim();
    working = true;
    try {
      const stream = ctx.modelRegistry.streamSimple(ctx.model, {
        systemPrompt: PROMPT,
        messages: [{ role: "user", timestamp: Date.now(), content:
          `User's first message:\n${first.slice(0, 1500)}\n\nStart of the assistant's answer:\n${reply.slice(0, 800) || "(none yet)"}` }],
      }, { reasoning: "off", maxTokens: 60, temperature: 0.2 });
      const res: any = await stream.result();
      const title = tidy(textOf(res?.content));
      if (title.length >= 3 && !pi.getSessionName()) { pi.setSessionName(title); done = true; }
    } catch {
      // Leave the chat unnamed; the next settled reply tries again.
    } finally { working = false; }
  });
}
