/** Client-safe tool metadata. Handlers live in handlers.ts and never reach the browser. */
export type Risk = "read" | "internal" | "external";
export interface ToolMeta { key: string; name: string; description: string; risk: Risk; integration?: string; minLevel?: number; core?: boolean; brainOnly?: boolean; alwaysApprove?: boolean }

export const TOOLS: ToolMeta[] = [
  // Every agent has these
  { key: "search_memory", name: "Search memory", description: "Look through its own, shared, department and organization memory", risk: "read", core: true },
  { key: "save_memory", name: "Save memory", description: "Write to its own private memory", risk: "read", core: true },
  { key: "list_colleagues", name: "Look up colleagues", description: "See who does what", risk: "read", core: true },
  { key: "list_tasks", name: "Look up tasks", description: "See open and recent work", risk: "read", core: true },
  { key: "add_task_note", name: "Add task note", description: "Keep notes on the current task", risk: "read", core: true },
  { key: "request_assistance", name: "Ask a colleague", description: "Hand part of a task to another agent and wait for the answer", risk: "read", core: true },
  { key: "escalate_to_ceo", name: "Escalate", description: "Raise a problem with you", risk: "read", core: true },
  // Internal
  { key: "share_knowledge", name: "Share knowledge", description: "Publish to department or organization memory", risk: "internal" },
  { key: "record_decision", name: "Record decision", description: "Store a decision in organization memory", risk: "internal" },
  { key: "delegate_task", name: "Delegate work", description: "Assign tasks to agents that report to it", risk: "internal", minLevel: 4 },
  { key: "get_performance_report", name: "Performance report", description: "Read measured results per agent", risk: "read" },
  { key: "get_business_metrics", name: "Business figures", description: "Read figures from the business data feed", risk: "read", integration: "business_data" },
  // External
  { key: "web_search", name: "Web search", description: "Search the web", risk: "read", integration: "anthropic" },
  { key: "web_fetch", name: "Read web pages", description: "Open pages it found or was given", risk: "read", integration: "anthropic" },
  { key: "gmail_search", name: "Search Gmail", description: "Find messages in the connected mailbox", risk: "read", integration: "google" },
  { key: "gmail_send", name: "Send email", description: "Send mail from the connected Gmail account", risk: "external", integration: "google" },
  { key: "calendar_list", name: "Read calendar", description: "List events", risk: "read", integration: "google" },
  { key: "calendar_create_event", name: "Create event", description: "Add events and invite people", risk: "external", integration: "google" },
  { key: "slack_post_message", name: "Post to Slack", description: "Post in a channel", risk: "external", integration: "slack" },
  { key: "whatsapp_send_message", name: "Send WhatsApp message", description: "Message a phone number", risk: "external", integration: "whatsapp" },
  { key: "http_get", name: "Read from an API", description: "GET from an allowed host", risk: "read", integration: "http" },
  { key: "http_request", name: "Write to an API", description: "POST, PUT, PATCH or DELETE on an allowed host", risk: "external", integration: "http" },
  { key: "n8n_trigger", name: "Run n8n workflow", description: "Start the configured workflow", risk: "external", integration: "n8n" },
  { key: "app_find", name: "Look up app actions", description: "See what can be done in Outlook and other apps connected through Composio", risk: "read", integration: "composio" },
  { key: "app_read", name: "Read from connected apps", description: "Read mail, calendars, files and more. Read-only", risk: "read", integration: "composio" },
  { key: "app_action", name: "Act in connected apps", description: "Send, create, change or delete in a connected app", risk: "external", integration: "composio" },
  { key: "vercel_status", name: "Look at Vercel", description: "Projects, deployments and build logs", risk: "read", integration: "vercel" },
  { key: "vercel_redeploy", name: "Redeploy on Vercel", description: "Build and release an existing deployment again", risk: "external", integration: "vercel" },
  { key: "supabase_projects", name: "List Supabase projects", description: "Names and state of your projects", risk: "read", integration: "supabase" },
  { key: "supabase_query", name: "Query a Supabase database", description: "Look up data. Read-only", risk: "read", integration: "supabase" },
  { key: "lovable_status", name: "Look at Lovable", description: "Projects and how a build is going", risk: "read", integration: "lovable" },
  { key: "lovable_build", name: "Build in Lovable", description: "Start a project or ask for changes. Uses Lovable credits", risk: "external", integration: "lovable" },
  { key: "lovable_publish", name: "Publish in Lovable", description: "Put a Lovable project online", risk: "external", integration: "lovable" },
  { key: "lovable_link", name: "Prepare a Lovable link", description: "A link that opens Lovable with the description filled in", risk: "read" },
  // The Brain
  { key: "get_organization_overview", name: "Organization overview", description: "Live state of agents, work and problems", risk: "read", brainOnly: true },
  { key: "plan_workflow", name: "Plan workflow", description: "Create several linked tasks across agents", risk: "internal", brainOnly: true },
  { key: "pause_organization", name: "Pause everyone", description: "Stop all agents", risk: "external", brainOnly: true, alwaysApprove: true },
];
/** Given to The Brain when a service is first connected, so it can be used straight away. Changes stay on "ask first". */
export const BRAIN_STARTERS = ["composio", "vercel", "supabase", "lovable"];
export const GRANTABLE = TOOLS.filter((t) => !t.core && !t.brainOnly);
export const toolMeta = (key: string) => TOOLS.find((t) => t.key === key);
export const toolLabel = (key: string | null | undefined) => (key ? toolMeta(key)?.name ?? key.replace(/^custom_/, "").replace(/_/g, " ") : "");
