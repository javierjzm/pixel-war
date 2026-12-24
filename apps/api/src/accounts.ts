import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { INVITE_REWARD, INVITES_PER_DAY } from "../../../shared/game.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { Prisma } from "./generated/prisma/client.ts";

export type Tx = Prisma.TransactionClient;
export type Accounts = ReturnType<typeof createAccounts>;

export const SESSION_COOKIE = "session";
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

/** Adds paints to a balance. The key makes repeated calls harmless. */
export async function credit(tx: Tx, entry: { key: string; userId: string; amount: number; reason: string }) {
  const { count } = await tx.ledgerEntry.createMany({ data: entry, skipDuplicates: true });
  if (!count) return;
  await tx.user.update({ where: { id: entry.userId }, data: { balance: { increment: entry.amount } } });
}

/**
 * Takes back the paints of a refunded purchase. `total` counts every refund of it so far, which makes
 * repeated notices harmless. Paints already used are gone: a balance never goes below zero.
 */
export async function revoke(tx: Tx, purchaseKey: string, total: number) {
  const purchase = await tx.ledgerEntry.findUnique({ where: { key: purchaseKey } });
  if (!purchase) return;
  const { userId } = purchase;
  const [user] = await tx.$queryRaw<{ balance: number }[]>`
    SELECT "balance" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
  const prefix = `refund:${purchaseKey}:`;
  const earlier = await tx.ledgerEntry.findMany({ where: { userId, key: { startsWith: prefix } } });
  const previous = Math.max(0, ...earlier.map(({ key }) => Number(key.slice(prefix.length))));
  const now = Math.min(total, purchase.amount);
  if (now <= previous) return;
  const amount = -Math.min(now - previous, user!.balance);
  await credit(tx, { key: prefix + now, userId, amount, reason: "refund" });
}

/** Whether the player can get back into the account from another browser. */
const isSaved = (user: { email: string | null; googleId: string | null }) => user.googleId !== null || user.email !== null;

/** What stays the same when somebody deletes the account and signs up again. */
export const identities = (user: { googleId: string | null; emailKey: string | null }) =>
  [user.googleId && `google:${user.googleId}`, user.emailKey && `email:${user.emailKey}`]
    .filter((identity) => identity !== null)
    .map(sha256);

/**
 * Pays the player whose link brought this one, once the newcomer has a saved account. Newcomers
 * without a welcome gift do not count: their browser already had an account, or their network too many.
 */
export async function rewardInviter(tx: Tx, userId: string) {
  const friend = await tx.user.findUniqueOrThrow({ where: { id: userId } });
  if (!friend.invitedById || !friend.gifts) return;
  if (await tx.formerPlayer.count({ where: { hash: { in: identities(friend) } } })) return;
  // Serialises the inviter's rewards, so that parallel friends cannot exceed the daily limit.
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${friend.invitedById}::uuid FOR UPDATE`;
  const today = await tx.ledgerEntry.count({
    where: { userId: friend.invitedById, reason: "invite", createdAt: { gt: new Date(Date.now() - 86_400_000) } },
  });
  if (today >= INVITES_PER_DAY) return;
  await credit(tx, { key: `invite:${userId}`, userId: friend.invitedById, amount: INVITE_REWARD, reason: "invite" });
}

export function createAccounts(db: Db) {
  async function currentUser(req: FastifyRequest) {
    const token = req.cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = await db.session.findUnique({ where: { hash: sha256(token) }, include: { user: true } });
    return session && session.expiresAt > new Date() ? session.user : null;
  }

  async function requireUser(req: FastifyRequest) {
    const user = await currentUser(req);
    if (!user) throw new HttpError(401, "unauthorized");
    if (user.bannedAt) throw new HttpError(403, "banned");
    return user;
  }

  /** For anything a guest could lose by clearing cookies or repeat from a private window. */
  async function requireSaved(req: FastifyRequest) {
    const user = await requireUser(req);
    if (!isSaved(user)) throw new HttpError(403, "save_first");
    return user;
  }

  async function profile(userId: string) {
    const user = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        ledger: { where: { reason: "story" }, take: 1 },
        _count: { select: { ledger: { where: { reason: "invite" } } } },
      },
    });
    return {
      username: user.username,
      country: user.country,
      balance: user.balance,
      gifts: user.gifts,
      saved: isSaved(user),
      storyRewarded: user.ledger.length > 0,
      friends: user._count.ledger,
    };
  }

  return { currentUser, requireUser, requireSaved, isSaved, profile };
}
