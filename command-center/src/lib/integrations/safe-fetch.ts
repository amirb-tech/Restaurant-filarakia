import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import { BlockList, isIP } from "node:net";
import { env } from "../env";

const blocked = new BlockList();
for (const [a, p] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) blocked.addSubnet(a, p, "ipv4");
for (const [a, p] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001:db8::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(a, p, "ipv6");

export function isPrivateAddress(ip: string): boolean {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return blocked.check(mapped[1], "ipv4");
  if (/^::ffff:/i.test(ip)) return true;
  const v = isIP(ip);
  return v === 0 || blocked.check(ip, v === 4 ? "ipv4" : "ipv6");
}

export function hostAllowed(host: string, list: string[]): boolean {
  const h = host.toLowerCase();
  return list.some((raw) => {
    const r = raw.trim().toLowerCase();
    return r.startsWith("*.") ? h.endsWith(r.slice(1)) && h.length > r.length - 1 : r === h;
  });
}

const MAX_BODY = 200_000;

/**
 * HTTP client for addresses chosen by people or agents. It refuses private and link-local networks,
 * checking the address actually connected to so DNS rebinding does not help, and never follows redirects.
 */
export async function safeFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<{ status: number; body: string; contentType: string }> {
  const u = new URL(url);
  const allowPrivate = env().ALLOW_PRIVATE_NETWORK === "true";
  if (u.protocol !== "https:" && !(allowPrivate && u.protocol === "http:")) throw new Error("Only https:// addresses are allowed");
  if (u.username || u.password) throw new Error("Credentials in the address are not allowed");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate && isIP(host) && isPrivateAddress(host)) throw new Error("That address is on a private network");
  const lookup: typeof dns.lookup = ((name: string, opts: dns.LookupOptions, cb: (e: Error | null, a?: unknown, f?: number) => void) => {
    dns.lookup(name, { ...opts, all: true }, (e, addrs) => {
      if (e) return cb(e);
      const list = addrs as unknown as dns.LookupAddress[];
      if (!allowPrivate && list.some((a) => isPrivateAddress(a.address))) return cb(new Error("That address is on a private network"));
      return opts.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
    });
  }) as typeof dns.lookup;
  return new Promise((resolve, reject) => {
    const mod = u.protocol === "https:" ? https : http;
    const signal = AbortSignal.any([AbortSignal.timeout(init.timeoutMs ?? 30_000), ...(init.signal ? [init.signal] : [])]);
    const req = mod.request(u, { method: init.method ?? "GET", headers: { "User-Agent": "AI-Command-Center/1.0", ...(init.body !== undefined ? { "Content-Length": String(Buffer.byteLength(init.body)) } : {}), ...init.headers }, lookup, signal }, (res) => {
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (c: Buffer) => { size += c.length; if (size > MAX_BODY) { chunks.push(c.subarray(0, Math.max(0, c.length - (size - MAX_BODY)))); done(); res.destroy(); } else chunks.push(c); });
      const done = () => resolve({ status: res.statusCode ?? 0, contentType: String(res.headers["content-type"] ?? ""), body: Buffer.concat(chunks).toString("utf8") + (size > MAX_BODY ? "\n[truncated]" : "") });
      res.on("end", done); res.on("error", reject);
    });
    req.on("error", (e) => reject(signal.aborted ? new Error("The request timed out or was stopped") : e));
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}
