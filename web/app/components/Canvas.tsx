"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PreviewView } from "@/lib/types";
import { isApp } from "./McpSheet";
import { Close } from "./Icons";

// The canvas panel: a live page the agent made (preview tool), beside the chat.
// The page runs sandboxed on its own address; the panel reloads it when its files change.
type Device = "fit" | "desktop" | "tablet" | "phone";
const SIZES: Record<Exclude<Device, "fit">, [number, number]> = { desktop: [1440, 900], tablet: [820, 1180], phone: [390, 844] };
const LABEL: Record<Device, string> = { fit: "Fit", desktop: "Desktop", tablet: "Tablet", phone: "Phone" };

export default function Canvas({ preview, reloadKey, onReload, onClose }: { preview: PreviewView; reloadKey: number; onReload: () => void; onClose: () => void }) {
  const [device, setDevice] = useState<Device>(() => { try { return (localStorage.getItem("pr-canvas-device") as Device) || "fit"; } catch { return "fit"; } });
  const stage = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stage.current; if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el); setBox({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.querySelector(".modal")) onClose(); }; addEventListener("keydown", k); return () => removeEventListener("keydown", k); }, [onClose]);
  const pick = (d: Device) => { setDevice(d); try { localStorage.setItem("pr-canvas-device", d); } catch {} };

  // A device frame keeps its real size in CSS pixels and is scaled down to fit the panel.
  let frame: React.CSSProperties = { width: "100%", height: "100%" };
  let note = "";
  if (device !== "fit" && box.w) {
    const [w, h] = SIZES[device];
    const pad = 24;
    const scale = Math.min(1, (box.w - pad * 2) / w);
    const height = device === "desktop" ? (box.h - pad * 2) / scale : Math.min(h, (box.h - pad * 2) / scale);
    frame = { width: w, height, transform: `scale(${scale})`, transformOrigin: "top center" };
    note = `${w}×${Math.round(device === "desktop" ? h : h)}${scale < 1 ? ` · ${Math.round(scale * 100)}%` : ""}`;
  }
  const src = `${preview.url}${preview.url.includes("?") ? "&" : "?"}v=${reloadKey}`;

  return (
    <section className="canvas" aria-label={"Canvas: " + preview.title}>
      <div className="canvas-h">
        <div className="canvas-t"><b className="ell">{preview.title}</b><span className="muted small ell" title={preview.entry}>{preview.entry}{note && ` · ${note}`}</span></div>
        <div className="canvas-dev" role="radiogroup" aria-label="Device">
          {(Object.keys(LABEL) as Device[]).map((d) => <button key={d} role="radio" aria-checked={device === d} className={device === d ? "on" : ""} onClick={() => pick(d)}>{LABEL[d]}</button>)}
        </div>
        <button className="btn btn-sm" onClick={onReload}>Reload</button>
        <a className="btn btn-sm" href={preview.url} target={isApp() ? undefined : "_blank"} rel="noreferrer">Open</a>
        <button className="ibtn" aria-label="Close canvas" onClick={onClose}><Close /></button>
      </div>
      <div className={"canvas-stage" + (device === "fit" ? " fit" : "")} ref={stage}>
        <div className="canvas-frame" style={frame}>
          <iframe key={reloadKey} src={src} title={preview.title} sandbox="allow-scripts allow-forms allow-popups allow-modals allow-downloads" referrerPolicy="no-referrer" />
        </div>
      </div>
    </section>
  );
}
