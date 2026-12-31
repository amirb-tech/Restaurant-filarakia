import "./load-env";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { db } from "./lib/db";
import { beat, claimTask, housekeeping } from "./lib/engine/tick";
import { runTask } from "./lib/engine/run-task";

const id = `${hostname()}-${randomUUID().slice(0, 8)}`;
const CONCURRENCY = Number(process.env.WORKER_CONCURRENCY ?? 8), POLL = Number(process.env.WORKER_POLL_MS ?? 1500);
let stopping = false;
const running = new Set<Promise<void>>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function loop(name: string, fn: () => Promise<void>, every: number) {
  while (!stopping) {
    try { await fn(); } catch (e) { console.error(`[worker] ${name}:`, (e as Error).message); await sleep(3000); }
    await sleep(every);
  }
}
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => {
  if (stopping) process.exit(1);
  stopping = true;
  console.log(`[worker] stopping, ${running.size} task(s) in progress`);
  // Anything still running after the grace period is recovered by the lease mechanism.
  void Promise.race([Promise.allSettled(running), sleep(20_000)]).then(async () => { await db()`delete from worker_heartbeats where id = ${id}`.catch(() => {}); process.exit(0); });
});

console.log(`[worker] ${id} started, up to ${CONCURRENCY} tasks at once`);
void loop("heartbeat", () => beat(id), 10_000);
void loop("housekeeping", async () => { await housekeeping(); }, POLL);
void loop("tasks", async () => {
  while (running.size < CONCURRENCY && !stopping) {
    const c = await claimTask();
    if (!c) break;
    const p: Promise<void> = runTask(c).catch((e) => console.error("[worker] task", c.task_id, e)).finally(() => running.delete(p));
    running.add(p);
  }
}, POLL);
