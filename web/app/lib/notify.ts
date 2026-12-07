// Notifications when a chat finishes or needs an answer.
// - Android app: native FCM push; this page only hands the device token to the server.
// - Desktop app (Tauri, Windows/Linux): the page shows a system notification through the notification plugin.
// - Plain browser: the Web Notifications API while the tab is open.
// The page also tells the server which chat it shows, so a chat you are looking at does not ping you.
import { api } from "./api";

declare global {
  interface Window {
    __TAURI_INTERNALS__?: { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
    PiNative?: { pushToken(): string; platform(): string; deviceName?(): string };
  }
}

export type Notice = { kind: string; title: string; body: string; file?: string | null };

export const platform = (): "android" | "desktop" | "browser" =>
  typeof window === "undefined" ? "browser" : window.PiNative ? "android" : window.__TAURI_INTERNALS__ ? "desktop" : "browser";

const cid = Math.random().toString(36).slice(2, 12);
let started = false;
let file: string | null = null;
let last = "";
function report(force = false) {
  const visible = document.visibilityState === "visible" && document.hasFocus();
  const key = `${file}|${visible}`;
  if (!force && key === last) return;
  last = key;
  api("/api/presence", { cid, file, visible }).catch(() => {});
}
export function setPresenceFile(f: string | null | undefined) { file = f || null; if (started) report(); }

export function startPresence() {
  if (started || typeof window === "undefined") return; started = true;
  const r = () => report();
  document.addEventListener("visibilitychange", r);
  addEventListener("focus", r); addEventListener("blur", r);
  addEventListener("pagehide", () => navigator.sendBeacon?.("/api/presence", new Blob([JSON.stringify({ cid, visible: null })], { type: "application/json" })));
  setInterval(() => report(true), 30000);
  report(true);
  registerDevice();
}

// Android: the app gets its FCM token from Firebase and exposes it here; it may arrive a little later.
let sentToken = "";
export function registerDevice() {
  const n = window.PiNative; if (!n) return;
  const send = (token: string) => {
    if (!token || token === sentToken) return;
    sentToken = token;
    api("/api/push/register", { token, platform: n.platform?.() || "android", name: n.deviceName?.() || "" }).catch(() => { sentToken = ""; });
  };
  try { send(n.pushToken()); } catch {}
  addEventListener("pi-push-token", (e: Event) => send((e as CustomEvent).detail));
}

// Show a notice for an event from another chat, or from this one when the window is not in front.
export async function showNotice(n: Notice, onOpen: (file: string) => void) {
  const p = platform();
  if (p === "android") return; // FCM already shows it, even with the app closed
  const front = document.visibilityState === "visible" && document.hasFocus();
  if (front && (!n.file || n.file === file) && n.kind !== "test") return;
  if (p === "desktop") {
    try { await window.__TAURI_INTERNALS__!.invoke("plugin:notification|notify", { options: { title: n.title, body: n.body } }); } catch (e) { console.warn("notify", e); }
    return;
  }
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  const note = new Notification(n.title, { body: n.body, tag: n.file || n.kind, icon: "/icon-192.png" });
  note.onclick = () => { focus(); if (n.file) onOpen(n.file); note.close(); };
}

export async function askBrowserPermission(): Promise<NotificationPermission | "native"> {
  if (platform() !== "browser") return "native";
  if (!("Notification" in window)) return "denied";
  return Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
}
