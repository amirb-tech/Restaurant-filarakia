import { redirect } from "next/navigation";
import { getSession, getUser } from "@/lib/auth";
import { Logo } from "@/components/logo";
import { OnboardingForm } from "./form";
export const metadata = { title: "Set up your organization" };
export default async function Page({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  if (!(await getUser())) redirect("/login");
  const add = Boolean((await searchParams).new);
  if (!add && (await getSession())) redirect("/");
  return <main className="flex min-h-dvh items-center justify-center p-5"><div className="w-full max-w-md"><Logo size={36} /><h1 className="mt-6 text-2xl font-semibold tracking-tight">Set up your organization</h1><p className="mt-1 mb-6 text-muted">You are the CEO. The Brain, which coordinates your agents, is created with it.</p><OnboardingForm cancel={add} /></div></main>;
}
