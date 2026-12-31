import type { Risk } from "./catalog";

export type Decision = { action: "allow" } | { action: "approval"; reason: string } | { action: "deny"; reason: string };
export interface PolicyInput {
  risk: Risk; level: number; mode: "auto" | "approval" | null; core?: boolean; alwaysApprove?: boolean; minLevel?: number;
  orgRequiresApproval: boolean; taskRequiresApproval: boolean;
}

/**
 * The single place that decides whether an agent may use a tool. Pure, so it is easy to test.
 * It runs again at the moment of execution, against current settings.
 */
export function decide(p: PolicyInput): Decision {
  if (p.core) return { action: "allow" };
  if (p.mode === null) return { action: "deny", reason: "This tool has not been granted to you." };
  if (p.minLevel && p.level < p.minLevel) return { action: "deny", reason: `This needs autonomy level ${p.minLevel}.` };
  if (p.alwaysApprove) return { action: "approval", reason: "This action always needs approval." };
  if (p.risk === "read") return { action: "allow" };
  if (p.risk === "internal") {
    if (p.level === 1) return { action: "approval", reason: "Level 1 agents need approval to change shared information." };
    return p.mode === "auto" ? { action: "allow" } : { action: "approval", reason: "This tool is set to ask first." };
  }
  if (p.level === 1) return { action: "deny", reason: "Level 1 agents cannot take external actions. Prepare the work and hand it over in your result." };
  if (p.level === 2) return { action: "approval", reason: "Level 2 agents need approval for external actions." };
  if (p.orgRequiresApproval) return { action: "approval", reason: "The organization requires approval for all external actions." };
  if (p.taskRequiresApproval) return { action: "approval", reason: "This work was requested by an agent without permission to act externally." };
  return p.mode === "auto" ? { action: "allow" } : { action: "approval", reason: "This tool is set to ask first." };
}
