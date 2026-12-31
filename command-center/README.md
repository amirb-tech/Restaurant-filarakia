# AI Command Center

An operating system for a company whose employees are AI agents. You are the CEO: you create agents, give them roles, managers, tools and limits, and hand them work. **The Brain** knows the whole organization, routes work that has no owner, watches for conflicts and writes your morning brief.

Agents run for real. They call a model, use the tools you granted, wait when they need approval, and record every step. Every number on screen is counted from the database.

## Quick start

You need Node 20.9 or newer and Docker.

```bash
cd command-center
npm install
npm run db:start            # local Supabase, applies the migrations and prints the keys
cp .env.example .env.local  # then fill in the values below
npm run db:seed             # optional: example company, sign in with ceo@example.com / command-center
npm run dev                 # app on http://localhost:3000, plus the worker
```

In `.env.local`, set at least:

| Variable | Value |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The anon or publishable key that `npm run db:start` prints |
| `ENCRYPTION_KEY` | Output of `openssl rand -base64 32` |
| `ANTHROPIC_API_KEY` | Your Anthropic key. You can add it later under **Integrations** instead |

**To try it without an AI key**, run `npm run mock-ai` in another terminal and set `ANTHROPIC_API_KEY=mock-key` and `ANTHROPIC_BASE_URL=http://127.0.0.1:4010`. Every answer is marked "[Simulated reply]".

## Configuration

`.env.example` documents every variable. Only variables that start with `NEXT_PUBLIC_` reach the browser, and neither of them is secret: Row Level Security protects the data behind them.

