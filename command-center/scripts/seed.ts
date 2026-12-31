import "../src/load-env";
import { createClient } from "@supabase/supabase-js";
import { asUser, db } from "../src/lib/db";
import { seedExample } from "../src/lib/seed";

/** Creates a demo login and the example organization. Usage: npm run db:seed */
const url = process.env.NEXT_PUBLIC_SUPABASE_URL!, email = process.env.SEED_EMAIL ?? "ceo@example.com", password = process.env.SEED_PASSWORD ?? "command-center";
const local = ["127.0.0.1", "localhost"].includes(new URL(url).hostname);
if (!local && !process.env.SEED_PASSWORD) { console.error("Set SEED_EMAIL and SEED_PASSWORD before seeding a hosted project."); process.exit(1); }

const sb = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
let r = await sb.auth.signInWithPassword({ email, password });
if (r.error) {
  const up = await sb.auth.signUp({ email, password, options: { data: { full_name: "Demo CEO" } } });
  if (up.error) { console.error("Could not create the user:", up.error.message); process.exit(1); }
  r = await sb.auth.signInWithPassword({ email, password });
  if (r.error) { console.error("User created. Confirm the email address, then run this again:", r.error.message); process.exit(1); }
}
const uid = r.data.user!.id;
const have = await db()`select o.id from organizations o join organization_members m on m.organization_id = o.id where m.user_id = ${uid} and o.name = 'Northwind Studio'`;
if (have.length) console.log("Already seeded.");
else {
  const id = await asUser(uid, async (sql) => (await sql`select create_organization('Northwind Studio', 'Help independent businesses look and work like the best in their field.', 'UTC') as id`)[0].id as string);
  await seedExample(uid, id);
  console.log("Seeded Northwind Studio.");
}
console.log(`Sign in with ${email}${local ? ` / ${password}` : ""}`);
await db().end();
process.exit(0);
