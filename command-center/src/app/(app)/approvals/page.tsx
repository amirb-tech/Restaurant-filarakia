import { ApprovalCard } from "@/components/lists";
import { Empty, PageHead, Panel } from "@/components/ui/core";
import { atLeast, requireSession } from "@/lib/auth";
import { asUser } from "@/lib/db";
import { approvals } from "@/lib/queries";
export const metadata = { title: "Approvals" };
export default async function Page() {
  const s = await requireSession(), can = atLeast(s.role, "operator");
  const [open, past] = await asUser(s.user.id, async (q) => [await approvals(q, s.org.id, { pending: true }), await approvals(q, s.org.id, { pending: false, limit: 30 })]);
  return <div className="mx-auto max-w-3xl"><PageHead title="Approvals" note="Agents stop here before a sensitive action. Nothing happens until you approve it, and an agent can never approve its own request." />
    {open.length ? <div className="space-y-4">{open.map((a) => <ApprovalCard key={a.id} a={a} can={can} />)}</div> : <Panel><Empty title="Nothing is waiting for you" /></Panel>}
    {past.length > 0 && <section className="mt-10"><h2 className="mb-3 font-semibold">Decided</h2><div className="space-y-3">{past.map((a) => <ApprovalCard key={a.id} a={a} can={false} />)}</div></section>}</div>;
}