| Service | What it needs | Where to set it |
| --- | --- | --- |
| Anthropic | API key | Integrations, or `ANTHROPIC_API_KEY` for the whole server |
| OpenAI | API key | Integrations |
| Grok (xAI) | API key from console.x.ai | Integrations |
| Gmail and Calendar | OAuth client with redirect `<APP_URL>/api/integrations/google/callback` and the Gmail and Calendar APIs enabled | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, then sign in under Integrations |
| Slack | Bot token with `chat:write` | Integrations |
| WhatsApp | Cloud API access token and phone number ID | Integrations |
| HTTP APIs | List of allowed hosts, optional auth header | Integrations |
| n8n | Production webhook URL | Integrations |
| Telegram | Bot token from [@BotFather](https://t.me/BotFather), and a public `https` `APP_URL` | Integrations, then "Link my Telegram" for each person |
| Composio (Outlook and 1,000+ apps) | Project API key (starts with `ak_`) from Composio: Platform, your project, Settings, API Keys | Integrations, then sign in to each app there |
| Vercel | Access token | Integrations |
| Supabase | Access token. Only the read-only query endpoint is used | Integrations |
| Lovable | API key, which Lovable gives to Business and Enterprise workspaces | Integrations |
| Web search | Nothing extra. It comes with Anthropic and xAI | Granted per agent |
| Business data | A token you create in the app | Integrations, then `POST /api/ingest` |

Google shows a warning to users of an unverified OAuth client. While the client is in testing mode, add yourself as a test user.

Claude Opus 5.6 is the default model and needs 30-day data retention on your Anthropic organization. If yours has zero data retention, pick another model in Settings and on each agent. Requests also turn on Anthropic's server-side fallback, so a declined request can be answered by another Claude model.

### Telegram

Each person links their own Telegram account with a one-time link. The bot ignores everyone else, and only works in private chats. A message goes to The Brain, or to one agent when it starts with `@Name`. Results, approval requests and problems are sent back. A decision made with a button counts as that person's decision, with their role checked again.

### Composio

App connections are filed under the organization's id at Composio. An action counts as reading only when Composio marks it as read-only. Everything else goes through the approval rules. Supabase is left out here, because the separate Supabase connection cannot change data.

### Sending business figures

Revenue and other figures appear only when your own systems send them:

```bash
curl -X POST "$APP_URL/api/ingest" -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"source":"shop","metric":"revenue","value":1250.50,"unit":"EUR","date":"2026-03-01"}'
```

## Deployment

**1. Database.** Create a Supabase project, then:

```bash
npx supabase login
npx supabase link --project-ref <ref>
npm run db:push
```

The app lives in its own schemas, `command_center` and `command_center_private`, so it can share a project with other apps. It connects as `command_center_app`, a login that cannot read anything else in the project. Give that login a password in the SQL editor:

```sql
alter role command_center_app password '<long random password>';
```

Accounts are shared by the whole project: anyone who can sign up to one app in it has an account in the other, but sees no organization there until invited.

In Supabase under Authentication:
- Set the site URL to your `APP_URL`, and add `<APP_URL>/auth/callback` as a redirect URL.
- **Keep "Confirm email" on.** Invited people join by signing up with the invited address, so the address must be proven.
- Connect your own SMTP server. The built-in one is limited to a few emails an hour.

**2. App.** Any Node host works. On Vercel, set the root directory to `command-center`. For `DATABASE_URL`, use the *transaction pooler* string with the user `command_center_app.<ref>` and the password you set, and a new `ENCRYPTION_KEY`. Set the variables before building, because the `NEXT_PUBLIC_` ones are compiled in.

**3. Background work.** Pick one:

| | `WORKER_MODE=process` (recommended) | `WORKER_MODE=cron` |
| --- | --- | --- |
| What runs | `npm run worker` on a host that stays up, such as Railway, Render, Fly or a VPS, with the same variables as the app | Nothing extra. A scheduler calls `/api/cron/tick` every minute |
| Best for | Long tasks, many agents | Vercel without a second host |
| Limits | None beyond your own | One run must fit the function's time limit. A task cut off there is picked up again and counts as another attempt |

On a free Vercel plan, set `CRON_SECRET` and let Supabase make the call: run [`supabase/cron.sql`](supabase/cron.sql), which explains its two settings.

For cron on Vercel, set `CRON_SECRET` and add this as `vercel.json`. Running every minute needs a paid Vercel plan.

```json
{ "crons": [{ "path": "/api/cron/tick", "schedule": "* * * * *" }] }
```

You can run several workers. Each task is locked by one of them, and a crashed worker's tasks are taken over after 45 seconds. `GET /api/health` reports whether the app, database and worker are up.

## Testing

```bash
npm run lint && npm run typecheck
npm test                     # unit and integration tests, needs the local database
npx playwright install chromium   # once
npm run build && npm run test:e2e # desktop and phone journeys in a real browser
```

The tests use the local Supabase and an offline test model (`tests/mock-anthropic.ts`), so they cost nothing. Stop `npm run dev` first, or its worker will pick up test tasks.

## How it works

```
Browser ── Next.js app ── Postgres (Supabase) ── worker ── Anthropic / OpenAI / xAI
              │                                    └────── Gmail, Slack, n8n, your APIs
              └── chat with an agent runs here, streamed
```

| Path | Contents |
| --- | --- |
| `src/app/(app)` | The pages, one folder per sidebar item |
| `src/app/actions` | Everything a person can change |
| `src/lib/engine` | Task runner, chat, routing, briefs, health, scheduling |
| `src/lib/tools` | Tool catalog, permission policy and the gateway every tool call goes through |
| `src/lib/llm` | Model providers behind one interface |
| `src/lib/integrations` | Google, Slack, WhatsApp, HTTP and n8n clients |
| `supabase/migrations` | Schema, Row Level Security, triggers |

**A task** is queued, locked by one worker, and run as a loop of model calls and tool calls. Each step is saved before the next begins. When an agent needs approval or hands work to a colleague, the task is put away and costs nothing until the answer arrives. If a worker crashes while an external action is in flight, the action is not repeated; the agent is told that the outcome is unknown.

**Memory** has five layers: organization, department, agent, task and knowledge base. Search is full text search in Postgres. Private agent memory is visible to that agent and to admins, never to other agents.

### Autonomy and approvals

| Level | Inside the organization | External actions |
| --- | --- | --- |
| 1 Assistant | Asks first | Not possible |
| 2 Operator | Acts | Always asks |
| 3 Autonomous | Acts | Acts only with tools you set to Automatic |
| 4 Manager | Acts and delegates to its reports | Same as level 3 |

A tool that was not granted is never offered to the agent. Settings has a switch that makes every external action ask, whatever the level.

### Security

- **Tenant isolation** is enforced by Row Level Security on every table, not only in the app.
- **Agents cannot change their own limits.** No tool does it, and database triggers reject changes to agents, tool grants, policy and approvals from agent connections.
- **Only people approve.** An agent cannot decide any approval, its own included.
- **Roles:** owner, admin, operator, viewer. Operators can pause everything; only admins can resume.
- **Saved keys** are encrypted with AES-256-GCM and never sent back to the browser.
- **Limits:** daily and monthly spend, spend per agent, steps, run time, tasks at once, delegation depth and message rate.
- **Outgoing requests** go only to public HTTPS addresses, unless you set `ALLOW_PRIVATE_NETWORK=true`.
- **Pause all agents** stops new work at once and halts running tasks at their next step.
- **The audit trail** can't be edited or deleted from the app.

### Choices worth knowing

- The agent form offers 30 built-in avatars, or your own picture. To add one, put a square image in `public/avatars` and add its description to `src/lib/avatars.ts`.
- Costs are estimates from list prices in `src/lib/llm/models.ts`. Your provider's invoice is the reference. Update the prices there if they change.
- Voice input uses the browser's own speech recognition, available in Chrome, Edge and Safari. Some browsers send audio to their vendor. Elsewhere the microphone is off and typing works the same.
- Alerts appear in the app. Email, Slack and WhatsApp delivery is available for the morning brief.
- Inviting someone does not send an email. Tell them to sign up with the invited address.
- WhatsApp allows free-form messages only to people who wrote to you in the last 24 hours.
