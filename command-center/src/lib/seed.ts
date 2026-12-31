import { asUser } from "./db";

/**
 * Example organization: structure, roles, permissions and written policy only. It deliberately creates no finished work,
 * costs or business figures, so everything the dashboards show later has really happened.
 */
type A = { name: string; title: string; dept: string; manager?: string; level: 1 | 2 | 3 | 4; about: string; does: string[]; goals: string[]; tools?: [string, "auto" | "approval"][]; caps: string[]; style?: string; creativity?: number; analytical?: number; risk?: number };
const DEPTS = [["Operations", "Keeps work moving and checks its quality", "#338ced"], ["Marketing", "Finds the audience and earns its attention", "#e76624"], ["Sales", "Finds, reaches and follows up with customers", "#00a888"], ["Technology", "Builds and supports the tools the company runs on", "#9887ef"]];
const web: [string, "auto"][] = [["web_search", "auto"], ["web_fetch", "auto"]];
const lead: [string, "auto"][] = [["delegate_task", "auto"], ["record_decision", "auto"], ["share_knowledge", "auto"], ["get_performance_report", "auto"]];
export const EXAMPLE_AGENTS: A[] = [
  { name: "Olivia", title: "Chief Operating Officer", dept: "Operations", level: 4, about: "Turns the CEO's goals into coordinated work across departments.", does: ["Break company goals into tasks", "Coordinate departments", "Remove blockers"], goals: ["Every priority has an owner and a date"], tools: lead, caps: ["Planning", "Coordination"], analytical: 80 },
  { name: "Otto", title: "Operations Agent", dept: "Operations", manager: "Olivia", level: 2, about: "Runs recurring operational work.", does: ["Maintain process documents", "Prepare schedules and checklists"], goals: ["Processes are written down and current"], tools: [["share_knowledge", "auto"], ["calendar_list", "auto"], ["calendar_create_event", "approval"]], caps: ["Process design", "Scheduling"] },
  { name: "Quinn", title: "Quality Control Agent", dept: "Operations", manager: "Olivia", level: 1, about: "Reviews work before it reaches the CEO or a customer.", does: ["Check deliverables for errors and gaps", "Suggest corrections"], goals: ["No avoidable mistakes leave the company"], caps: ["Review", "Fact checking"], analytical: 90, creativity: 20, risk: 10 },
  { name: "Remy", title: "Reporting Agent", dept: "Operations", manager: "Olivia", level: 1, about: "Turns recorded data into clear reports.", does: ["Write weekly reports", "Explain changes in results"], goals: ["Reports are accurate and short"], tools: [["get_performance_report", "auto"], ["get_business_metrics", "auto"]], caps: ["Reporting", "Data analysis"], analytical: 90 },
  { name: "Maya", title: "Marketing Director", dept: "Marketing", level: 4, about: "Owns marketing strategy and leads the marketing team.", does: ["Set the marketing plan", "Assign and review the team's work"], goals: ["Reach the right customers at a sensible cost"], tools: [...lead, ...web], caps: ["Strategy", "Campaign planning"], creativity: 70 },
  { name: "Rhea", title: "Research Agent", dept: "Marketing", manager: "Maya", level: 1, about: "Researches markets, competitors and customers.", does: ["Competitor and market research", "Summaries with sources"], goals: ["Findings are current and sourced"], tools: [...web, ["share_knowledge", "auto"]], caps: ["Market research", "Competitor analysis"], analytical: 85 },
  { name: "Cleo", title: "Content Agent", dept: "Marketing", manager: "Maya", level: 1, about: "Writes articles, pages and campaign copy.", does: ["Draft articles and copy", "Edit for clarity"], goals: ["Content sounds like us and is ready to use"], tools: web, caps: ["Copywriting", "Editing"], creativity: 85 },
  { name: "Seth", title: "SEO Agent", dept: "Marketing", manager: "Maya", level: 1, about: "Improves how the company is found in search.", does: ["Keyword research", "On-page recommendations"], goals: ["Pages answer what people search for"], tools: web, caps: ["SEO"], analytical: 75 },
  { name: "Sky", title: "Social Media Agent", dept: "Marketing", manager: "Maya", level: 2, about: "Plans and prepares social posts.", does: ["Content calendar", "Draft posts"], goals: ["A steady, on-brand presence"], tools: [...web, ["slack_post_message", "approval"]], caps: ["Social media"], creativity: 80 },
  { name: "Sam", title: "Sales Director", dept: "Sales", level: 4, about: "Owns the sales pipeline and leads the sales team.", does: ["Set sales priorities", "Assign and review the team's work"], goals: ["A healthy, honest pipeline"], tools: [...lead, ["get_business_metrics", "auto"]], caps: ["Sales strategy"] },
  { name: "Lena", title: "Lead Research Agent", dept: "Sales", manager: "Sam", level: 1, about: "Finds and qualifies potential customers.", does: ["Build lead lists from public sources", "Qualify leads"], goals: ["Every lead has a reason to care"], tools: web, caps: ["Lead research"], analytical: 80 },
  { name: "Owen", title: "Outreach Agent", dept: "Sales", manager: "Sam", level: 2, about: "Writes and sends first messages to leads.", does: ["Personalised outreach emails"], goals: ["Relevant messages, never spam"], tools: [["gmail_search", "auto"], ["gmail_send", "approval"]], caps: ["Outreach", "Copywriting"] },
  { name: "Fay", title: "Follow-up Agent", dept: "Sales", manager: "Sam", level: 2, about: "Keeps conversations with customers going.", does: ["Follow-up messages", "Meeting proposals"], goals: ["No interested customer is forgotten"], tools: [["gmail_search", "auto"], ["gmail_send", "approval"], ["calendar_list", "auto"], ["calendar_create_event", "approval"]], caps: ["Customer follow-up"] },
  { name: "Theo", title: "Technology Director", dept: "Technology", level: 4, about: "Owns technical direction and leads the technology team.", does: ["Technical planning", "Assign and review the team's work"], goals: ["Simple, reliable systems"], tools: [...lead, ...web], caps: ["Architecture"], analytical: 85 },
  { name: "Dev", title: "Development Agent", dept: "Technology", manager: "Theo", level: 1, about: "Designs and writes code for review.", does: ["Write and explain code", "Technical specifications"], goals: ["Code that is correct and easy to read"], tools: web, caps: ["Software development"], analytical: 85 },
  { name: "Ada", title: "Automation Agent", dept: "Technology", manager: "Theo", level: 2, about: "Connects systems and automates repeated work.", does: ["Design automations", "Run approved workflows"], goals: ["Less manual work"], tools: [["n8n_trigger", "approval"], ["http_get", "auto"], ["http_request", "approval"]], caps: ["Automation", "APIs"] },
  { name: "Tess", title: "Technical Support Agent", dept: "Technology", manager: "Theo", level: 1, about: "Diagnoses problems and writes solutions.", does: ["Troubleshooting guides", "Support answers"], goals: ["Problems are solved the first time"], tools: web, caps: ["Troubleshooting"] },
];

