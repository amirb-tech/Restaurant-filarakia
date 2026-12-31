import type { NextConfig } from "next";
const supabase = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321");
const ws = supabase.origin.replace(/^http/, "ws");
const csp = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`, "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${supabase.origin}`, "font-src 'self' data:", `connect-src 'self' ${supabase.origin} ${ws}${process.env.NODE_ENV === "development" ? " ws:" : ""}`,
  "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'", "object-src 'none'",
].join("; ");
const config: NextConfig = {
  poweredByHeader: false,
  turbopack: { root: import.meta.dirname },
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  serverExternalPackages: ["postgres"],
  async headers() {
    return [{ source: "/:path*", headers: [
      { key: "Content-Security-Policy", value: csp }, { key: "X-Content-Type-Options", value: "nosniff" }, { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "X-Frame-Options", value: "DENY" }, { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
    ] }];
  },
};
export default config;
