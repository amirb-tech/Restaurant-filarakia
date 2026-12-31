import postgres from "postgres";
import { env } from "./env";

const types = {
  numeric: { to: 1700, from: [1700], serialize: (x: number | string) => String(x), parse: (x: string) => Number(x) },
  bigint: { to: 20, from: [20], serialize: (x: number | string) => String(x), parse: (x: string) => Number(x) },
};
export type Sql = postgres.Sql<{ numeric: number; bigint: number }>;
export type Tx = postgres.TransactionSql<{ numeric: number; bigint: number }>;
export type Json = postgres.JSONValue;

const g = globalThis as unknown as { __sql?: Sql };

/**
 * Trusted connection used by the engine. It bypasses RLS, so every query must filter by organization itself.
 * prepare:false keeps it compatible with Supabase's transaction pooler.
 */
export function db(): Sql {
  if (!g.__sql) g.__sql = postgres(env().DATABASE_URL, { max: 10, prepare: false, idle_timeout: 30, types, onnotice: () => {} }) as unknown as Sql;
  return g.__sql;
}

/** Runs queries as a signed-in person: Row Level Security applies exactly as it does through the Supabase API. */
export async function asUser<T>(userId: string, fn: (sql: Tx) => Promise<T>): Promise<T> {
  return (await db().begin(async (sql) => {
    await sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: "authenticated" })}, true), set_config('role', 'authenticated', true)`;
    return fn(sql);
  })) as T;
}

/**
 * Runs writes on behalf of an agent. Database triggers reject any change to permission tables,
 * and any approval decision, while app.actor_agent is set.
 */
export async function asAgent<T>(agentId: string, fn: (sql: Tx) => Promise<T>): Promise<T> {
  return (await db().begin(async (sql) => {
    await sql`select set_config('app.actor_agent', ${agentId}, true)`;
    return fn(sql);
  })) as T;
}
