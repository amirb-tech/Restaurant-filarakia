"use client";
import { Button, Empty } from "@/components/ui/core";
export default function ErrorPage({ reset }: { error: Error; reset: () => void }) { return <Empty title="This page could not be loaded" action={<Button onClick={reset}>Try again</Button>}>The database may be unavailable. Your data is safe.</Empty>; }
