import { redirect } from "next/navigation";
import { getUser } from "@/lib/auth";
import { Logo } from "@/components/logo";
import { LoginForm } from "./form";
export const metadata = { title: "Sign in" };
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const q = await searchParams;
  if (await getUser()) redirect("/");
  return <main className="flex min-h-dvh items-center justify-center p-5"><div className="w-full max-w-sm">
    <div className="mb-8 flex items-center gap-3"><Logo size={36} /><span className="text-lg font-semibold">AI Command Center</span></div>
    <LoginForm next={/^\/(?!\/|\\)/.test(q.next ?? "") ? q.next! : "/"} linkError={Boolean(q.error)} /></div></main>;
}
