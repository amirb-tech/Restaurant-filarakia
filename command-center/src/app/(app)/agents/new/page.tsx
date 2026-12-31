import { AgentForm } from "@/components/agent-form";
import { Empty, PageHead } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { formData } from "@/lib/agent-form-data";
export const metadata = { title: "New agent" };
export default async function Page({ searchParams }: { searchParams: Promise<{ department?: string }> }) {
  const s = await requireSession(), dept = (await searchParams).department;
  if (!atLeast(s.role, "admin")) return <Empty title="Only an admin can create agents" />;
  const d = await formData(s);
  return <><PageHead title="New agent" /><AgentForm {...d} initial={{ name: "", avatar_url: null, job_title: "", department_id: d.departments.some((x) => x.id === dept) ? dept! : null, manager_id: null, description: "", personality: "", communication_style: "", responsibilities: [], objectives: [], capabilities: [], system_instructions: "", decision_rules: "", creativity: 50, analytical: 50, risk_tolerance: 30, provider: "anthropic", model: s.org.default_model, effort: "medium", memory_enabled: true, auto_memory: true, memory_limit: 20, autonomy_level: 1, max_iterations: 12, timeout_seconds: 600, daily_spend_limit_usd: 5, max_external_actions_per_hour: 10, tools: [] }} /></>;
}
