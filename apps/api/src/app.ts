import { randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { z } from "zod";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import type { PublicConfig } from "../../../shared/game.ts";
import { assertHuman, canonicalEmail, type CaptchaOptions, isDisposable, networkOf } from "./abuse.ts";
import { createAccounts, credit, SESSION_COOKIE as COOKIE, sha256, type Tx } from "./accounts.ts";
import { type AdOptions, registerAds } from "./ads.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import { registerGame } from "./game.ts";
import { Prisma } from "./generated/prisma/client.ts";
import type { Locale, SendLink } from "./mail.ts";
import { type PayPalOptions, registerPayPal } from "./paypal.ts";
import { registerShop, type StripeOptions } from "./shop.ts";

const HOUR = 3_600_000;
const LINK_TTL = 24 * HOUR;
const SESSION_TTL = 60 * 24 * HOUR;
const DEVICE_COOKIE = "device";
const DEVICE_TTL = 365 * 24 * HOUR;
const GIFT_WINDOW = 24 * HOUR;
const SIGNUP_REWARD = 10;
const STORY_REWARD = 10;

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const locale = z.enum(["es", "en"]).default("es");
const registerBody = z.object({
  username: z.string().trim().normalize("NFKC").regex(/^[\p{L}\p{N}_.-]{3,20}$/u),
  email,
  country: z.string().refine((c) => COUNTRY_CODES.includes(c)),
  locale,
  captcha: z.string().max(2048).optional(),
});
const loginBody = z.object({ email, locale });
const verifyBody = z.object({ token: z.string().min(20).max(100) });

const newToken = () => randomBytes(32).toString("base64url");
const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

type Options = {
  db: Db;
  sendLink: SendLink;
  publicUrl: string;
  startsAt: Date;
  stripe?: StripeOptions | null;
  paypal?: PayPalOptions | null;
  ads?: AdOptions | null;
  captcha?: CaptchaOptions | null;
  /** Accounts per network and day that receive the free paints. */
  giftsPerNetwork?: number;
  logger?: boolean;
  rateLimits?: boolean;
};

export async function buildApp(options: Options) {
  const { db, sendLink, publicUrl, startsAt, stripe = null, paypal = null, ads = null, captcha = null } = options;
  const { giftsPerNetwork = 4, logger = false, rateLimits = true } = options;
  const accounts = createAccounts(db);
  const assertStarted = () => {
    if (Date.now() < startsAt.getTime()) throw new HttpError(403, "not_started");
  };
  // Only Caddy can reach this process, and it overwrites X-Forwarded-For.
  // Request logs are off: they would keep visitor IPs for ever. Errors are still logged.
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 16_384, disableRequestLogging: true });
  await app.register(cookie);
  if (rateLimits) {
    await app.register(rateLimit, { max: 120, timeWindow: "1 minute", keyGenerator: (req) => networkOf(req.ip) });
  }

  const cookieOptions = {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: publicUrl.startsWith("https:"),
  } as const;
  const mailLimit = { config: { rateLimit: { max: 8, timeWindow: "10 minutes" } } };

  app.setErrorHandler((error: Error & { statusCode?: number }, req, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: "invalid", field: error.issues[0]?.path[0] ?? null });
    }
    if (error instanceof HttpError) return reply.code(error.statusCode).send({ error: error.code });
    const status = error.statusCode ?? 500;
    if (status >= 500) req.log.error(error);
    return reply.code(status).send({ error: status === 429 ? "rate_limited" : "error" });
  });

  async function mailLink(user: { id: string; email: string }, lang: Locale) {
    // At most one live link per minute per account, so nobody can flood an inbox.
    const recent = await db.loginToken.findFirst({
      where: { userId: user.id, expiresAt: { gt: new Date(Date.now() + LINK_TTL - 60_000) } },
    });
    if (recent) return;
    const token = newToken();
    const hash = sha256(token);
    await db.$transaction([
      db.loginToken.deleteMany({ where: { userId: user.id } }),
      db.loginToken.create({
        data: { hash, userId: user.id, expiresAt: new Date(Date.now() + LINK_TTL) },
      }),
    ]);
    try {
      // The token goes in the fragment: it never reaches access logs or Referer headers.
      await sendLink(user.email, `${publicUrl}/#entrar=${token}`, lang);
    } catch (error) {
      await db.loginToken.deleteMany({ where: { hash } });
      throw error;
    }
  }

  /** First activation: decides whether the account gets the free paints. */
  async function grantGifts(tx: Tx, userId: string, device: string, network: string) {
    // Serialises activations from one network so parallel requests cannot exceed the limit.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${network}, 0))`;
    const browser = await tx.device.findUnique({ where: { hash: device } });
    const neighbours = await tx.user.count({
      where: { network, gifts: true, verifiedAt: { gt: new Date(Date.now() - GIFT_WINDOW) }, id: { not: userId } },
    });
    const gifts = (!browser || browser.userId === userId) && neighbours < giftsPerNetwork;
    await tx.user.update({ where: { id: userId }, data: { gifts, network } });
    if (gifts) await credit(tx, { key: `signup:${userId}`, userId, amount: SIGNUP_REWARD, reason: "signup" });
  }

  // Networks are personal data: kept only while the daily limit needs them.
  const forgetNetworks = () =>
    db.user.updateMany({
      where: { network: { not: null }, verifiedAt: { lt: new Date(Date.now() - GIFT_WINDOW) } },
      data: { network: null },
    });
  const cleaner = setInterval(() => void forgetNetworks().catch((error) => app.log.error(error)), HOUR).unref();
  app.addHook("onReady", async () => void (await forgetNetworks()));
  app.addHook("onClose", async () => clearInterval(cleaner));

  app.get("/api/health", async () => {
    await db.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  app.get("/api/config", async (): Promise<PublicConfig> => ({
    startsAt: startsAt.toISOString(),
    now: new Date().toISOString(),
    shop: stripe || paypal ? { paypal: paypal !== null, card: stripe !== null } : null,
    ads: ads && { dailyLimit: ads.dailyLimit },
    captcha: captcha && captcha.siteKey,
  }));

  app.post("/api/register", mailLimit, async (req, reply) => {
    const body = registerBody.parse(req.body);
    if (isDisposable(body.email)) throw new HttpError(400, "disposable_email");
    if (captcha) await assertHuman(captcha, body.captcha);
    const usernameKey = body.username.toLowerCase();
    const emailKey = canonicalEmail(body.email);

    const holder = await db.user.findUnique({ where: { usernameKey } });
    if (holder && holder.emailKey !== emailKey) {
      // Names reserved by accounts that never activated are released after the link expires.
      const { count } = await db.user.deleteMany({
        where: { id: holder.id, verifiedAt: null, createdAt: { lt: new Date(Date.now() - LINK_TTL) } },
      });
      if (!count) return reply.code(409).send({ error: "username_taken" });
    }

    const data = { username: body.username, usernameKey, country: body.country, email: body.email, emailKey };
    let user = await db.user.findUnique({ where: { emailKey } });
    try {
      if (!user) user = await db.user.create({ data });
      else if (!user.verifiedAt) user = await db.user.update({ where: { id: user.id }, data });
    } catch (error) {
      if (isUniqueViolation(error)) return reply.code(409).send({ error: "username_taken" });
      throw error;
    }
    // Same answer whether or not the address already had an account. The link always goes to the
    // address on file, so an alias can never open somebody else's account.
    await mailLink(user, body.locale);
    return reply.code(202).send({ ok: true });
  });

  app.post("/api/login", mailLimit, async (req, reply) => {
    const body = loginBody.parse(req.body);
    const user = await db.user.findUnique({ where: { emailKey: canonicalEmail(body.email) } });
    // Not awaited: response time must not reveal whether the account exists.
    if (user) void mailLink(user, body.locale).catch((error) => req.log.error(error));
    return reply.code(202).send({ ok: true });
  });

  app.post("/api/verify", async (req, reply) => {
    const { token } = verifyBody.parse(req.body);
    const session = newToken();
    const device = req.cookies[DEVICE_COOKIE] || newToken();
    const userId = await db.$transaction(async (tx) => {
      const link = await tx.loginToken.findUnique({ where: { hash: sha256(token) } });
      if (!link || link.expiresAt < new Date()) return null;
      // The delete decides the winner if the link is used twice at once.
      const { count } = await tx.loginToken.deleteMany({ where: { hash: link.hash } });
      if (!count) return null;
      const activated = await tx.user.updateMany({
        where: { id: link.userId, verifiedAt: null },
        data: { verifiedAt: new Date() },
      });
      if (activated.count) await grantGifts(tx, link.userId, sha256(device), networkOf(req.ip));
      // Logging in marks the browser too; it stays tied to its first account.
      await tx.device.createMany({ data: { hash: sha256(device), userId: link.userId }, skipDuplicates: true });
      await tx.session.deleteMany({ where: { userId: link.userId, expiresAt: { lt: new Date() } } });
      await tx.session.create({
        data: { hash: sha256(session), userId: link.userId, expiresAt: new Date(Date.now() + SESSION_TTL) },
      });
      return link.userId;
    });
    if (!userId) return reply.code(410).send({ error: "link_expired" });
    reply.setCookie(COOKIE, session, { ...cookieOptions, maxAge: SESSION_TTL / 1000 });
    reply.setCookie(DEVICE_COOKIE, device, { ...cookieOptions, maxAge: DEVICE_TTL / 1000 });
    return accounts.profile(userId);
  });

  app.get("/api/me", async (req) => accounts.profile((await accounts.requireUser(req)).id));

  app.post("/api/logout", async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await db.session.deleteMany({ where: { hash: sha256(token) } });
    return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
  });

  app.post("/api/rewards/story", async (req) => {
    const user = await accounts.requireUser(req);
    if (!user.gifts) throw new HttpError(403, "gift_limit");
    await db.$transaction((tx) =>
      credit(tx, { key: `story:${user.id}`, userId: user.id, amount: STORY_REWARD, reason: "story" }),
    );
    return accounts.profile(user.id);
  });

  await registerGame(app, { db, accounts, assertStarted });
  if (ads) registerAds(app, { db, accounts, assertStarted, ads });
  if (stripe) await registerShop(app, { db, accounts, assertStarted, publicUrl, stripe });
  if (paypal) await registerPayPal(app, { db, accounts, assertStarted, publicUrl, paypal });

  return app;
}
