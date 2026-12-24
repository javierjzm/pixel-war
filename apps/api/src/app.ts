import { randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import { z } from "zod";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { DEFAULT_END, type PublicConfig } from "../../../shared/game.ts";
import { assertHuman, canonicalEmail, type CaptchaOptions, isDisposable, networkOf } from "./abuse.ts";
import { createAccounts, credit, identities, rewardInviter, SESSION_COOKIE as COOKIE, sha256, type Tx } from "./accounts.ts";
import { type AdOptions, registerAds } from "./ads.ts";
import type { Db } from "./db.ts";
import { HttpError, isUniqueViolation } from "./errors.ts";
import { registerGame } from "./game.ts";
import { type GoogleOptions, registerGoogle } from "./google.ts";
import type { Locale, SendLink } from "./mail.ts";
import { registerMonths } from "./months.ts";
import { isOffensive, username } from "./names.ts";
import { type PayPalOptions, registerPayPal } from "./paypal.ts";
import { createSchedule } from "./schedule.ts";
import { registerShop, type StripeOptions } from "./shop.ts";
import { type InstagramOptions, registerStory } from "./story.ts";

const HOUR = 3_600_000;
const LINK_TTL = 24 * HOUR;
// Counted from the last visit. For guests the session is the only key to their account.
const SESSION_TTL = 180 * 24 * HOUR;
const SESSION_RENEWAL = 7 * 24 * HOUR;
const DEVICE_COOKIE = "device";
const DEVICE_TTL = 365 * 24 * HOUR;
const GIFT_WINDOW = 24 * HOUR;
const SIGNUP_REWARD = 10;

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
const locale = z.enum(["es", "en"]).default("es");
const guestBody = z.object({
  username,
  country: z.string().refine((c) => COUNTRY_CODES.includes(c)),
  captcha: z.string().max(2048).optional(),
  /** Name in the link that brought the player. */
  invite: z.string().max(40).optional(),
});
const registerBody = guestBody.extend({ email, locale });
const loginBody = z.object({ email, locale });
const verifyBody = z.object({ token: z.string().min(20).max(100) });

const newToken = () => randomBytes(32).toString("base64url");

type Options = {
  db: Db;
  /** Null turns off sign-up and login by email. */
  sendLink: SendLink | null;
  google?: GoogleOptions | null;
  publicUrl: string;
  startsAt: Date;
  endsAt?: Date;
  stripe?: StripeOptions | null;
  paypal?: PayPalOptions | null;
  instagram?: InstagramOptions | null;
  ads?: AdOptions | null;
  captcha?: CaptchaOptions | null;
  /** Accounts per network and day that receive the free paints. */
  giftsPerNetwork?: number;
  logger?: boolean;
  rateLimits?: boolean;
};

export async function buildApp(options: Options) {
  const { db, sendLink, publicUrl, startsAt, stripe = null, paypal = null, ads = null, captcha = null } = options;
  const { endsAt = new Date(DEFAULT_END), google = null, instagram = null, giftsPerNetwork = 15, logger = false, rateLimits = true } = options;
  const accounts = createAccounts(db);
  const schedule = createSchedule(startsAt, endsAt);
  // Only Caddy can reach this process, and it overwrites X-Forwarded-For.
  // Request logs are off: they would keep visitor IPs for ever. Errors are still logged.
  const app = Fastify({ logger, trustProxy: true, bodyLimit: 16_384, disableRequestLogging: true });
  await app.register(cookie);
  if (rateLimits) {
    // Generous on purpose: mobile operators put many players behind one address.
    await app.register(rateLimit, { max: 600, timeWindow: "1 minute", keyGenerator: (req) => networkOf(req.ip) });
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

  /** Opens a session and marks the browser as used, for the gift limit. */
  async function openSession(tx: Tx, userId: string, device: string) {
    const session = newToken();
    await tx.session.deleteMany({ where: { userId, expiresAt: { lt: new Date() } } });
    await tx.session.create({
      data: { hash: sha256(session), userId, expiresAt: new Date(Date.now() + SESSION_TTL) },
    });
    // The browser stays tied to its first account.
    await tx.device.createMany({ data: { hash: sha256(device), userId }, skipDuplicates: true });
    return session;
  }
  const deviceOf = (req: FastifyRequest) => req.cookies[DEVICE_COOKIE] || newToken();
  function remember(reply: FastifyReply, session: string, device: string) {
    reply.setCookie(COOKIE, session, { ...cookieOptions, maxAge: SESSION_TTL / 1000 });
    reply.setCookie(DEVICE_COOKIE, device, { ...cookieOptions, maxAge: DEVICE_TTL / 1000 });
  }

  /** Frees a name whose owner never activated it, or was a guest who can no longer get back in. */
  async function releaseName(usernameKey: string) {
    const now = new Date();
    const { count } = await db.user.deleteMany({
      where: {
        usernameKey,
        createdAt: { lt: new Date(now.getTime() - LINK_TTL) },
        OR: [
          { verifiedAt: null },
          { email: null, googleId: null, sessions: { none: { expiresAt: { gt: now } } } },
        ],
      },
    });
    return count > 0;
  }

  /** Only saved accounts invite: a guest's name can end up belonging to somebody else. */
  async function inviterOf(name: string | undefined) {
    if (!name) return null;
    return db.user.findFirst({
      where: { usernameKey: name.normalize("NFKC").toLowerCase(), bannedAt: null, OR: [{ googleId: { not: null } }, { email: { not: null } }] },
      select: { id: true, username: true, country: true },
    });
  }

  app.get<{ Params: { name: string } }>("/api/invite/:name", async (req) => {
    const inviter = await inviterOf(req.params.name);
    if (!inviter) throw new HttpError(404, "not_found");
    return { username: inviter.username, country: inviter.country };
  });

  async function mailLink(send: SendLink, user: { id: string; email: string }, lang: Locale) {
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
      await send(user.email, `${publicUrl}/#entrar=${token}`, lang);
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
    endsAt: endsAt.toISOString(),
    now: new Date().toISOString(),
    shop: stripe || paypal ? { paypal: paypal !== null, card: stripe !== null } : null,
    ads: ads && { dailyLimit: ads.dailyLimit },
    google: google !== null,
    email: sendLink !== null,
    captcha: captcha && captcha.siteKey,
    instagram: instagram && instagram.username,
  }));

  app.post("/api/guest", { config: { rateLimit: { max: 30, timeWindow: "10 minutes" } } }, async (req, reply) => {
    const body = guestBody.parse(req.body);
    if (isOffensive(body.username)) throw new HttpError(400, "username_offensive");
    if (captcha) await assertHuman(captcha, body.captcha);
    const usernameKey = body.username.toLowerCase();
    await releaseName(usernameKey);
    const inviter = await inviterOf(body.invite);
    const device = deviceOf(req);
    const browser = await db.device.findUnique({ where: { hash: sha256(device) }, include: { user: true } });
    if (browser?.user.bannedAt) throw new HttpError(403, "banned");
    try {
      const { userId, session } = await db.$transaction(async (tx) => {
        const { id } = await tx.user.create({
          data: {
            username: body.username,
            usernameKey,
            country: body.country,
            verifiedAt: new Date(),
            invitedById: inviter?.id,
          },
        });
        await grantGifts(tx, id, sha256(device), networkOf(req.ip));
        return { userId: id, session: await openSession(tx, id, device) };
      });
      remember(reply, session, device);
      return await accounts.profile(userId);
    } catch (error) {
      if (isUniqueViolation(error)) throw new HttpError(409, "username_taken");
      throw error;
    }
  });

  if (sendLink) registerMail(sendLink);
  function registerMail(send: SendLink) {
    app.post("/api/register", mailLimit, async (req, reply) => {
      const body = registerBody.parse(req.body);
      if (isOffensive(body.username)) throw new HttpError(400, "username_offensive");
      if (isDisposable(body.email)) throw new HttpError(400, "disposable_email");
      if (captcha) await assertHuman(captcha, body.captcha);
      const usernameKey = body.username.toLowerCase();
      const emailKey = canonicalEmail(body.email);

      const holder = await db.user.findUnique({ where: { usernameKey } });
      if (holder && holder.emailKey !== emailKey && !(await releaseName(usernameKey))) {
        return reply.code(409).send({ error: "username_taken" });
      }

      const data = { username: body.username, usernameKey, country: body.country, email: body.email, emailKey };
      let user = await db.user.findUnique({ where: { emailKey } });
      try {
        if (!user) {
          const inviter = await inviterOf(body.invite);
          user = await db.user.create({ data: { ...data, invitedById: inviter?.id } });
        } else if (!user.verifiedAt) user = await db.user.update({ where: { id: user.id }, data });
      } catch (error) {
        if (isUniqueViolation(error)) return reply.code(409).send({ error: "username_taken" });
        throw error;
      }
      // Same answer whether or not the address already had an account. The link always goes to the
      // address on file, so an alias can never open somebody else's account.
      await mailLink(send, { id: user.id, email: user.email ?? body.email }, body.locale);
      return reply.code(202).send({ ok: true });
    });

    app.post("/api/login", mailLimit, async (req, reply) => {
      const body = loginBody.parse(req.body);
      const user = await db.user.findUnique({ where: { emailKey: canonicalEmail(body.email) } });
      // Not awaited: response time must not reveal whether the account exists.
      if (user?.email) void mailLink(send, { id: user.id, email: user.email }, body.locale).catch((error) => req.log.error(error));
      return reply.code(202).send({ ok: true });
    });

    app.post("/api/verify", async (req, reply) => {
      const { token } = verifyBody.parse(req.body);
      const device = deviceOf(req);
      const opened = await db.$transaction(async (tx) => {
        const link = await tx.loginToken.findUnique({ where: { hash: sha256(token) } });
        if (!link || link.expiresAt < new Date()) return null;
        // The delete decides the winner if the link is used twice at once.
        const { count } = await tx.loginToken.deleteMany({ where: { hash: link.hash } });
        if (!count) return null;
        const activated = await tx.user.updateMany({
          where: { id: link.userId, verifiedAt: null },
          data: { verifiedAt: new Date() },
        });
        if (activated.count) {
          await grantGifts(tx, link.userId, sha256(device), networkOf(req.ip));
          await rewardInviter(tx, link.userId);
        }
        return { userId: link.userId, session: await openSession(tx, link.userId, device) };
      });
      if (!opened) return reply.code(410).send({ error: "link_expired" });
      remember(reply, opened.session, device);
      return accounts.profile(opened.userId);
    });
  }

  app.get("/api/me", async (req, reply) => {
    const user = await accounts.requireUser(req);
    const token = req.cookies[COOKIE]!;
    const { count } = await db.session.updateMany({
      where: { hash: sha256(token), expiresAt: { lt: new Date(Date.now() + SESSION_TTL - SESSION_RENEWAL) } },
      data: { expiresAt: new Date(Date.now() + SESSION_TTL) },
    });
    if (count) reply.setCookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_TTL / 1000 });
    return accounts.profile(user.id);
  });

  app.post("/api/logout", async (req, reply) => {
    const token = req.cookies[COOKIE];
    if (token) await db.session.deleteMany({ where: { hash: sha256(token) } });
    return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
  });

  // The tiles stay on the map with their flag, without the player's name.
  app.post("/api/account/delete", async (req, reply) => {
    const user = await accounts.requireUser(req);
    await db.$transaction([
      db.formerPlayer.createMany({ data: identities(user).map((hash) => ({ hash })), skipDuplicates: true }),
      db.user.delete({ where: { id: user.id } }),
    ]);
    return reply.clearCookie(COOKIE, cookieOptions).code(204).send();
  });

  if (google) {
    const enter = async (req: FastifyRequest, reply: FastifyReply, userId: string) => {
      const device = deviceOf(req);
      remember(reply, await db.$transaction((tx) => openSession(tx, userId, device)), device);
    };
    registerGoogle(app, { db, accounts, publicUrl, google, enter });
  }
  if (instagram) await registerStory(app, { db, accounts, publicUrl, instagram });
  await registerGame(app, { db, accounts, schedule });
  await registerMonths(app, { db, schedule });
  if (ads) registerAds(app, { db, accounts, schedule, ads });
  if (stripe) await registerShop(app, { db, accounts, schedule, publicUrl, stripe });
  if (paypal) await registerPayPal(app, { db, accounts, schedule, publicUrl, paypal });

  return app;
}
