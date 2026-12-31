export type OrgRole = "owner" | "admin" | "operator" | "viewer";
export type TaskStatus = "pending" | "assigned" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";
export type Priority = "low" | "normal" | "high" | "urgent";
export type LiveState = "working" | "waiting_approval" | "idle" | "paused" | "disabled";
export type Provider = "anthropic" | "openai" | "xai";
export const PROVIDERS: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI", xai: "xAI (Grok)" };
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Organization {
  id: string; name: string; mission: string; timezone: string; default_model: string;
  paused_at: Date | null; paused_reason: string | null; external_always_requires_approval: boolean;
  daily_spend_limit_usd: number; monthly_spend_limit_usd: number; max_concurrent_executions: number; max_delegation_depth: number;
}
export interface Agent {
  id: string; organization_id: string; kind: "worker" | "brain"; name: string; avatar_url: string | null; job_title: string;
  department_id: string | null; description: string; personality: string; communication_style: string;
  responsibilities: string[]; objectives: string[]; system_instructions: string; decision_rules: string;
  creativity: number; analytical: number; risk_tolerance: number; provider: Provider; model: string; effort: Effort;
  memory_enabled: boolean; auto_memory: boolean; memory_limit: number; autonomy_level: 1 | 2 | 3 | 4;
  max_iterations: number; timeout_seconds: number; daily_spend_limit_usd: number; max_external_actions_per_hour: number;
  status: "active" | "paused" | "disabled"; created_at: Date;
}
export interface Task {
  id: string; organization_id: string; title: string; description: string; status: TaskStatus; priority: Priority;
  routing: "manual" | "brain" | "direct"; department_id: string | null; assignee_agent_id: string | null;
  created_by_user: string | null; created_by_agent: string | null; parent_task_id: string | null; depth: number; conversation_id: string | null;
  deadline: Date | null; review_required: boolean; external_requires_approval: boolean; result: string | null; error: string | null; attention: string | null;
  attempts: number; max_attempts: number; run_after: Date; lock_token: string | null; locked_until: Date | null;
  started_at: Date | null; completed_at: Date | null; created_at: Date; updated_at: Date;
}
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  pending: "Pending", assigned: "Assigned", running: "Running", waiting_approval: "Waiting for approval",
  completed: "Completed", failed: "Failed", cancelled: "Cancelled",
};
export const LIVE_LABEL: Record<LiveState, string> = { working: "Working", waiting_approval: "Waiting for approval", idle: "Idle", paused: "Paused", disabled: "Disabled" };
export const AUTONOMY: Record<number, { name: string; text: string }> = {
  1: { name: "Assistant", text: "Researches and prepares work. Cannot take external actions." },
  2: { name: "Operator", text: "Acts inside the organization. Every external action needs your approval." },
  3: { name: "Autonomous", text: "Uses tools you set to automatic without asking, within its limits." },
  4: { name: "Manager", text: "Everything in level 3, and delegates to the agents that report to it." },
};
