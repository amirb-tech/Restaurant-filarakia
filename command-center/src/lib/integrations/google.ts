import { env } from "../env";
import { loadIntegration, markIntegration } from "./store";

export const GOOGLE_SCOPES = {
  gmail_read: "https://www.googleapis.com/auth/gmail.readonly",
  gmail_send: "https://www.googleapis.com/auth/gmail.send",
  calendar: "https://www.googleapis.com/auth/calendar.events",
};
export const googleConfigured = () => Boolean(env().GOOGLE_CLIENT_ID && env().GOOGLE_CLIENT_SECRET);
export const googleRedirect = () => `${env().APP_URL}/api/integrations/google/callback`;

export function googleAuthUrl(state: string) {
  const p = new URLSearchParams({ client_id: env().GOOGLE_CLIENT_ID!, redirect_uri: googleRedirect(), response_type: "code", access_type: "offline", prompt: "consent",
    scope: ["openid", "email", ...Object.values(GOOGLE_SCOPES)].join(" "), state });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function token(params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", signal: AbortSignal.timeout(20_000),
    body: new URLSearchParams({ client_id: env().GOOGLE_CLIENT_ID!, client_secret: env().GOOGLE_CLIENT_SECRET!, ...params }) });
  const j = await r.json();
  if (!r.ok) throw new Error(`Google sign-in failed: ${j.error_description ?? j.error ?? r.status}`);
  return j as { access_token: string; refresh_token?: string; scope: string; id_token?: string };
}
export const exchangeCode = (code: string) => token({ code, grant_type: "authorization_code", redirect_uri: googleRedirect() });

async function api(orgId: string, url: string, init: RequestInit = {}) {
  const i = await loadIntegration(orgId, "google");
  if (!i?.secrets?.refresh_token) throw new Error("Google is not connected");
  if (!googleConfigured()) throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not set on the server");
  let access: string;
  try { access = (await token({ refresh_token: i.secrets.refresh_token, grant_type: "refresh_token" })).access_token; }
  catch (e) { await markIntegration(orgId, "google", false, (e as Error).message); throw e; }
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Google API error ${r.status}: ${j.error?.message ?? r.statusText}`);
  return j;
}

const header = (v: string) => (/^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v).toString("base64")}?=`);
export function buildMime(m: { to: string; subject: string; body: string }) {
  if (/[\r\n]/.test(m.to + m.subject)) throw new Error("Line breaks are not allowed in the recipient or subject");
  return [`To: ${m.to}`, `Subject: ${header(m.subject)}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "",
    Buffer.from(m.body).toString("base64").replace(/.{76}/g, "$&\r\n")].join("\r\n");
}

export const google = {
  profile: (org: string) => api(org, "https://gmail.googleapis.com/gmail/v1/users/me/profile"),
  async searchMail(org: string, query: string, max: number) {
    const list = await api(org, `https://gmail.googleapis.com/gmail/v1/users/me/messages?${new URLSearchParams({ q: query, maxResults: String(max) })}`);
    return Promise.all((list.messages ?? []).map(async (m: { id: string }) => {
      const d = await api(org, `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
      const h = Object.fromEntries((d.payload?.headers ?? []).map((x: { name: string; value: string }) => [x.name.toLowerCase(), x.value]));
      return { id: m.id, from: h.from, subject: h.subject, date: h.date, snippet: d.snippet };
    }));
  },
  sendMail: (org: string, m: { to: string; subject: string; body: string }) =>
    api(org, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", { method: "POST", body: JSON.stringify({ raw: Buffer.from(buildMime(m)).toString("base64url") }) }),
  async events(org: string, from: string, to: string) {
    const r = await api(org, `https://www.googleapis.com/calendar/v3/calendars/primary/events?${new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", maxResults: "50" })}`);
    return (r.items ?? []).map((e: Record<string, any>) => ({ id: e.id, title: e.summary, start: e.start?.dateTime ?? e.start?.date, end: e.end?.dateTime ?? e.end?.date, location: e.location, attendees: e.attendees?.map((a: { email: string }) => a.email) }));
  },
  createEvent: (org: string, e: { title: string; start: string; end: string; description?: string; attendees?: string[] }) =>
    api(org, "https://www.googleapis.com/calendar/v3/calendars/primary/events?sendUpdates=all", { method: "POST",
      body: JSON.stringify({ summary: e.title, description: e.description, start: { dateTime: e.start }, end: { dateTime: e.end }, attendees: e.attendees?.map((email) => ({ email })) }) }),
};
