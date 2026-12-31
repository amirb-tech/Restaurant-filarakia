import "../src/load-env";
process.env.ENCRYPTION_KEY ||= Buffer.alloc(32, 7).toString("base64");
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "unused-in-unit-tests";
process.env.DATABASE_URL ||= "postgresql://command_center_app:command-center-local@127.0.0.1:54322/postgres";
process.env.ANTHROPIC_API_KEY = "mock-key"; // tests never call the real API
process.env.HEARTBEAT_MS = "150";
if (!/127\.0\.0\.1|localhost/.test(process.env.DATABASE_URL)) throw new Error("Tests only run against a local database");
