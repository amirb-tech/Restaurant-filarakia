import { describe, expect, it } from "vitest";
import { decrypt, encrypt, sign, verify } from "@/lib/crypto";
import { buildMime } from "@/lib/integrations/google";
import { hostAllowed, isPrivateAddress, safeFetch } from "@/lib/integrations/safe-fetch";
import { replayable } from "@/lib/llm/anthropic";
import { anthropicCost, xaiCost } from "@/lib/llm/models";
import { fromXai, xaiEffort } from "@/lib/llm/xai";
import { toOpenAi } from "@/lib/llm/openai";
import { dailyCron, nextRun, parseDailyCron } from "@/lib/schedule";
import { HANDLERS } from "@/lib/tools/handlers";
import { TOOLS } from "@/lib/tools/catalog";
import { decide, type PolicyInput } from "@/lib/tools/policy";

describe("policy", () => {
  const p = (o: Partial<PolicyInput>) => decide({ risk: "external", level: 3, mode: "auto", orgRequiresApproval: false, taskRequiresApproval: false, ...o }).action;
  it.each([
    [{ level: 1 }, "deny"], [{ level: 2 }, "approval"], [{ level: 3 }, "allow"], [{ level: 4 }, "allow"], [{ mode: "approval" }, "approval"], [{ mode: null }, "deny"], [{ mode: null, level: 4 }, "deny"],
    [{ orgRequiresApproval: true }, "approval"], [{ taskRequiresApproval: true }, "approval"], [{ alwaysApprove: true, level: 4 }, "approval"], [{ minLevel: 4 }, "deny"],
    [{ risk: "read", level: 1 }, "allow"], [{ risk: "internal", level: 1 }, "approval"], [{ risk: "internal", level: 2 }, "allow"], [{ core: true, mode: null, level: 1 }, "allow"],
  ] as [Partial<PolicyInput>, string][])("%j is %s", (o, want) => expect(p(o)).toBe(want));
  it("has a handler for every tool in the catalog", () => { for (const t of TOOLS) if (!t.key.startsWith("web_")) expect(HANDLERS[t.key], t.key).toBeDefined(); });
});
describe("secrets", () => {
  it("round-trips, and rejects tampering or a different row", () => {
    const c = encrypt("sk-123", "row1"); expect(decrypt(c, "row1")).toBe("sk-123"); expect(c).not.toContain("sk-123");
    expect(() => decrypt(c, "row2")).toThrow(); expect(() => decrypt(c.slice(0, -4) + "AAAA", "row1")).toThrow();
  });
  it("signs and expires state", () => { expect(verify<{ a: number }>(sign({ a: 1 }, 60))?.a).toBe(1); expect(verify(sign({ a: 1 }, -1))).toBeNull(); expect(verify(sign({ a: 1 }, 60) + "x")).toBeNull(); });
});
describe("outbound requests", () => {
  it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "172.20.0.1", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "0.0.0.0", "100.64.1.1"])("treats %s as private", (ip) => expect(isPrivateAddress(ip)).toBe(true));
  it.each(["8.8.8.8", "1.1.1.1", "2606:4700::1111"])("treats %s as public", (ip) => expect(isPrivateAddress(ip)).toBe(false));
  it("refuses unsafe addresses", async () => { for (const u of ["https://127.0.0.1/", "https://localhost/", "http://example.com/", "https://[::1]/", "https://user:pw@example.com/", "https://2130706433/"]) await expect(safeFetch(u), u).rejects.toThrow(/private|https|Credentials/); });
  it("matches hosts exactly or by wildcard", () => { expect(hostAllowed("api.x.com", ["*.x.com"])).toBe(true); expect(hostAllowed("evilx.com", ["*.x.com"])).toBe(false); expect(hostAllowed("x.com.evil.com", ["x.com"])).toBe(false); expect(hostAllowed("x.com", [])).toBe(false); });
  it("prevents email header injection", () => expect(() => buildMime({ to: "a@b.c", subject: "x\r\nBcc: z@z.z", body: "" })).toThrow());
});
describe("models", () => {
  it("prices usage, including Haiku's long-prompt rate and unknown models at the top rate", () => {
    const u = { input: 1e6, output: 0, cacheRead: 0, cacheWrite: 0, webSearches: 0 };
    expect(anthropicCost("claude-opus-5-6", u)).toBe(4); expect(anthropicCost("claude-haiku-5-5", u)).toBe(0.5); expect(anthropicCost("claude-haiku-5-5", { ...u, input: 50_000 })).toBeCloseTo(0.005); expect(anthropicCost("mystery", u)).toBe(8);
    expect(anthropicCost("claude-opus-5-6", { ...u, input: 0, webSearches: 3 })).toBeCloseTo(0.03);
  });
  it("drops reasoning and tool calls from before a model fallback", () => {
    const c = [{ type: "thinking" }, { type: "text", text: "a" }, { type: "tool_use", id: "1" }, { type: "fallback" }, { type: "thinking" }, { type: "tool_use", id: "2" }] as any;
    expect(replayable(c).map((b) => b.type)).toEqual(["text", "fallback", "thinking", "tool_use"]);
  });
  it("reads replies from Grok", () => {
    const usage = { input_tokens: 32, input_tokens_details: { cached_tokens: 8 }, output_tokens: 9, output_tokens_details: { reasoning_tokens: 110 }, total_tokens: 151 };
    expect(fromXai({ status: "completed", output: [], usage }).usage).toMatchObject({ input: 24, cacheRead: 8, output: 119 });
    expect(fromXai({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output: [] }).stop).toBe("max_tokens");
    expect(fromXai({ status: "completed", output: [{ type: "function_call", call_id: "c", name: "f", arguments: "{broken" }] })).toMatchObject({ stop: "tool_use", content: [{ input: { _unparseable: "{broken" } }] });
  });
  it("fits effort and price to the Grok model", () => {
    expect([xaiEffort("grok-4.7", "max"), xaiEffort("grok-4.3", "xhigh"), xaiEffort("grok-4.3", "low"), xaiEffort("grok-4.7")]).toEqual(["xhigh", "medium", "low", "medium"]);
    const u = { input: 100_000, output: 1000, cacheRead: 0, cacheWrite: 0, webSearches: 1 };
    expect(xaiCost("grok-4.3", u)).toBeCloseTo(0.1325, 6); expect(xaiCost("grok-4.7", { ...u, input: 200_000 })).toBeCloseTo(0.817, 6); expect(xaiCost("grok-4.7", { ...u, usd: 0.5 })).toBe(0.5);
  });
  it("translates a transcript for OpenAI", () => expect(toOpenAi("s", [{ role: "user", content: "hi" }, { role: "assistant", content: [{ type: "tool_use", id: "c1", name: "f", input: { a: 1 } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "c1", content: "r", is_error: true }] }])).toEqual([
    { role: "system", content: "s" }, { role: "user", content: "hi" }, { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "f", arguments: '{"a":1}' } }] }, { role: "tool", tool_call_id: "c1", content: "ERROR: r" }]));
});
describe("schedule", () => {
  it("follows the time zone across daylight saving", () => {
    expect(nextRun("0 7 * * *", "Europe/Athens", new Date("2026-01-10T00:00:00Z")).toISOString()).toBe("2026-01-10T05:00:00.000Z");
    expect(nextRun("0 7 * * *", "Europe/Athens", new Date("2026-07-10T00:00:00Z")).toISOString()).toBe("2026-07-10T04:00:00.000Z");
  });
  it("round-trips a daily time", () => { expect(dailyCron("07:30", [5, 1])).toBe("30 7 * * 1,5"); expect(parseDailyCron("30 7 * * 1,5")).toEqual({ time: "07:30", days: [1, 5] }); expect(() => dailyCron("25:00")).toThrow(); });
});
