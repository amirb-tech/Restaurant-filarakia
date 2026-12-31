import type Anthropic from "@anthropic-ai/sdk";
import type { Effort, Provider } from "../types";

/** The engine speaks Anthropic's message format. Other providers translate to and from it. */
export type Msg = Anthropic.Beta.BetaMessageParam;
export type Block = Anthropic.Beta.BetaContentBlockParam;

export interface ToolSpec { name: string; description: string; input_schema: Record<string, unknown> }
export interface LlmRequest {
  model: string; system: string; messages: Msg[]; tools?: ToolSpec[]; serverTools?: ("web_search" | "web_fetch")[];
  effort?: Effort; maxTokens?: number; jsonSchema?: Record<string, unknown>; container?: string; signal?: AbortSignal; onText?: (delta: string) => void;
}
export interface Usage { input: number; output: number; cacheRead: number; cacheWrite: number; webSearches: number; /** The exact charge, when the provider reports it. */ usd?: number }
export interface LlmResponse {
  content: Block[]; stop: "end" | "tool_use" | "pause" | "max_tokens" | "refusal" | "invalid"; stopDetail?: string;
  model: string; usage: Usage; container?: string;
}
export interface LlmProvider {
  id: Provider;
  run(req: LlmRequest): Promise<LlmResponse>;
  /** Cheap authenticated call that proves the credentials and the model work. */
  check(model?: string): Promise<{ detail: string }>;
  cost(model: string, u: Usage): number;
}
export type ErrorKind = "auth" | "rate_limit" | "overloaded" | "bad_request" | "network" | "aborted" | "unknown";
export class LlmError extends Error {
  constructor(message: string, public kind: ErrorKind, public retryable: boolean) { super(message); this.name = "LlmError"; }
}
export const textOf = (content: Block[] | string): string =>
  typeof content === "string" ? content : content.map((b) => (b.type === "text" ? b.text : "")).filter(Boolean).join("\n").trim();
