import { z } from "zod";

const schema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(1),
  DATABASE_URL: z.string().min(1),
  ENCRYPTION_KEY: z.string().refine((k) => Buffer.from(k, "base64").length === 32, "must be 32 bytes, base64 encoded (openssl rand -base64 32)"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_BASE_URL: z.string().optional(),
  XAI_BASE_URL: z.string().optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  CRON_SECRET: z.string().optional(),
  WORKER_MODE: z.enum(["process", "cron"]).default("process"),
  ALLOW_PRIVATE_NETWORK: z.enum(["true", "false"]).default("false"),
});

let cached: z.infer<typeof schema> | undefined;
/** Server configuration. Validated on first use so a missing value fails with its name, not with a stack trace later. */
export function env() {
  if (cached) return cached;
  const raw = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k, v === "" ? undefined : v]));
  const r = schema.safeParse(raw);
  if (!r.success) {
    throw new Error("Invalid environment configuration:\n" + r.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n") + "\nSee .env.example");
  }
  return (cached = r.data);
}
