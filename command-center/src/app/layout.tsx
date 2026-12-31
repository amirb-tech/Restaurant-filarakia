import type { Metadata, Viewport } from "next";
import "@fontsource-variable/instrument-sans";
import "@fontsource/ibm-plex-mono/400.css";
import "./globals.css";
import { ToastProvider } from "@/components/ui/overlay";
export const metadata: Metadata = { title: { default: "AI Command Center", template: "%s · AI Command Center" }, description: "Run an organization of AI agents" };
export const viewport: Viewport = { themeColor: "#08090b" };
export default function Root({ children }: { children: React.ReactNode }) { return <html lang="en"><body><ToastProvider>{children}</ToastProvider></body></html>; }
