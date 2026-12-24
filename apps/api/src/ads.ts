import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { AD_COOLDOWN_SECONDS, AD_REWARD } from "../../../shared/game.ts";
import { type Accounts, credit, type Tx } from "./accounts.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { Schedule } from "./schedule.ts";

export type AdOptions = { videoUrl: string; linkUrl: string | null; seconds: number; dailyLimit: number };
type Options = { db: Db; accounts: Accounts; schedule: Schedule; ads: AdOptions };

const DAY = 86_400_000;
const VIEW_TTL = 30 * 60_000;
const completeBody = z.object({ id: z.uuid() });

/**
 * Rewarded sponsor videos hosted by us. A browser can always pretend it played the video, so the
 * server enforces what it can: real elapsed time, single use, cooldown and a daily cap.
 */
export function registerAds(app: FastifyInstance, { db, accounts, schedule, ads }: Options) {
  async function status(client: Pick<Tx, "adView">, userId: string) {
    const recent = await client.adView.findMany({
      where: { userId, completedAt: { gt: new Date(Date.now() - DAY) } },
      orderBy: { completedAt: "desc" },
      take: ads.dailyLimit,
    });
    const left = ads.dailyLimit - recent.length;
    const next = left
      ? (recent[0]?.completedAt?.getTime() ?? 0) + AD_COOLDOWN_SECONDS * 1000
      : recent.at(-1)!.completedAt!.getTime() + DAY;
    return { left, waitSeconds: Math.max(0, Math.ceil((next - Date.now()) / 1000)) };
  }

  app.get("/api/ads", async (req) => status(db, (await accounts.requireUser(req)).id));

  app.post("/api/ads/start", async (req) => {
    schedule.assertPlaying();
    const user = await accounts.requireSaved(req);
    if ((await status(db, user.id)).waitSeconds) throw new HttpError(429, "ad_wait");
    await db.adView.deleteMany({ where: { userId: user.id, completedAt: null } });
    const view = await db.adView.create({ data: { userId: user.id } });
    return { id: view.id, seconds: ads.seconds, videoUrl: ads.videoUrl, linkUrl: ads.linkUrl };
  });

  app.post("/api/ads/complete", async (req) => {
    const user = await accounts.requireUser(req);
    const { id } = completeBody.parse(req.body);
    await db.$transaction(async (tx) => {
      // Serialises completions per player so parallel requests cannot dodge the cooldown.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      if ((await status(tx, user.id)).waitSeconds) throw new HttpError(429, "ad_wait");
      const now = Date.now();
      const { count } = await tx.adView.updateMany({
        where: {
          id,
          userId: user.id,
          completedAt: null,
          startedAt: { lte: new Date(now - ads.seconds * 1000), gt: new Date(now - VIEW_TTL) },
        },
        data: { completedAt: new Date(now) },
      });
      if (!count) throw new HttpError(409, "ad_incomplete");
      await credit(tx, { key: `ad:${id}`, userId: user.id, amount: AD_REWARD, reason: "ad" });
    });
    return { profile: await accounts.profile(user.id), ads: await status(db, user.id) };
  });
}
