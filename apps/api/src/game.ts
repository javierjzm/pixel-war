import websocket from "@fastify/websocket";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Accounts } from "./accounts.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { Schedule } from "./schedule.ts";
import { LiveMap, TILE_COUNT } from "./map.ts";

const tileId = z.coerce.number().int().min(0).max(TILE_COUNT - 1);
const paintBody = z.object({ tile: tileId });
const tileParams = z.object({ id: tileId });
const RANKING_TTL = 10_000;

type Options = { db: Db; accounts: Accounts; schedule: Schedule };

export async function registerGame(app: FastifyInstance, { db, accounts, schedule }: Options) {
  const map = new LiveMap();
  await map.load(db);
  await app.register(websocket, { options: { maxPayload: 1024 } });

  app.get("/api/live", { websocket: true }, (socket) => {
    let alive = true;
    map.clients.add(socket);
    const heartbeat = setInterval(() => {
      if (!alive) return socket.terminate();
      alive = false;
      socket.ping();
    }, 30_000);
    socket.on("pong", () => (alive = true));
    socket.on("error", () => socket.terminate());
    socket.on("close", () => {
      clearInterval(heartbeat);
      map.clients.delete(socket);
    });
  });
  app.addHook("preClose", async () => map.close());

  app.get("/api/map", async (_req, reply) =>
    reply
      .header("content-type", "application/octet-stream")
      .header("content-encoding", "gzip")
      .header("cache-control", "no-store")
      .send(await map.snapshot()),
  );

  app.get("/api/tiles/:id", async (req) => {
    const { id } = tileParams.parse(req.params);
    const cell = await db.cell.findUnique({ where: { id }, include: { user: { select: { username: true } } } });
    return cell ? { country: cell.country, username: cell.user?.username ?? null, paintedAt: cell.paintedAt } : null;
  });

  app.post("/api/paint", { config: { rateLimit: { max: 600, timeWindow: "1 minute" } } }, async (req) => {
    schedule.assertPlaying();
    const user = await accounts.requireUser(req);
    const { tile } = paintBody.parse(req.body);

    // Any failure rolls everything back, so a rejected paint is never charged.
    const result = await db.$transaction(async (tx) => {
      const [spent] = await tx.$queryRaw<{ balance: number }[]>`
        UPDATE "User" SET "balance" = "balance" - 1
        WHERE "id" = ${user.id}::uuid AND "balance" > 0
        RETURNING "balance"`;
      if (!spent) throw new HttpError(402, "no_paints");
      const changed = await tx.$executeRaw`
        INSERT INTO "Cell" ("id", "country", "userId") VALUES (${tile}, ${user.country}, ${user.id}::uuid)
        ON CONFLICT ("id") DO UPDATE
          SET "country" = EXCLUDED."country", "userId" = EXCLUDED."userId", "paintedAt" = now()
          WHERE "Cell"."country" <> EXCLUDED."country"`;
      if (!changed) throw new HttpError(409, "already_yours");
      const paint = await tx.paint.create({ data: { cell: tile, country: user.country, userId: user.id } });
      return { paintId: Number(paint.id), balance: spent.balance };
    });

    map.set(tile, user.country, result.paintId);
    return { balance: result.balance };
  });

  type PlayerRow = { username: string; country: string; tiles: number };
  const players = cached(
    () => db.$queryRaw<PlayerRow[]>`
        SELECT u."username", u."country", c."tiles"
        FROM (SELECT "userId", count(*)::int AS "tiles" FROM "Cell" WHERE "userId" IS NOT NULL
              GROUP BY "userId" ORDER BY "tiles" DESC, "userId" LIMIT 100) c
        JOIN "User" u ON u."id" = c."userId" AND u."bannedAt" IS NULL
        ORDER BY c."tiles" DESC, u."username"`,
  );
  app.get("/api/ranking/players", players);

  type CountryRow = { country: string; tiles: number };
  const countries = cached(
    () => db.$queryRaw<CountryRow[]>`
      SELECT "country", count(*)::int AS "tiles" FROM "Cell" GROUP BY "country" ORDER BY "tiles" DESC, "country"`,
  );
  /** Final podium. More than one winner only if they tie. */
  app.get("/api/result", async () => {
    if (!schedule.hasEnded()) throw new HttpError(403, "not_ended");
    const rows = await countries();
    return { winners: rows.filter(({ tiles }) => tiles === rows[0]!.tiles), podium: rows.slice(0, 3) };
  });
}

/** Shares one query among everybody who asks within a few seconds. */
function cached<T>(load: () => Promise<T>) {
  let last: { at: number; value: Promise<T> } | null = null;
  return () => {
    if (!last || Date.now() - last.at > RANKING_TTL) {
      const value = load();
      last = { at: Date.now(), value };
      value.catch(() => (last = null));
    }
    return last.value;
  };
}
