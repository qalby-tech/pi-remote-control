// Native push for the pi remote apps.
// Android: Firebase Cloud Messaging (HTTP v1), sent with a service account key that stays on this server.
// Desktop apps (Windows, Linux) get the same notice over the event stream and show it themselves.
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export function createPush({ dataDir, keyFile, log }) {
  const DEVICES = path.join(dataDir, "push-devices.json");
  let devices = [];
  try { devices = JSON.parse(fs.readFileSync(DEVICES, "utf8")); } catch {}
  const save = () => fsp.writeFile(DEVICES, JSON.stringify(devices, null, 2)).catch((e) => log("push: save failed", e.message));

  let key = null, keyMtime = 0;
  function serviceAccount() {
    try {
      const st = fs.statSync(keyFile);
      if (st.mtimeMs !== keyMtime) { key = JSON.parse(fs.readFileSync(keyFile, "utf8")); keyMtime = st.mtimeMs; }
      return key?.client_email && key?.private_key && key?.project_id ? key : null;
    } catch { key = null; keyMtime = 0; return null; }
  }

  let access = { token: "", exp: 0 };
  async function accessToken(sa) {
    if (access.token && Date.now() < access.exp - 60e3) return access.token;
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
    const unsigned = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud, iat: now, exp: now + 3600 });
    const jwt = unsigned + "." + crypto.sign("RSA-SHA256", Buffer.from(unsigned), sa.private_key).toString("base64url");
    const r = await fetch(aud, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }), signal: AbortSignal.timeout(15000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) throw new Error("FCM sign-in failed: " + (j.error_description || j.error || r.status));
    access = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
    return access.token;
  }

  function register({ token, platform, name }) {
    if (typeof token !== "string" || token.length < 20 || token.length > 4096) throw new Error("bad token");
    const d = devices.find((x) => x.token === token);
    if (d) Object.assign(d, { platform: platform || d.platform, name: name || d.name, seen: Date.now() });
    else devices.push({ token, platform: String(platform || "android"), name: String(name || "").slice(0, 80), added: Date.now(), seen: Date.now() });
    save();
  }
  function unregister(token) { const n = devices.length; devices = devices.filter((d) => d.token !== token); if (devices.length !== n) save(); }

  function status() {
    return { fcm: !!serviceAccount(), keyFile, devices: devices.map((d) => ({ platform: d.platform, name: d.name, seen: d.seen, id: d.token.slice(-8) })) };
  }

  // Data-only, high-priority messages: the app builds the notification itself, so tapping it opens the right chat.
  async function send({ title, body, file, kind }) {
    const sa = serviceAccount(); if (!sa || !devices.length) return { sent: 0 };
    let token; try { token = await accessToken(sa); } catch (e) { log("push:", e.message); return { sent: 0, error: e.message }; }
    const url = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
    let sent = 0; const dead = [];
    await Promise.all(devices.filter((d) => d.platform === "android").map(async (d) => {
      const message = { token: d.token, data: { title: String(title || "pi").slice(0, 120), body: String(body || "").slice(0, 400), file: String(file || ""), kind: String(kind || "done") },
        android: { priority: "HIGH", ttl: "86400s", collapse_key: String(file || "pi").slice(-60) } };
      try {
        const r = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify({ message }), signal: AbortSignal.timeout(15000) });
        if (r.ok) { sent++; return; }
        const j = await r.json().catch(() => ({}));
        const code = JSON.stringify(j.error?.details || []) + (j.error?.status || "");
        if (r.status === 404 || /UNREGISTERED|INVALID_ARGUMENT/.test(code)) dead.push(d.token);
        log("push: FCM", r.status, j.error?.message || "");
      } catch (e) { log("push: FCM", e.message); }
    }));
    if (dead.length) { devices = devices.filter((d) => !dead.includes(d.token)); save(); }
    return { sent };
  }

  return { register, unregister, status, send };
}