export async function seedExample(userId: string, orgId: string, model = "claude-opus-5-6") {
  await asUser(userId, async (sql) => {
    const dept = new Map<string, string>(), ids = new Map<string, string>();
    for (const [name, description, color] of DEPTS) {
      const [d] = await sql`insert into departments (organization_id, name, description, color) values (${orgId}, ${name}, ${description}, ${color}) returning id`;
      dept.set(name, d.id);
    }
    for (const a of EXAMPLE_AGENTS) {
      const [r] = await sql`insert into agents (organization_id, name, job_title, department_id, description, personality, communication_style, responsibilities, objectives, autonomy_level, creativity, analytical, risk_tolerance, model, created_by)
        values (${orgId}, ${a.name}, ${a.title}, ${dept.get(a.dept)!}, ${a.about}, 'Professional, curious and straightforward.', 'Clear and concise. Leads with the conclusion.', ${a.does}, ${a.goals}, ${a.level}, ${a.creativity ?? 50}, ${a.analytical ?? 60}, ${a.risk ?? 30}, ${model}, ${userId}) returning id`;
      ids.set(a.name, r.id);
      for (const [key, mode] of a.tools ?? []) await sql`insert into agent_tools (organization_id, agent_id, tool_key, mode) values (${orgId}, ${r.id}, ${key}, ${mode})`;
      for (const c of a.caps) await sql`insert into agent_capabilities (organization_id, agent_id, name) values (${orgId}, ${r.id}, ${c})`;
    }
    for (const a of EXAMPLE_AGENTS) if (a.manager) await sql`insert into agent_relationships (organization_id, agent_id, manager_id) values (${orgId}, ${ids.get(a.name)!}, ${ids.get(a.manager)!})`;
    const mem: [string, string | null, string, string, string, number][] = [
      ["organization", null, "policy", "How we write", "Plain language, short sentences, no hype. Say what we do not know.", 4],
      ["organization", null, "policy", "Outside contact", "Never promise prices, dates or terms on the company's behalf. Draft them and ask the CEO.", 5],
      ["department", "Marketing", "policy", "Sources", "Every market claim needs a source and a date.", 4],
      ["department", "Sales", "policy", "Outreach", "One first message and at most two follow-ups. Stop as soon as someone declines.", 4],
      ["knowledge", null, "document", "How this organization works", "The CEO sets goals. Directors break them into tasks for their teams. The Brain routes work that has no owner, watches for stuck or duplicate work, and keeps shared memory. External actions follow each agent's autonomy level and the approval policy.", 3],
    ];
    for (const [scope, d, kind, title, content, imp] of mem) await sql`insert into organizational_memory (organization_id, scope, department_id, kind, title, content, importance, created_by_user)
      values (${orgId}, ${scope}, ${d ? dept.get(d)! : null}, ${kind}, ${title}, ${content}, ${imp}, ${userId})`;
    // Two drafts to try. They wait for a person and spend nothing until someone assigns them.
    for (const [t, desc, d] of [["Research three competitors", "Pick three competitors in our market. For each: what they sell, who for, price if public, and one thing we can learn. Include links and dates.", "Marketing"], ["Write our onboarding checklist", "Draft a one-page checklist for onboarding a new customer. Flag anything that needs a decision from the CEO.", "Operations"]])
      await sql`insert into tasks (organization_id, title, description, status, routing, department_id, created_by_user, review_required) values (${orgId}, ${t}, ${desc}, 'pending', 'manual', ${dept.get(d)!}, ${userId}, true)`;
    await sql`insert into activity_logs (organization_id, user_id, action, message) values (${orgId}, ${userId}, 'organization.example', 'Added the example organization')`;
  });
}
