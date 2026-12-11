import type { Metadata, Viewport } from "next";
import "./globals.css";
// Fonts ship with the app (no Google Fonts download at build time, so installs work offline).
import "@fontsource-variable/onest";
import "@fontsource-variable/unbounded";
import "@fontsource-variable/jetbrains-mono";

export const metadata: Metadata = {
  title: "pi remote",
  description: "Your pi agent, from anywhere",
  manifest: "/manifest.webmanifest",
  icons: { icon: "/icon.svg", apple: "/icon-192.png" },
  appleWebApp: { capable: true, title: "pi", statusBarStyle: "default" },
};
export const viewport: Viewport = {
  width: "device-width", initialScale: 1, viewportFit: "cover", interactiveWidget: "resizes-content",
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#F7F9FB" }, { media: "(prefers-color-scheme: dark)", color: "#0F2236" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
