import Link from "next/link";
import { Button, Empty } from "@/components/ui/core";
export default function NotFound() { return <Empty className="min-h-[60vh] justify-center" title="Not found" action={<Button asChild><Link href="/">Go to the Command Center</Link></Button>}>It may have been deleted, or you may not have access to it.</Empty>; }
