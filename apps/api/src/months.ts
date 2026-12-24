import type { FastifyInstance } from "fastify";
import type { Months } from "../../../shared/game.ts";
import { cached } from "./cached.ts";
import type { Db } from "./db.ts";
import type { Schedule } from "./schedule.ts";

type Month = { month: string; startsAt: Date; endsAt: Date };
type Standing = { country: string; paints: number };

// Paints under way at midnight belong to the old month and may take a moment to be saved.
const SETTLE_MS = 60_000;

/**
 * Winner of each month, worked out from the history of paints. Nothing has to run at midnight: a
 * server that was down then gets the same answer later.
 */
export async function registerMonths(app: FastifyInstance, { db, schedule }: { db: Db; schedule: Schedule }) {
  const { startsAt, endsAt } = schedule;
  const calendar = await db.$queryRaw<Month[]>`
    SELECT to_char(m, 'YYYY-MM') AS "month",
           GREATEST(m AT TIME ZONE 'Europe/Madrid', ${startsAt}::timestamptz) AS "startsAt",
           LEAST((m + interval '1 month') AT TIME ZONE 'Europe/Madrid', ${endsAt}::timestamptz) AS "endsAt"
    FROM generate_series(
      date_trunc('month', ${startsAt}::timestamptz AT TIME ZONE 'Europe/Madrid'),
      ${endsAt}::timestamptz AT TIME ZONE 'Europe/Madrid' - interval '1 second',
      interval '1 month') m`;

  const standings = ({ startsAt: from, endsAt: to }: Month) => db.$queryRaw<Standing[]>`
    SELECT "country", count(*)::int AS "paints" FROM "Paint"
    WHERE "createdAt" >= ${from}::timestamptz AND "createdAt" < ${to}::timestamptz
    GROUP BY "country" ORDER BY "paints" DESC, "country"`;

  // The past does not change, so each month is counted once.
  const closed = new Map<string, Standing[]>();

  const load = async (): Promise<Months> => {
    const now = Date.now();
    const winners: Months["winners"] = [];
    for (const month of calendar) {
      if (month.endsAt.getTime() + SETTLE_MS > now) break;
      const rows = closed.get(month.month) ?? (await standings(month));
      closed.set(month.month, rows);
      const paints = rows[0]?.paints;
      if (paints) winners.unshift({ month: month.month, countries: rows.filter((r) => r.paints === paints).map((r) => r.country), paints });
    }
    const month = calendar.find((m) => m.startsAt.getTime() <= now && now < m.endsAt.getTime());
    const current = month && { month: month.month, endsAt: month.endsAt.toISOString(), standings: await standings(month) };
    return { current: current ?? null, winners };
  };
  app.get("/api/months", cached(load));
}
