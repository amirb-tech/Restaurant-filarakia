import { CronExpressionParser } from "cron-parser";
export function nextRun(cron: string, tz: string, after = new Date()): Date {
  return CronExpressionParser.parse(cron, { tz, currentDate: after }).next().toDate();
}
export function validTimezone(tz: string) { try { new Intl.DateTimeFormat("en", { timeZone: tz }); return true; } catch { return false; } }
/** "07:30" and weekdays [1..5] to cron. No days means every day. */
export function dailyCron(time: string, days: number[] = []): string {
  const m = time.match(/^([01]\d|2[0-3]):([0-5]\d)$/);
  if (!m) throw new Error("Use a time such as 07:30");
  return `${Number(m[2])} ${Number(m[1])} * * ${days.length && days.length < 7 ? [...days].sort().join(",") : "*"}`;
}
export function parseDailyCron(cron: string): { time: string; days: number[] } {
  const [min, hour, , , dow] = cron.split(" ");
  return { time: `${hour.padStart(2, "0")}:${min.padStart(2, "0")}`, days: dow === "*" ? [] : dow.split(",").map(Number) };
}
