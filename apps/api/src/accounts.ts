import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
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
    return user;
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
      gifts: user.gifts,
      storyRewarded: user.ledger.length > 0,
    };
  }

  return { requireUser, profile };
}
