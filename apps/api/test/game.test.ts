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
  assert.equal((await post("/api/paint", { tiles: [7] }, ana.session)).json().balance, 2);
  assert.equal((await post("/api/paint", { tiles: [7] }, leo.session)).json().balance, 2);
  const tile = (await app.inject("/api/tiles/7")).json();
  assert.equal(tile.country, "AR");
  assert.equal(tile.username, "leo");
  assert.equal(await db.paint.count(), 2);
  assert.equal((await app.inject("/api/tiles/8")).json(), null);
});

test("repainting your own flag is rejected and not charged", async () => {
  const ana = await player("ana", "ES", 3);
  const eva = await player("eva", "ES", 3);
  await post("/api/paint", { tiles: [7] }, ana.session);
  const res = await post("/api/paint", { tiles: [7] }, eva.session);
  assert.equal(res.statusCode, 409);
  assert.equal(await balanceOf(eva.id), 3);
});

test("parallel paints never overspend", async () => {
  const ana = await player("ana", "ES", 5);
  const results = await Promise.all(Array.from({ length: 20 }, (_, tile) => post("/api/paint", { tiles: [tile] }, ana.session)));
  assert.equal(results.filter((r) => r.statusCode === 200).length, 5);
  assert.equal(results.filter((r) => r.statusCode === 402).length, 15);
  assert.equal(await balanceOf(ana.id), 0);
  assert.equal(await db.cell.count(), 5);
});

test("a stroke charges only the tiles it changes, each once", async () => {
  const ana = await player("ana", "ES", 10);
  const leo = await player("leo", "AR", 10);
  await post("/api/paint", { tiles: [1] }, ana.session);
  await post("/api/paint", { tiles: [2] }, leo.session);
  const res = (await post("/api/paint", { tiles: [3, 2, 1, 3] }, ana.session)).json();
  assert.equal(res.balance, 7);
  assert.deepEqual(res.painted.toSorted(), [2, 3]);
  assert.equal(await balanceOf(ana.id), 7);
  assert.equal(await db.paint.count(), 4);
  assert.equal(await db.cell.count({ where: { country: "ES", userId: ana.id } }), 3);
});

test("a stroke that costs more than the balance paints nothing", async () => {
  const ana = await player("ana", "ES", 3);
  const res = await post("/api/paint", { tiles: [1, 2, 3, 4] }, ana.session);
  assert.equal(res.statusCode, 402);
  assert.equal(await balanceOf(ana.id), 3);
  assert.equal(await db.cell.count(), 0);
  assert.equal(await db.paint.count(), 0);
  // Own tiles are free, so they do not count against the balance.
  await post("/api/paint", { tiles: [1, 2] }, ana.session);
  assert.equal((await post("/api/paint", { tiles: [1, 2, 3] }, ana.session)).json().balance, 0);
});

test("overlapping strokes in any order neither deadlock nor lose paints", async () => {
  const players = await Promise.all(["ES", "AR", "BR", "MX"].map((country) => player(`p${country}`, country, 5000)));
  const forwards = Array.from({ length: 60 }, (_, i) => i);
  const results = await Promise.all(
    Array.from({ length: 80 }, (_, i) =>
      post("/api/paint", { tiles: i % 2 ? forwards : forwards.toReversed() }, players[i % 4]!.session),
    ),
  );
  // A stroke right after one of the same flag finds nothing to change.
  assert.ok(results.every(({ statusCode }) => statusCode === 200 || statusCode === 409));
  const painted = results.reduce((sum, res) => sum + (res.json().painted?.length ?? 0), 0);
  const spent = 20_000 - (await db.user.aggregate({ _sum: { balance: true } }))._sum.balance!;
  assert.equal(spent, painted);
  assert.equal(await db.paint.count(), painted);
  assert.equal(await db.cell.count(), 60);
});

