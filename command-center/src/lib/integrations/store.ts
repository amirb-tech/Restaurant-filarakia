import { db, type Json } from "../db";
import { decrypt, encrypt } from "../crypto";

export interface LoadedIntegration { id: string; provider: string; status: string; config: Record<string, unknown>; scopes: string[]; account_label: string | null; secrets: Record<string, string> | null }

export async function loadIntegration(orgId: string, provider: string): Promise<LoadedIntegration | null> {
  const [r] = await db()`
    select i.id, i.provider, i.status, i.config, i.scopes, i.account_label, s.ciphertext from integrations i
    left join integration_secrets s on s.integration_id = i.id where i.organization_id = ${orgId} and i.provider = ${provider} and i.status <> 'disconnected'`;
  if (!r) return null;
  const { ciphertext, ...rest } = r;
  return { ...(rest as LoadedIntegration), secrets: ciphertext ? JSON.parse(decrypt(ciphertext, r.id)) : null };
}

export async function saveIntegration(orgId: string, provider: string, v: {
  config?: Record<string, unknown>; secrets?: Record<string, string>; status: string; account_label?: string | null; scopes?: string[]; error?: string | null;
}) {
  await db().begin(async (sql) => {
    const [row] = await sql`
      insert into integrations (organization_id, provider, status, config, account_label, scopes, last_checked_at, last_error)
      values (${orgId}, ${provider}, ${v.status}, ${sql.json((v.config ?? {}) as Json)}, ${v.account_label ?? null}, ${v.scopes ?? []}, now(), ${v.error ?? null})
      on conflict (organization_id, provider) do update set status = excluded.status, config = excluded.config, account_label = excluded.account_label,
        scopes = excluded.scopes, last_checked_at = now(), last_error = excluded.last_error returning id`;
    if (v.secrets) {
      const c = encrypt(JSON.stringify(v.secrets), row.id);
      await sql`insert into integration_secrets (integration_id, ciphertext) values (${row.id}, ${c}) on conflict (integration_id) do update set ciphertext = excluded.ciphertext`;
    }
  });
}

export async function markIntegration(orgId: string, provider: string, ok: boolean, error?: string) {
  await db()`update integrations set status = ${ok ? "connected" : "error"}, last_error = ${error ?? null}, last_checked_at = now()
    where organization_id = ${orgId} and provider = ${provider} and status <> 'disconnected'`;
}
