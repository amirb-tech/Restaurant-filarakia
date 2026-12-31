import "server-only";
import { asUser } from "./db";
import { env } from "./env";
import { ANTHROPIC_MODELS, XAI_MODELS } from "./llm/models";
import { agentOptions, departments } from "./queries";
import type { Session } from "./auth";
import type { ToolMeta } from "./tools/catalog";
const pick = ({ id, label, note }: (typeof XAI_MODELS)[number]) => ({ id, label, note });
/** Everything the agent editor needs besides the agent itself. */
export const formData = (s: Session) => asUser(s.user.id, async (q) => {
  const on = (await q`select provider from integrations where organization_id = ${s.org.id} and status <> 'disconnected'`).map((r) => r.provider as string);
  if (env().ANTHROPIC_API_KEY) on.push("anthropic");
  const custom: ToolMeta[] = (await q`select name, description, risk from custom_tools where organization_id = ${s.org.id} and enabled order by name`).map((t) => ({ key: `custom_${t.name}`, name: t.name.replace(/_/g, " "), description: t.description, risk: t.risk }));
  return { agents: await agentOptions(q, s.org.id), departments: await departments(q, s.org.id), models: { anthropic: ANTHROPIC_MODELS.map(pick), xai: XAI_MODELS.map(pick) }, custom, connected: on };
});
