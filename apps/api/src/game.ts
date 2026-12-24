import websocket from "@fastify/websocket";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MAX_TILES_PER_PAINT } from "../../../shared/game.ts";
import type { Accounts } from "./accounts.ts";
import { cached } from "./cached.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { Schedule } from "./schedule.ts";
import { LiveMap, TILE_COUNT } from "./map.ts";

const tileId = z.coerce.number().int().min(0).max(TILE_COUNT - 1);
const paintBody = z.object({ tiles: z.array(tileId).min(1).max(MAX_TILES_PER_PAINT) });
const tileParams = z.object({ id: tileId });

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
    // Everybody locks tiles in the same order, so overlapping strokes wait for each other instead of deadlocking.
    const tiles = [...new Set(paintBody.parse(req.body).tiles)].sort((a, b) => a - b);

    // Any failure rolls everything back, so a rejected paint is never charged.
    const { painted, balance } = await db.$transaction(async (tx) => {
      const [before] = await tx.$queryRaw<{ balance: number }[]>`
        SELECT "balance" FROM "User" WHERE "id" = ${user.id}::uuid FOR NO KEY UPDATE`;
      if (!before?.balance) throw new HttpError(402, "no_paints");
      // Tiles that already have this flag are left out, and are not charged.
      const painted = await tx.$queryRaw<{ id: bigint; cell: number }[]>`
        WITH "changed" AS (
          INSERT INTO "Cell" ("id", "country", "userId")
          SELECT "tile", ${user.country}, ${user.id}::uuid FROM unnest(${tiles}::int[]) AS "tile" ORDER BY "tile"
          ON CONFLICT ("id") DO UPDATE
            SET "country" = EXCLUDED."country", "userId" = EXCLUDED."userId", "paintedAt" = now()
            WHERE "Cell"."country" <> EXCLUDED."country"
          RETURNING "id"
        )
        INSERT INTO "Paint" ("cell", "country", "userId")
        SELECT "id", ${user.country}, ${user.id}::uuid FROM "changed"
        RETURNING "id", "cell"`;
      if (!painted.length) throw new HttpError(409, "already_yours");
      if (painted.length > before.balance) throw new HttpError(402, "no_paints");
      const { balance } = await tx.user.update({
        where: { id: user.id },
        data: { balance: { decrement: painted.length } },
        select: { balance: true },
      });
      return { painted, balance };
    });

    for (const { id, cell } of painted) map.set(cell, user.country, Number(id));
    return { balance, painted: painted.map(({ cell }) => cell) };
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
