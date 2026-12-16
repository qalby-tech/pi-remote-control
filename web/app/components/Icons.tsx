type P = { size?: number; className?: string };
const S = ({ size = 18, className, children, sw = 1.7 }: P & { children: React.ReactNode; sw?: number }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>{children}</svg>
);
export const Plus = (p: P) => <S {...p} sw={1.8}><path d="M9 3.5v11M3.5 9h11" /></S>;
export const Folder = (p: P) => <S {...p} sw={1.5}><path d="M2 5.2v8.3h14V6.2H9L7.4 4.5H2.7a.7.7 0 0 0-.7.7z" /></S>;
export const Chat = (p: P) => <S {...p} sw={1.5}><path d="M3 4.5h12v7.5H8l-3.5 2.5V12H3z" /></S>;
export const Menu = (p: P) => <S {...p}><path d="M3 5h12M3 9h12M3 13h8" /></S>;
export const Close = (p: P) => <S {...p} sw={1.8}><path d="M4 4l10 10M14 4L4 14" /></S>;
export const Clip = (p: P) => <S {...p} sw={1.6}><path d="M14.5 8.5l-5.6 5.6a3.5 3.5 0 0 1-5-5l6-6a2.3 2.3 0 0 1 3.3 3.3l-6 6a1.2 1.2 0 0 1-1.6-1.7l5.5-5.5" /></S>;
export const Mic = (p: P) => <S {...p}><rect x="6" y="2" width="6" height="9" rx="3" /><path d="M3.5 8.5a5.5 5.5 0 0 0 11 0M9 14v2.5" /></S>;
export const Up = (p: P) => <S {...p} sw={1.9}><path d="M9 15V3M4 8l5-5 5 5" /></S>;
export const Stop = (p: P) => <svg width={p.size || 14} height={p.size || 14} viewBox="0 0 14 14" aria-hidden="true"><rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" /></svg>;
export const Chevron = (p: P & { open?: boolean }) => <S {...p} sw={1.6}><path d={p.open ? "M5 7l4 4 4-4" : "M7 5l4 4-4 4"} /></S>;
export const Down = (p: P) => <S {...p} sw={1.6}><path d="M5 7l4 4 4-4" /></S>;
export const Arrow = (p: P) => <svg width={26} height={10} viewBox="0 0 26 10" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true" className={p.className}><path d="M0 5h23M19 1l4 4-4 4" /></svg>;
export const Copy = (p: P) => <S {...p} sw={1.5}><rect x="6" y="6" width="9" height="9" rx="1.5" /><path d="M12 6V4.5A1.5 1.5 0 0 0 10.5 3h-6A1.5 1.5 0 0 0 3 4.5v6A1.5 1.5 0 0 0 4.5 12H6" /></S>;
export const Check = (p: P) => <S {...p} sw={2}><path d="M4 9.5l3.2 3L14 5.5" /></S>;
export const Cross = (p: P) => <S {...p} sw={2}><path d="M5 5l8 8M13 5l-8 8" /></S>;
export const File = (p: P) => <S {...p} sw={1.5}><path d="M5 2.5h5.5L14 6v9.5H5z" /><path d="M10.5 2.5V6H14" /></S>;
export const Panel = (p: P) => <S {...p} sw={1.5}><rect x="2.5" y="3" width="13" height="12" rx="2" /><path d="M11 3v12" /></S>;
export const Pencil = (p: P) => <S {...p} sw={1.5}><path d="M11.8 3.2l3 3L6.5 14.5H3.5v-3z" /><path d="M10.3 4.7l3 3" /></S>;
export const Trash = (p: P) => <S {...p} sw={1.5}><path d="M3.5 5h11M7 5V3.5h4V5M5 5l.7 10h6.6L13 5" /></S>;
export const Gear = (p: P) => <S {...p} sw={1.5}><circle cx="9" cy="9" r="2.4" /><path d="M9 1.8v2M9 14.2v2M1.8 9h2M14.2 9h2M3.9 3.9l1.4 1.4M12.7 12.7l1.4 1.4M3.9 14.1l1.4-1.4M12.7 5.3l1.4-1.4" /></S>;
export const Frame = (p: P) => <S {...p} sw={1.5}><rect x="2.5" y="3" width="13" height="10" rx="1.5" /><path d="M6 15.5h6M9 13v2.5" /></S>;
export const TerminalIcon = ({ size = 15 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9l3 3-3 3M13 15h4" />
  </svg>
);
