import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { type Accounts, credit, sha256 } from "./accounts.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import { useRawJson } from "./rawJson.ts";

export type InstagramOptions = { username: string; accessToken: string; appSecret: string; verifyToken: string };
type Options = { db: Db; accounts: Accounts; publicUrl: string; instagram: InstagramOptions | null };

const API = "https://graph.instagram.com";
const VERSION = "v27.0";
const REWARD = 10;
const HOUR = 3_600_000;
const CODE_TTL = 48 * HOUR;
const REFRESH_EVERY = 7 * 24 * HOUR;
// Without letters and digits that look alike.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const newCode = () => Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const claimBody = z.object({
  code: z.string().max(40).transform((code) => code.toUpperCase().replace(/[^A-Z0-9]/g, "")),
});
const verifyQuery = z.object({
  "hub.mode": z.literal("subscribe"),
  "hub.verify_token": z.string(),
  "hub.challenge": z.string().regex(/^\w{1,200}$/),
});
const webhookBody = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: z.string(),
      messaging: z
        .array(
          z.object({
            sender: z.object({ id: z.string() }),
            message: z
              .object({
                is_echo: z.boolean().optional(),
                attachments: z.array(z.object({ type: z.string() })).optional(),
              })
              .optional(),
          }),
        )
        .default([]),
    }),
  ),
});

/** Paints for sharing a story: checked through Instagram when it is configured, on trust otherwise. */
export async function registerStory(app: FastifyInstance, { db, accounts, publicUrl, instagram }: Options) {
  const limit = { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } };

  app.post("/api/rewards/story", limit, async (req) => {
    const user = await accounts.requireSaved(req);
    if (!user.gifts) throw new HttpError(403, "gift_limit");
    const code = instagram && claimBody.parse(req.body).code;
    const key = `story:${user.id}`;
    await db.$transaction(async (tx) => {
      // One claim at a time per player, so a second code is never used up for nothing.
      await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
      if (await tx.ledgerEntry.findUnique({ where: { key } })) return;
      if (code !== null) {
        const { count } = await tx.storyClaim.updateMany({
          where: { codeHash: sha256(code), claimedAt: null, expiresAt: { gt: new Date() } },
          data: { claimedAt: new Date() },
        });
        if (!count) throw new HttpError(410, "story_code");
      }
      await credit(tx, { key, userId: user.id, amount: REWARD, reason: "story" });
    });
    return accounts.profile(user.id);
  });

  if (!instagram) return;
  const source = sha256(instagram.accessToken);

  const accessToken = async () =>
    (await db.instagramToken.findUnique({ where: { source } }))?.value ?? instagram.accessToken;

  async function refreshToken() {
    const saved = await db.instagramToken.findUnique({ where: { source } });
    if (saved && saved.refreshedAt > new Date(Date.now() - REFRESH_EVERY)) return;
    const query = new URLSearchParams({ grant_type: "ig_refresh_token", access_token: await accessToken() });
    const res = await fetch(`${API}/refresh_access_token?${query}`, { signal: AbortSignal.timeout(15_000) });
    // Tokens younger than 24 hours cannot be renewed yet: the next round will do it.
    if (!res.ok) throw new Error(`Instagram token refresh: HTTP ${res.status}`);
    const { access_token: value } = z.object({ access_token: z.string().min(1) }).parse(await res.json());
    await db.instagramToken.upsert({
      where: { source },
      create: { source, value },
      update: { value, refreshedAt: new Date() },
    });
  }

  async function sendCode(recipient: string, code: string) {
    const shown = `${code.slice(0, 4)}-${code.slice(4)}`;
    const text = [
      `¡Gracias por compartir! Tu código: ${shown}`,
      `Escríbelo en ${publicUrl}/#codigo=${code} para recibir ${REWARD} pintadas. Caduca en 48 horas.`,
      "",
      `Thanks for sharing! Enter code ${shown} on the site to get ${REWARD} paints. It expires in 48 hours.`,
      "",
      "Mensaje automático · Automated message",
    ].join("\n");
    const res = await fetch(`${API}/${VERSION}/me/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken()}`, "content-type": "application/json" },
      body: JSON.stringify({ recipient: { id: recipient }, message: { text } }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Instagram message: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  }

  async function onMention(senderId: string) {
    const sender = sha256(senderId);
    const code = newCode();
    const data = { codeHash: sha256(code), expiresAt: new Date(Date.now() + CODE_TTL) };
    // Repeated notices and further stories change nothing while a code is alive or once it was used.
    const created = await db.storyClaim.createMany({ data: { sender, ...data }, skipDuplicates: true });
    const renewed =
      created.count ||
      (await db.storyClaim.updateMany({ where: { sender, claimedAt: null, expiresAt: { lt: new Date() } }, data }))
        .count;
    if (!renewed) return;
    try {
      await sendCode(senderId, code);
    } catch (error) {
      // Expired at once, so that Instagram's retry gets a new code.
      await db.storyClaim.updateMany({ where: { codeHash: data.codeHash }, data: { expiresAt: new Date(0) } });
      throw error;
    }
  }

  const maintain = async () => {
    await db.storyClaim.deleteMany({
      where: { claimedAt: null, expiresAt: { lt: new Date(Date.now() - CODE_TTL) } },
    });
    await refreshToken();
  };
  const run = () => void maintain().catch((error) => app.log.error(error));
  const timer = setInterval(run, 12 * HOUR).unref();
  app.addHook("onListen", async () => run());
  app.addHook("onClose", async () => clearInterval(timer));

  app.get("/api/instagram/webhook", async (req, reply) => {
    const query = verifyQuery.parse(req.query);
    if (query["hub.verify_token"] !== instagram.verifyToken) throw new HttpError(403, "bad_token");
    return reply.type("text/plain").send(query["hub.challenge"]);
  });

  await app.register(async (scope) => {
    useRawJson(scope);
    scope.post("/api/instagram/webhook", { config: { rateLimit: false } }, async (req) => {
      const body = req.body as Buffer;
      const expected = `sha256=${createHmac("sha256", instagram.appSecret).update(body).digest("hex")}`;
      const received = Buffer.from(String(req.headers["x-hub-signature-256"]));
      if (received.length !== expected.length || !timingSafeEqual(received, Buffer.from(expected))) {
        throw new HttpError(400, "bad_signature");
      }
      const { entry } = webhookBody.parse(JSON.parse(body.toString("utf8")));
      const senders = entry.flatMap(({ id, messaging }) =>
        messaging
          .filter(({ sender, message }) => sender.id !== id && !message?.is_echo)
          .filter(({ message }) => message?.attachments?.some(({ type }) => type === "story_mention"))
          .map(({ sender }) => sender.id),
      );
      const results = await Promise.allSettled([...new Set(senders)].map(onMention));
      const failed = results.filter((result) => result.status === "rejected");
      for (const { reason } of failed) req.log.error(reason);
      // Any other answer than 200 makes Instagram send the notice again.
      if (failed.length) throw new HttpError(503, "try_again");
      return { received: true };
    });
  });
}
