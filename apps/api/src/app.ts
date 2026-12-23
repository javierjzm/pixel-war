import { createHash, randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import type { Db } from "./db.ts";
import { Prisma } from "./generated/prisma/client.ts";
import type { Locale, SendLink } from "./mail.ts";

const HOUR = 3_600_000;
const LINK_TTL = 24 * HOUR;
const SESSION_TTL = 60 * 24 * HOUR;
const SIGNUP_REWARD = 10;
const STORY_REWARD = 10;
const COOKIE = "session";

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

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const newToken = () => randomBytes(32).toString("base64url");
const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

type Options = { db: Db; sendLink: SendLink; publicUrl: string; logger?: boolean; rateLimits?: boolean };

export async function buildApp({ db, sendLink, publicUrl, logger = false, rateLimits = true }: Options) {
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

  async function credit(tx: Prisma.TransactionClient, userId: string, amount: number, reason: string) {
    const { count } = await tx.ledgerEntry.createMany({
      data: { key: `${reason}:${userId}`, userId, amount, reason },
      skipDuplicates: true,
    });
    if (count) await tx.user.update({ where: { id: userId }, data: { balance: { increment: amount } } });
    return count > 0;
  }

  async function currentUser(req: FastifyRequest) {
    const token = req.cookies[COOKIE];
    if (!token) return null;
    const session = await db.session.findUnique({ where: { hash: sha256(token) }, include: { user: true } });
    return session && session.expiresAt > new Date() ? session.user : null;
  }

  async function profile(userId: string) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: { ledger: { where: { reason: "story" }, take: 1 } },
    });
    return {
      username: user.username,
      country: user.country,
      balance: user.balance,
      storyRewarded: user.ledger.length > 0,
    };
  }

  const unauthorized = (reply: FastifyReply) => reply.code(401).send({ error: "unauthorized" });

  app.get("/api/health", async () => {
    await db.$queryRaw`SELECT 1`;
    return { ok: true };
  });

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
      await credit(tx, link.userId, SIGNUP_REWARD, "signup");
      await tx.session.deleteMany({ where: { userId: link.userId, expiresAt: { lt: new Date() } } });
      await tx.session.create({
        data: { hash: sha256(session), userId: link.userId, expiresAt: new Date(Date.now() + SESSION_TTL) },
      });
      return link.userId;
    });
    if (!userId) return reply.code(410).send({ error: "link_expired" });
    reply.setCookie(COOKIE, session, { ...cookieOptions, maxAge: SESSION_TTL / 1000 });
    return profile(userId);
  });

  app.get("/api/me", async (req, reply) => {
    const user = await currentUser(req);
    return user ? profile(user.id) : unauthorized(reply);
  });

  app.post("/api/logout", async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await db.session.deleteMany({ where: { hash: sha256(token) } });
    return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
  });

  app.post("/api/rewards/story", async (req, reply) => {
    const user = await currentUser(req);
    if (!user) return unauthorized(reply);
    await db.$transaction((tx) => credit(tx, user.id, STORY_REWARD, "story"));
    return profile(user.id);
  });

  return app;
}
