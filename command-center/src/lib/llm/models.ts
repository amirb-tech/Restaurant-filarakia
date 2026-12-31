import type { Usage } from "./types";

export interface ModelInfo { id: string; label: string; note: string; input: number; output: number; cacheRead: number; fallback: boolean; long?: { over: number; input: number; output: number; cacheRead: number } }

/** Anthropic list prices in USD per million tokens. Check https://platform.claude.com/docs/en/about-claude/pricing before relying on them. */
export const ANTHROPIC_MODELS: ModelInfo[] = [
  { id: "claude-opus-5-6", label: "Claude Opus 5.6", note: "Best all-round choice", input: 4, output: 20, cacheRead: 0.2, fallback: true },
  { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6", note: "Strong and half the price", input: 2, output: 10, cacheRead: 0.1, fallback: true },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Fast, for high volume", input: 0.1, output: 0.5, cacheRead: 0.01, fallback: false, long: { over: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05 } },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", note: "Most capable, slowest", input: 8, output: 40, cacheRead: 0.2, fallback: true },
];
export const WEB_SEARCH_USD = 0.01;

export function anthropicCost(model: string, u: Usage): number {
  // An unlisted model is charged at the highest known rate, so spending limits err on the safe side.
  const m = ANTHROPIC_MODELS.find((x) => model === x.id || model.startsWith(x.id + "-")) ?? ANTHROPIC_MODELS[3];
  const prompt = u.input + u.cacheRead + u.cacheWrite;
  const r = m.long && prompt > m.long.over ? m.long : m;
  return (u.input * r.input + u.cacheWrite * r.input * 1.25 + u.cacheRead * r.cacheRead + u.output * r.output) / 1e6 + u.webSearches * WEB_SEARCH_USD;
}

/** xAI list prices in USD per million tokens, from https://docs.grok.com/developers/pricing. Used only when a reply does not say what it cost. */
export const XAI_MODELS: ModelInfo[] = [
  { id: "grok-4.7", label: "Grok 4.7", note: "The strongest Grok", input: 2, output: 6, cacheRead: 0.5, fallback: false, long: { over: 199_999, input: 4, output: 12, cacheRead: 1 } },
  { id: "grok-4.3", label: "Grok 4.3", note: "Cheaper, for routine work", input: 1.25, output: 2.5, cacheRead: 0.2, fallback: false, long: { over: 199_999, input: 2.5, output: 5, cacheRead: 0.4 } },
];
export function xaiCost(model: string, u: Usage): number {
  if (u.usd !== undefined) return u.usd;
  const m = XAI_MODELS.find((x) => model.startsWith(x.id)) ?? XAI_MODELS[0], r = u.input + u.cacheRead > m.long!.over ? m.long! : m;
  return (u.input * r.input + u.cacheRead * r.cacheRead + u.output * r.output) / 1e6 + u.webSearches * 0.005;
}