test("memory matches the database after a fight over the same tiles, and after a restart", async () => {
  const players = await Promise.all(
    ["ES", "AR", "BR", "MX"].map((country) => player(`p${country}`, country, 200)),
  );
  await Promise.all(
    Array.from({ length: 200 }, (_, i) => post("/api/paint", { tiles: [i % 5] }, players[i % 4]!.session)),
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
  await post("/api/paint", { tiles: [300_000] }, ana.session);
  assert.equal((await message).readUInt32LE(4), 300_000 * 256 + flag("ES"));
  socket.terminate();
});

test("invalid tiles, missing sessions and early paints are rejected", async () => {
  const ana = await player("ana", "ES", 3);
  for (const tile of [-1, TILE_COUNT, 1.5, "x"]) {
    assert.equal((await post("/api/paint", { tiles: [tile] }, ana.session)).statusCode, 400);
  }
  for (const tiles of [[], Array.from({ length: 501 }, (_, i) => i), 7, undefined]) {
    assert.equal((await post("/api/paint", { tiles }, ana.session)).statusCode, 400);
  }
  assert.equal((await post("/api/paint", { tiles: [1] }, "nobody")).statusCode, 401);
  const early = await buildApp({ ...base, startsAt: new Date(Date.now() + 60_000) });
  for (const path of ["/api/paint", "/api/ads/start", "/api/shop/checkout"]) {
    assert.equal((await post(path, { tiles: [1] }, ana.session, early)).json().error, "not_started");
  }
  await early.close();
  assert.equal(await balanceOf(ana.id), 3);
});

test("player ranking counts tiles currently held", async () => {
  const ana = await player("ana", "ES", 3);
  const leo = await player("leo", "AR", 3);
  for (const tile of [1, 2, 3]) await post("/api/paint", { tiles: [tile] }, ana.session);
  for (const tile of [1, 2]) await post("/api/paint", { tiles: [tile] }, leo.session);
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
  assert.equal(await balanceOf(ana.id), 1);
  assert.equal((await post("/api/ads/start", undefined, ana.session)).json().error, "ad_wait");

  await cooled();
  const second = (await post("/api/ads/start", undefined, ana.session)).json();
  await watched(second.id);
  assert.equal((await post("/api/ads/complete", { id: second.id }, ana.session)).json().ads.left, 0);
  await cooled();
  assert.equal((await post("/api/ads/start", undefined, ana.session)).statusCode, 429);
  assert.equal(await balanceOf(ana.id), 2);
});

test("stripe webhook: signed, paid and credited once", async () => {
  const ana = await player("ana", "ES", 2);
  const event = (type: string, object: object, secret = stripe.webhookSecret) => {
    const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object } });
    const signature = new Stripe("test").webhooks.generateTestHeaderString({ payload, secret });
    return app.inject({
      method: "POST",
      url: "/api/shop/webhook",
      payload,
      headers: { "content-type": "application/json", "stripe-signature": signature },
    });
  };
  const metadata = { userId: ana.id, quantity: "50" };
  const send = (payment_status: string, secret?: string) =>
    event("checkout.session.completed", { id: "cs_1", payment_intent: "pi_1", payment_status, metadata }, secret);
  assert.equal((await send("paid", "whsec_wrong")).statusCode, 400);
  assert.equal((await send("unpaid")).statusCode, 200);
  assert.equal(await balanceOf(ana.id), 2);
  await Promise.all([send("paid"), send("paid"), send("paid")]);
  assert.equal(await balanceOf(ana.id), 52);
  assert.equal((await post("/api/shop/checkout", { quantity: 5 }, ana.session)).json().field, "quantity");
  assert.equal((await post("/api/shop/checkout", { quantity: 10 }, ana.session)).json().field, "consent");

  // Refunds are told as a running total, and may arrive twice.
  const refund = (cents: number, payment_intent = "pi_1") => event("charge.refunded", { payment_intent, amount_refunded: cents });
  await Promise.all([refund(200), refund(200)]);
  assert.equal(await balanceOf(ana.id), 32);
  await refund(300);
  await refund(200);
  await refund(500, "pi_unknown");
  assert.equal(await balanceOf(ana.id), 22);
  // A chargeback after spending: what is left goes, never below zero.
  await db.user.update({ where: { id: ana.id }, data: { balance: 4 } });
  await event("charge.dispute.created", { payment_intent: "pi_1", amount: 500 });
  await event("charge.dispute.created", { payment_intent: "pi_1", amount: 500 });
  assert.equal(await balanceOf(ana.id), 0);
});

