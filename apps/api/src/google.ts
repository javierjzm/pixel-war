import { randomBytes } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { type Accounts, rewardInviter } from "./accounts.ts";
import type { Db } from "./db.ts";
import { isUniqueViolation } from "./errors.ts";

export type GoogleOptions = { clientId: string; clientSecret: string; authUrl: string; tokenUrl: string };
type Options = {
  db: Db;
  accounts: Accounts;
  publicUrl: string;
  google: GoogleOptions;
  /** Opens a session for the user in this browser. */
  enter: (req: FastifyRequest, reply: FastifyReply, userId: string) => Promise<void>;
};

const COOKIE = "google";
const random = () => randomBytes(24).toString("base64url");
// Only pages of this site: anything else would be an open redirect.
const backTo = z.string().regex(/^\/(mapa(\/[a-z]{2})?)?$/).catch("/");
const flow = z.object({ state: z.string(), nonce: z.string(), back: backTo });
const claims = z.object({
  iss: z.enum(["https://accounts.google.com", "accounts.google.com"]),
  aud: z.string(),
  exp: z.number(),
  nonce: z.string(),
  sub: z.string().min(1).max(255),
});

/** "Continue with Google": saves the guest account of this browser, or opens the one already saved. */
export function registerGoogle(app: FastifyInstance, { db, accounts, publicUrl, google, enter }: Options) {
  const redirectUri = `${publicUrl}/api/auth/google/callback`;
  const cookie = {
    path: "/api/auth/google",
    httpOnly: true,
    sameSite: "lax",
    secure: publicUrl.startsWith("https:"),
  } as const;

  app.get("/api/auth/google", async (req, reply) => {
    const { back } = z.object({ back: backTo }).parse(req.query);
    const [state, nonce] = [random(), random()];
    reply.setCookie(COOKIE, JSON.stringify({ state, nonce, back }), { ...cookie, maxAge: 600 });
    const query = new URLSearchParams({
      client_id: google.clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "openid email",
      prompt: "select_account",
      state,
      nonce,
    });
    return reply.redirect(`${google.authUrl}?${query}`);
  });

  async function identify(code: string, nonce: string) {
    const res = await fetch(google.tokenUrl, {
      method: "POST",
      body: new URLSearchParams({
        code,
        client_id: google.clientId,
        client_secret: google.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Google token: HTTP ${res.status}`);
    const { id_token: token } = z.object({ id_token: z.string() }).parse(await res.json());
    // Received straight from Google over HTTPS, so its signature needs no check. Only the user's
    // identifier is kept: the email that comes with it is dropped here.
    const user = claims.parse(JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")));
    if (user.aud !== google.clientId || user.nonce !== nonce || user.exp * 1000 < Date.now()) {
      throw new Error("Google token: not meant for this request");
    }
    return user.sub;
  }

  /** Tells the page what happened. Its texts are the google_* ones in the web app. */
  async function resolve(req: FastifyRequest, reply: FastifyReply, googleId: string) {
    const current = await accounts.currentUser(req);
    const owner = await db.user.findUnique({ where: { googleId } });
    if (owner) {
      if (current?.id === owner.id) return "saved";
      await enter(req, reply, owner.id);
      return current && !accounts.isSaved(current) ? "existing" : "entered";
    }
    if (!current) return "unknown";
    return db.$transaction(async (tx) => {
      const { count } = await tx.user.updateMany({ where: { id: current.id, googleId: null }, data: { googleId } });
      if (!count) return "other";
      if (!accounts.isSaved(current)) await rewardInviter(tx, current.id);
      return "saved";
    });
  }

  app.get("/api/auth/google/callback", async (req, reply) => {
    let saved: z.infer<typeof flow> | null = null;
    try {
      saved = flow.parse(JSON.parse(req.cookies[COOKIE] ?? ""));
    } catch {
      // Handled below, like a wrong state.
    }
    reply.clearCookie(COOKIE, cookie);
    const { state, code } = req.query as { state?: unknown; code?: unknown };
    if (!saved || state !== saved.state) return reply.redirect("/?google=error");
    // No code: the player closed Google's page.
    if (typeof code !== "string") return reply.redirect(saved.back);
    let result: string;
    try {
      result = await resolve(req, reply, await identify(code, saved.nonce));
    } catch (error) {
      if (!isUniqueViolation(error)) req.log.error(error);
      result = "error";
    }
    return reply.redirect(`${saved.back}?google=${result}`);
  });
}
