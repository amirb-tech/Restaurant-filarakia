/** Client-safe description of every integration. Status is always read from the database, never assumed. */
export interface Field { name: string; label: string; secret?: boolean; placeholder?: string; help?: string; optional?: boolean; type?: "text" | "number" | "textarea" }
export interface IntegrationDef { id: string; name: string; description: string; capabilities: string[]; fields: Field[]; kind: "form" | "oauth" | "derived" | "token"; docs?: string; verifiable: boolean }

export const INTEGRATIONS: IntegrationDef[] = [
  { id: "anthropic", name: "Anthropic", kind: "form", verifiable: true, description: "Runs Claude, the default model for every agent and for The Brain.", capabilities: ["Agent reasoning", "Web search", "Web page reading"], docs: "https://platform.claude.com/settings/keys",
    fields: [{ name: "api_key", label: "API key", secret: true, placeholder: "sk-ant-…" }] },
  { id: "openai", name: "OpenAI", kind: "form", verifiable: true, description: "An alternative model provider you can pick per agent. Web search is not available on it here.", capabilities: ["Agent reasoning"], docs: "https://platform.openai.com/api-keys",
    fields: [{ name: "api_key", label: "API key", secret: true, placeholder: "sk-…" }, { name: "model", label: "Model ID", placeholder: "The model your account can use" },
      { name: "input_price", label: "Input price, USD per million tokens", type: "number", help: "Needed so spending limits work." }, { name: "output_price", label: "Output price, USD per million tokens", type: "number" }] },
  { id: "xai", name: "Grok (xAI)", kind: "form", verifiable: true, description: "Runs Grok, another model you can pick per agent. Agents allowed to use web search get xAI's own.", capabilities: ["Agent reasoning", "Web search"], docs: "https://console.x.ai",
    fields: [{ name: "api_key", label: "API key", secret: true, placeholder: "xai-…" }] },
  { id: "google", name: "Google: Gmail and Calendar", kind: "oauth", verifiable: true, description: "One sign-in covers reading and sending mail and managing your primary calendar.", capabilities: ["Search mail", "Send mail", "Read calendar", "Create events"], fields: [] },
  { id: "slack", name: "Slack", kind: "form", verifiable: true, description: "Posts messages as your Slack app.", capabilities: ["Post messages", "Deliver the morning brief"], docs: "https://api.slack.com/apps",
    fields: [{ name: "bot_token", label: "Bot token", secret: true, placeholder: "xoxb-…", help: "The app needs the chat:write scope." }, { name: "default_channel", label: "Default channel", placeholder: "#leadership", optional: true }] },
  { id: "whatsapp", name: "WhatsApp Business", kind: "form", verifiable: true, description: "Sends messages through the WhatsApp Cloud API. WhatsApp only allows free-form text to people who wrote to you in the last 24 hours.", capabilities: ["Send messages", "Deliver the morning brief"], docs: "https://developers.facebook.com/docs/whatsapp/cloud-api",
    fields: [{ name: "access_token", label: "Access token", secret: true }, { name: "phone_number_id", label: "Phone number ID" }] },
  { id: "web_search", name: "Web search", kind: "derived", verifiable: false, description: "Provided by Anthropic and xAI. It works for agents on a Claude or Grok model as soon as that provider is connected. Reading a page by its address needs Claude.", capabilities: ["Search the web", "Read web pages"], fields: [] },
  { id: "http", name: "HTTP APIs", kind: "form", verifiable: false, description: "Lets agents call public HTTPS endpoints, only on hosts you list.", capabilities: ["Read from APIs", "Write to APIs"],
    fields: [{ name: "allowed_hosts", label: "Allowed hosts", type: "textarea", placeholder: "api.example.com\n*.example.org", help: "One per line. *. matches subdomains." }] },
  { id: "n8n", name: "n8n", kind: "form", verifiable: false, description: "Starts an n8n workflow from an agent.", capabilities: ["Trigger workflows"], docs: "https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/",
    fields: [{ name: "webhook_url", label: "Production webhook URL", placeholder: "https://…/webhook/…" }, { name: "auth_header", label: "Authorization header value", secret: true, optional: true }] },
  { id: "business_data", name: "Business data feed", kind: "token", verifiable: false, description: "Your own systems, or n8n, push figures such as revenue here. It is the only source of financial figures in the app.", capabilities: ["Revenue and cost figures", "Any daily metric"], fields: [] },
];
export const integrationDef = (id: string) => INTEGRATIONS.find((i) => i.id === id);