test("after the end nobody can paint, watch ads or pay, and the winner is final", async () => {
  const ana = await player("ana", "ES", 5);
  const leo = await player("leo", "AR", 5);
  for (const tile of [1, 2, 3]) await post("/api/paint", { tiles: [tile] }, ana.session);
  await post("/api/paint", { tiles: [4] }, leo.session);
  assert.equal((await app.inject("/api/result")).statusCode, 403);

  const ended = await buildApp({ ...base, startsAt: new Date(0), endsAt: new Date(Date.now() - 1000) });
  for (const path of ["/api/paint", "/api/ads/start", "/api/shop/checkout"]) {
    assert.equal((await post(path, { tiles: [1] }, leo.session, ended)).json().error, "ended", path);
  }
  assert.deepEqual((await ended.inject("/api/result")).json(), {
    winners: [{ country: "ES", tiles: 3 }],
    podium: [{ country: "ES", tiles: 3 }, { country: "AR", tiles: 1 }],
  });
  await ended.close();

  // Sales stop an hour earlier; painting does not.
  const closing = await buildApp({ ...base, startsAt: new Date(0), endsAt: new Date(Date.now() + 1_800_000) });
  assert.equal((await post("/api/shop/checkout", { quantity: 10, consent: true }, leo.session, closing)).json().error, "ended");
  assert.equal((await post("/api/paint", { tiles: [9] }, leo.session, closing)).statusCode, 200);
  await closing.close();
});

test("each month has its own winner, by Madrid time and from zero", async () => {
  const add = (country: string, at: string, count: number) =>
    db.paint.createMany({ data: Array.from({ length: count }, () => ({ cell: 1, country, createdAt: new Date(at) })) });
  await add("FR", "2026-09-09T12:00:00Z", 9); // Before the start.
  await add("ES", "2026-09-30T21:59:59Z", 3); // Still September in Madrid.
  await add("BR", "2026-09-30T22:00:00Z", 2); // Already October there.
  await add("AR", "2026-10-31T22:59:59Z", 2); // Winter time since the 25th: still October.
  await add("JP", "2026-12-05T12:00:00Z", 1);
  await add("FR", "2026-12-15T12:00:00Z", 9); // After the end.
  const past = await buildApp({ ...base, startsAt: new Date("2026-09-10T00:00:00Z"), endsAt: new Date("2026-12-10T00:00:00Z") });
  assert.deepEqual((await past.inject("/api/months")).json(), {
    current: null,
    winners: [
      { month: "2026-12", countries: ["JP"], paints: 1 },
      { month: "2026-10", countries: ["AR", "BR"], paints: 2 },
      { month: "2026-09", countries: ["ES"], paints: 3 },
    ],
  });
  await past.close();

  const ana = await player("ana", "ES", 5);
  const live = await buildApp({ ...base, startsAt: new Date(Date.now() - 1000), endsAt: new Date(Date.now() + 1000 * 86_400_000) });
  await post("/api/paint", { tiles: [1] }, ana.session, live);
  const { current, winners } = (await live.inject("/api/months")).json();
  assert.deepEqual(current.standings, [{ country: "ES", paints: 1 }]);
  assert.ok(Date.parse(current.endsAt) > Date.now() && Date.parse(current.endsAt) <= Date.now() + 31 * 86_400_000);
  assert.deepEqual(winners, []);
  await live.close();
});
