/**
 * Moderation from the server: docker compose exec api node src/admin.ts <command>
 */
import { randomUUID } from "node:crypto";
import { credit, identities } from "./accounts.ts";
import { createDb, type Db } from "./db.ts";
import { username } from "./names.ts";

const HELP = `Uso:
  resumen                               jugadores, casillas y ventas
  ver <jugador>                         datos y últimos movimientos
  renombrar <jugador> <nombre nuevo>    para nombres ofensivos
  expulsar <jugador>                    no puede jugar ni sale en el ranking; sus casillas se quedan
  readmitir <jugador>
  pintadas <jugador> <cantidad>         suma pintadas, o las quita si es negativa
  borrar <jugador>                      borra la cuenta y sus datos, sin vuelta atrás`;

class UsageError extends Error {}

export async function run(db: Db, [command, name, value]: string[]): Promise<unknown> {
  if (command === "resumen") {
    const day = new Date(Date.now() - 86_400_000);
    const purchases = (createdAt?: object) =>
      db.ledgerEntry.aggregate({ where: { reason: "purchase", createdAt }, _count: true, _sum: { amount: true } });
    const [players, saved, today, tiles, paints, all, recent] = await Promise.all([
      db.user.count(),
      db.user.count({ where: { OR: [{ googleId: { not: null } }, { email: { not: null } }] } }),
      db.user.count({ where: { createdAt: { gt: day } } }),
      db.cell.count(),
      db.paint.count(),
      purchases(),
      purchases({ gt: day }),
    ]);
    return {
      jugadores: players,
      "con cuenta guardada": saved,
      "nuevos en 24 h": today,
      "casillas pintadas": tiles,
      "pintadas usadas": paints,
      compras: all._count,
      "pintadas vendidas": all._sum.amount ?? 0,
      "compras en 24 h": recent._count,
      "pintadas vendidas en 24 h": recent._sum.amount ?? 0,
    };
  }
  if (!command || !name) throw new UsageError(HELP);
  const user = await db.user.findUnique({ where: { usernameKey: name.normalize("NFKC").toLowerCase() } });
  if (!user) throw new UsageError(`No existe ningún jugador llamado ${name}.`);
  const where = { id: user.id };

  switch (command) {
    case "ver": {
      const [tiles, friends, ledger] = await Promise.all([
        db.cell.count({ where: { userId: user.id } }),
        db.user.count({ where: { invitedById: user.id } }),
        db.ledgerEntry.findMany({ where: { userId: user.id }, orderBy: { id: "desc" }, take: 15 }),
      ]);
      return {
        jugador: user.username,
        país: user.country,
        saldo: user.balance,
        casillas: tiles,
        invitados: friends,
        guardada: user.googleId !== null || user.email !== null,
        alta: user.createdAt.toISOString(),
        expulsión: user.bannedAt?.toISOString() ?? null,
        movimientos: ledger.map((e) => `${e.createdAt.toISOString()}  ${e.amount > 0 ? "+" : ""}${e.amount}  ${e.reason}  ${e.key}`),
      };
    }
    case "renombrar": {
      const next = username.safeParse(value);
      if (!next.success) throw new UsageError("Nombre no válido: 3 a 20 letras, números, punto, guion o guion bajo.");
      const usernameKey = next.data.toLowerCase();
      if (usernameKey !== user.usernameKey && (await db.user.count({ where: { usernameKey } }))) {
        throw new UsageError("Ese nombre ya está cogido.");
      }
      await db.user.update({ where, data: { username: next.data, usernameKey } });
      return `${user.username} ahora se llama ${next.data}.`;
    }
    case "expulsar":
      await db.user.update({ where, data: { bannedAt: new Date() } });
      return `${user.username} queda fuera de la partida.`;
    case "readmitir":
      await db.user.update({ where, data: { bannedAt: null } });
      return `${user.username} puede volver a jugar.`;
    case "pintadas": {
      const amount = Number(value);
      if (!Number.isInteger(amount) || !amount) throw new UsageError("La cantidad debe ser un número entero distinto de 0.");
      if (user.balance + amount < 0) throw new UsageError(`Solo tiene ${user.balance} pintadas.`);
      await db.$transaction((tx) => credit(tx, { key: `admin:${randomUUID()}`, userId: user.id, amount, reason: "admin" }));
      return `${user.username} tiene ahora ${user.balance + amount} pintadas.`;
    }
    case "borrar":
      await db.$transaction([
        db.formerPlayer.createMany({ data: identities(user).map((hash) => ({ hash })), skipDuplicates: true }),
        db.user.delete({ where }),
      ]);
      return `Cuenta de ${user.username} borrada.`;
    default:
      throw new UsageError(HELP);
  }
}

if (import.meta.main) {
  const db = createDb(process.env.DATABASE_URL!);
  try {
    console.log(await run(db, process.argv.slice(2)));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}
