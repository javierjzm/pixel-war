import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { gunzipSync } from "node:zlib";
import Stripe from "stripe";
import WebSocket from "ws";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { sha256 } from "../src/accounts.ts";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db.ts";
import { TILE_COUNT } from "../src/map.ts";

const url = process.env.DATABASE_URL ?? "";
assert.match(url, /\/pixelwar_test(\?|$)/);

const db = createDb(url);
const stripe = { secretKey: "test", webhookSecret: "whsec_test" };
const ads = { videoUrl: "/ads/test.mp4", linkUrl: null, seconds: 15, dailyLimit: 2 };
const base = { db, publicUrl: "http://localhost", rateLimits: false, sendLink: async () => {}, stripe, ads };
const app = await buildApp({ ...base, startsAt: new Date(0) });
const flag = (code: string) => COUNTRY_CODES.indexOf(code) + 1;

let address = "";
before(async () => {
  address = await app.listen({ port: 0, host: "127.0.0.1" });
});
beforeEach(async () => {
  await db.cell.deleteMany();
  await db.paint.deleteMany();
  await db.user.deleteMany();
});
after(async () => {
  await app.close();
  await db.$disconnect();
});

async function player(name: string, country: string, balance: number) {
  const email = `${name}@example.com`;
  const user = await db.user.create({
    data: { username: name, usernameKey: name.toLowerCase(), email, emailKey: email, country, balance },
  });
  await db.session.create({
    data: { hash: sha256(name), userId: user.id, expiresAt: new Date(Date.now() + 60_000) },
  });
  return { id: user.id, session: name };
}
const post = (path: string, payload: object | undefined, session: string, target = app) =>
  target.inject({ method: "POST", url: path, payload, cookies: { session } });
const balanceOf = async (id: string) => (await db.user.findUniqueOrThrow({ where: { id } })).balance;

test("painting charges 1, records history and allows conquest", async () => {
  const ana = await player("ana", "ES", 3);
  const leo = await player("leo", "AR", 3);
  assert.equal((await post("/api/paint", { tile: 7 }, ana.session)).json().balance, 2);
  assert.equal((await post("/api/paint", { tile: 7 }, leo.session)).json().balance, 2);
  const tile = (await app.inject("/api/tiles/7")).json();
  assert.equal(tile.country, "AR");
  assert.equal(tile.username, "leo");
  assert.equal(await db.paint.count(), 2);
  assert.equal((await app.inject("/api/tiles/8")).json(), null);
});

test("repainting your own flag is rejected and not charged", async () => {
  const ana = await player("ana", "ES", 3);
  const eva = await player("eva", "ES", 3);
  await post("/api/paint", { tile: 7 }, ana.session);
  const res = await post("/api/paint", { tile: 7 }, eva.session);
  assert.equal(res.statusCode, 409);
  assert.equal(await balanceOf(eva.id), 3);
});

test("parallel paints never overspend", async () => {
  const ana = await player("ana", "ES", 5);
  const results = await Promise.all(Array.from({ length: 20 }, (_, tile) => post("/api/paint", { tile }, ana.session)));
  assert.equal(results.filter((r) => r.statusCode === 200).length, 5);
  assert.equal(results.filter((r) => r.statusCode === 402).length, 15);
  assert.equal(await balanceOf(ana.id), 0);
  assert.equal(await db.cell.count(), 5);
});

test("memory matches the database after a fight over the same tiles, and after a restart", async () => {
  const players = await Promise.all(
    ["ES", "AR", "BR", "MX"].map((country) => player(`p${country}`, country, 200)),
  );
  await Promise.all(
    Array.from({ length: 200 }, (_, i) => post("/api/paint", { tile: i % 5 }, players[i % 4]!.session)),
  );
  const read = async (target: typeof app) => gunzipSync((await target.inject("/api/map")).rawPayload);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const snapshot = await read(app);
  assert.equal(snapshot.length, TILE_COUNT + 4);
  const cells = await db.cell.findMany();
  for (const cell of cells) assert.equal(snapshot[4 + cell.id], flag(cell.country));
  const spent = 800 - (await db.user.aggregate({ _sum: { balance: true } }))._sum.balance!;
  assert.equal(await db.paint.count(), spent);

  const restarted = await buildApp({ ...base, startsAt: new Date(0) });
  assert.deepEqual((await read(restarted)).subarray(4, 9), snapshot.subarray(4, 9));
  await restarted.close();
});

