import { Skeleton } from "@/components/ui/core";
export default function Loading() { return <div aria-label="Loading"><Skeleton className="mb-6 h-8 w-56" /><div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}</div><Skeleton className="h-96" /></div>; }
