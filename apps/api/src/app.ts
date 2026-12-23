import { randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify from "fastify";
import { z } from "zod";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import type { PublicConfig } from "../../../shared/game.ts";
import { createAccounts, credit, SESSION_COOKIE as COOKIE, sha256 } from "./accounts.ts";
import { type AdOptions, registerAds } from "./ads.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import { registerGame } from "./game.ts";
import { Prisma } from "./generated/prisma/client.ts";
import type { Locale, SendLink } from "./mail.ts";
import { registerShop, type StripeOptions } from "./shop.ts";

const HOUR = 3_600_000;
const LINK_TTL = 24 * HOUR;
const SESSION_TTL = 60 * 24 * HOUR;
const SIGNUP_REWARD = 10;
const STORY_REWARD = 10;

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const locale = z.enum(["es", "en"]).default("es");
const registerBody = z.object({
  username: z.string().trim().normalize("NFKC").regex(/^[\p{L}\p{N}_.-]{3,20}$/u),
  email,
  country: z.string().refine((c) => COUNTRY_CODES.includes(c)),
  locale,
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
  ads?: AdOptions | null;
  logger?: boolean;
  rateLimits?: boolean;
};

export async function buildApp(options: Options) {
  const { db, sendLink, publicUrl, startsAt, stripe = null, ads = null, logger = false, rateLimits = true } = options;
  const accounts = createAccounts(db);
  const assertStarted = () => {
    if (Date.now() < startsAt.getTime()) throw new HttpError(403, "not_started");
  };
  // Only Caddy can reach this process, and it overwrites X-Forwarded-For.
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 16_384 });
  await app.register(cookie);
  if (rateLimits) await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });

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

  app.get("/api/health", async () => {
    await db.$queryRaw`SELECT 1`;
    return { ok: true };
  });

  app.get("/api/config", async (): Promise<PublicConfig> => ({
    startsAt: startsAt.toISOString(),
    now: new Date().toISOString(),
    shop: stripe !== null,
    ads: ads && { dailyLimit: ads.dailyLimit },
  }));

  app.post("/api/register", mailLimit, async (req, reply) => {
    const body = registerBody.parse(req.body);
    const usernameKey = body.username.toLowerCase();

    const holder = await db.user.findUnique({ where: { usernameKey } });
    if (holder && holder.email !== body.email) {
      // Names reserved by accounts that never activated are released after the link expires.
      const { count } = await db.user.deleteMany({
        where: { id: holder.id, verifiedAt: null, createdAt: { lt: new Date(Date.now() - LINK_TTL) } },
      });
      if (!count) return reply.code(409).send({ error: "username_taken" });
    }

    const data = { username: body.username, usernameKey, country: body.country };
    let user = await db.user.findUnique({ where: { email: body.email } });
    try {
      if (!user) user = await db.user.create({ data: { ...data, email: body.email } });
      else if (!user.verifiedAt) user = await db.user.update({ where: { id: user.id }, data });
    } catch (error) {
      if (isUniqueViolation(error)) return reply.code(409).send({ error: "username_taken" });
      throw error;
    }
    // Same answer whether or not the address already had an account.
    await mailLink(user, body.locale);
    return reply.code(202).send({ ok: true });
  });

  app.post("/api/login", mailLimit, async (req, reply) => {
    const body = loginBody.parse(req.body);
    const user = await db.user.findUnique({ where: { email: body.email } });
    // Not awaited: response time must not reveal whether the account exists.
    if (user) void mailLink(user, body.locale).catch((error) => req.log.error(error));
    return reply.code(202).send({ ok: true });
  });

  app.post("/api/verify", async (req, reply) => {
    const { token } = verifyBody.parse(req.body);
    const session = newToken();
    const userId = await db.$transaction(async (tx) => {
      const link = await tx.loginToken.findUnique({ where: { hash: sha256(token) } });
      if (!link || link.expiresAt < new Date()) return null;
      // The delete decides the winner if the link is used twice at once.
      const { count } = await tx.loginToken.deleteMany({ where: { hash: link.hash } });
      if (!count) return null;
      await tx.user.updateMany({ where: { id: link.userId, verifiedAt: null }, data: { verifiedAt: new Date() } });
      await credit(tx, {
        key: `signup:${link.userId}`,
        userId: link.userId,
        amount: SIGNUP_REWARD,
        reason: "signup",
      });
      await tx.session.deleteMany({ where: { userId: link.userId, expiresAt: { lt: new Date() } } });
      await tx.session.create({
        data: { hash: sha256(session), userId: link.userId, expiresAt: new Date(Date.now() + SESSION_TTL) },
      });
      return link.userId;
    });
    if (!userId) return reply.code(410).send({ error: "link_expired" });
    reply.setCookie(COOKIE, session, { ...cookieOptions, maxAge: SESSION_TTL / 1000 });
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
    await db.$transaction((tx) =>
      credit(tx, { key: `story:${user.id}`, userId: user.id, amount: STORY_REWARD, reason: "story" }),
    );
    return accounts.profile(user.id);
  });

  await registerGame(app, { db, accounts, assertStarted });
  if (ads) registerAds(app, { db, accounts, assertStarted, ads });
  if (stripe) await registerShop(app, { db, accounts, assertStarted, publicUrl, stripe });

  return app;
}
