import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { sha256 } from "../src/accounts.ts";
import { run } from "../src/admin.ts";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db.ts";
import { isOffensive } from "../src/names.ts";

const url = process.env.DATABASE_URL ?? "";
assert.match(url, /\/pixelwar_test(\?|$)/);

const db = createDb(url);
const app = await buildApp({ db, publicUrl: "http://localhost", startsAt: new Date(0), rateLimits: false, sendLink: null });

before(() => app.ready());
beforeEach(async () => {
  await db.cell.deleteMany();
  await db.user.deleteMany();
  await db.formerPlayer.deleteMany();
});
after(async () => {
  await app.close();
  await db.$disconnect();
});

async function player(name: string, data: object = {}) {
  const user = await db.user.create({ data: { username: name, usernameKey: name.toLowerCase(), country: "ES", balance: 10, ...data } });
  await db.session.create({ data: { hash: sha256(name), userId: user.id, expiresAt: new Date(Date.now() + 60_000) } });
  return user;
}
const post = (path: string, cookies: Record<string, string>, payload?: object) =>
  app.inject({ method: "POST", url: path, cookies, payload });

test("offensive names are refused and ordinary ones are not", async () => {
  const bad = ["puta", "PUTA99", "p.u.t.a", "Púuuta", "put4", "la_puta", "Hitler88", "h1tler", "xXfuckXx", "Nigger", "admin", "Adm1n", "Moderador", "Soporte"];
  const good = ["Diputado", "Maricarmen", "Nigeria", "Niger", "Scunthorpe", "Isis", "Moro", "Panchito", "Leo_55", "Ana1990", "Sistemas3", "Essex", "Therapist", "José.1", "Компас", "日本語"];
  assert.deepEqual(bad.filter((name) => !isOffensive(name)), []);
  assert.deepEqual(good.filter(isOffensive), []);
  assert.equal((await post("/api/guest", {}, { username: "puta", country: "ES" })).json().error, "username_offensive");
});

test("a banned player cannot play, sign up again in the same browser or appear in the ranking", async () => {
  await player("Ana");
  assert.equal((await post("/api/paint", { session: "Ana" }, { tiles: [1] })).statusCode, 200);
  await run(db, ["expulsar", "ana"]);
  assert.equal((await post("/api/paint", { session: "Ana" }, { tiles: [2] })).json().error, "banned");
  assert.equal((await app.inject({ url: "/api/me", cookies: { session: "Ana" } })).statusCode, 403);
  assert.deepEqual((await app.inject("/api/ranking/players")).json(), []);
  const { id } = await db.user.findUniqueOrThrow({ where: { usernameKey: "ana" } });
  await db.device.create({ data: { hash: sha256("browser"), userId: id } });
  const again = await post("/api/guest", { device: "browser" }, { username: "Ana2", country: "ES" });
  assert.equal(again.json().error, "banned");
  await run(db, ["readmitir", "ana"]);
  assert.equal((await post("/api/paint", { session: "Ana" }, { tiles: [2] })).statusCode, 200);
});

test("admin commands: rename, adjust paints, look up, delete and explain mistakes", async () => {
  await player("Ana", { googleId: "g1" });
  await player("Leo");
  await run(db, ["renombrar", "ana", "Bea"]);
  await assert.rejects(run(db, ["renombrar", "bea", "leo"]), /cogido/);
  await run(db, ["pintadas", "bea", "15"]);
  await run(db, ["pintadas", "bea", "-5"]);
  await assert.rejects(run(db, ["pintadas", "bea", "-50"]), /20 pintadas/);
  const seen = (await run(db, ["ver", "BEA"])) as { saldo: number; movimientos: string[] };
  assert.deepEqual([seen.saldo, seen.movimientos.length], [20, 2]);
  assert.equal(((await run(db, ["resumen"])) as Record<string, number>).jugadores, 2);
  await run(db, ["borrar", "bea"]);
  assert.equal(await db.user.count(), 1);
  assert.equal(await db.formerPlayer.count(), 1);
  await assert.rejects(run(db, ["ver", "bea"]), /No existe/);
  await assert.rejects(run(db, []), /Uso/);
});

test("deleting the account erases the player and keeps the map", async () => {
  const { id } = await player("Ana", { googleId: "g1" });
  await post("/api/paint", { session: "Ana" }, { tiles: [5] });
  assert.equal((await post("/api/account/delete", {})).statusCode, 401);
  assert.equal((await post("/api/account/delete", { session: "Ana" })).statusCode, 204);
  assert.equal(await db.user.count({ where: { id } }), 0);
  assert.equal(await db.session.count(), 0);
  const tile = (await app.inject("/api/tiles/5")).json();
  assert.deepEqual([tile.country, tile.username], ["ES", null]);
});
