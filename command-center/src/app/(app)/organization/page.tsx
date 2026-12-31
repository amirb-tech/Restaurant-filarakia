import { Plus } from "lucide-react";
import Link from "next/link";
import { OrgChart } from "@/components/org-chart";
import { Button, PageHead } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { departments, liveAgents } from "@/lib/queries";
export const metadata = { title: "Organization" };
export default async function Page() {
  const s = await requireSession(), admin = atLeast(s.role, "admin");
  const [agents, depts] = await asUser(s.user.id, async (q) => [await liveAgents(q, s.org.id), await departments(q, s.org.id)] as const);
  return <><PageHead title="Organization" note={admin ? "Drag an agent onto a manager or department to move it, or pull a line from one agent to another. Select a line to remove it." : "Select an agent to open its profile."}>{admin && <Button asChild variant="primary"><Link href="/agents/new"><Plus />New agent</Link></Button>}</PageHead><OrgChart ceo={s.user.name || "You"} agents={agents} departments={depts} can={admin} /></>;
}