test("live clients receive changes", async () => {
  const ana = await player("ana", "ES", 3);
  const socket = new WebSocket(`${address.replace("http", "ws")}/api/live`);
  await new Promise((resolve) => socket.once("open", resolve));
  const message = new Promise<Buffer>((resolve) => socket.once("message", (data) => resolve(data as Buffer)));
  await post("/api/paint", { tile: 300_000 }, ana.session);
  assert.equal((await message).readUInt32LE(4), 300_000 * 256 + flag("ES"));
  socket.terminate();
});

test("invalid tiles, missing sessions and early paints are rejected", async () => {
  const ana = await player("ana", "ES", 3);
  for (const tile of [-1, TILE_COUNT, 1.5, "x"]) {
    assert.equal((await post("/api/paint", { tile }, ana.session)).statusCode, 400);
  }
  assert.equal((await post("/api/paint", { tile: 1 }, "nobody")).statusCode, 401);
  const early = await buildApp({ ...base, startsAt: new Date(Date.now() + 60_000) });
  for (const path of ["/api/paint", "/api/ads/start", "/api/shop/checkout"]) {
    assert.equal((await post(path, { tile: 1 }, ana.session, early)).json().error, "not_started");
  }
  await early.close();
  assert.equal(await balanceOf(ana.id), 3);
});

test("player ranking counts tiles currently held", async () => {
  const ana = await player("ana", "ES", 3);
  const leo = await player("leo", "AR", 3);
  for (const tile of [1, 2, 3]) await post("/api/paint", { tile }, ana.session);
  for (const tile of [1, 2]) await post("/api/paint", { tile }, leo.session);
  assert.deepEqual((await app.inject("/api/ranking/players")).json(), [
    { username: "leo", country: "AR", tiles: 2 },
    { username: "ana", country: "ES", tiles: 1 },
  ]);
});

test("ads: minimum time, single reward, cooldown and daily cap", async () => {
  const ana = await player("ana", "ES", 0);
  const watched = (id: string) =>
    db.adView.update({ where: { id }, data: { startedAt: new Date(Date.now() - 16_000) } });
  const cooled = () =>
    db.adView.updateMany({ where: { completedAt: { not: null } }, data: { completedAt: new Date(Date.now() - 301_000) } });

  const { id } = (await post("/api/ads/start", undefined, ana.session)).json();
  assert.equal((await post("/api/ads/complete", { id }, ana.session)).json().error, "ad_incomplete");
  await watched(id);
  const results = await Promise.all([1, 2, 3].map(() => post("/api/ads/complete", { id }, ana.session)));
  assert.equal(results.filter((r) => r.statusCode === 200).length, 1);
  assert.equal(await balanceOf(ana.id), 5);
  assert.equal((await post("/api/ads/start", undefined, ana.session)).json().error, "ad_wait");

  await cooled();
  const second = (await post("/api/ads/start", undefined, ana.session)).json();
  await watched(second.id);
  assert.equal((await post("/api/ads/complete", { id: second.id }, ana.session)).json().ads.left, 0);
  await cooled();
  assert.equal((await post("/api/ads/start", undefined, ana.session)).statusCode, 429);
  assert.equal(await balanceOf(ana.id), 10);
});

test("stripe webhook: signed, paid and credited once", async () => {
  const ana = await player("ana", "ES", 2);
  const send = (paymentStatus: string, secret = stripe.webhookSecret) => {
    const payload = JSON.stringify({
      id: "evt_1",
      object: "event",
      type: "checkout.session.completed",
      data: {
        object: { id: "cs_1", payment_status: paymentStatus, metadata: { userId: ana.id, quantity: "50" } },
      },
    });
    const signature = new Stripe("test").webhooks.generateTestHeaderString({ payload, secret });
    return app.inject({
      method: "POST",
      url: "/api/shop/webhook",
      payload,
      headers: { "content-type": "application/json", "stripe-signature": signature },
    });
  };
  assert.equal((await send("paid", "whsec_wrong")).statusCode, 400);
  assert.equal((await send("unpaid")).statusCode, 200);
  assert.equal(await balanceOf(ana.id), 2);
  await Promise.all([send("paid"), send("paid"), send("paid")]);
  assert.equal(await balanceOf(ana.id), 52);
  assert.equal((await post("/api/shop/checkout", { quantity: 5 }, ana.session)).json().field, "quantity");
});
