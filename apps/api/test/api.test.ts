import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db.ts";

const url = process.env.DATABASE_URL ?? "";
// These tests wipe tables: refuse to touch anything but the test database.
assert.match(url, /\/pixelwar_test(\?|$)/);

const db = createDb(url);
const outbox: { to: string; token: string }[] = [];
const app = await buildApp({
  db,
  publicUrl: "http://localhost",
  startsAt: new Date(),
  rateLimits: false,
  sendLink: async (to, link) => {
    outbox.push({ to, token: link.split("#entrar=")[1]! });
  },
});

before(() => app.ready());
beforeEach(async () => {
  outbox.length = 0;
  await db.user.deleteMany();
});
after(async () => {
  await app.close();
  await db.$disconnect();
});

const post = (path: string, payload?: object, session?: string) =>
  app.inject({ method: "POST", url: path, payload, cookies: session ? { session } : {} });
const ana = { username: "Ana", email: "ana@example.com", country: "ES" };

async function enter() {
  await post("/api/register", ana);
  const res = await post("/api/verify", { token: outbox[0]!.token });
  return { res, session: res.cookies[0]!.value };
}

test("register, activate and receive 10 once", async () => {
  const { res, session } = await enter();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { username: "Ana", country: "ES", balance: 10, storyRewarded: false });
  const me = await app.inject({ url: "/api/me", cookies: { session } });
  assert.equal(me.json().balance, 10);
  assert.equal((await post("/api/verify", { token: outbox[0]!.token })).statusCode, 410);
});

test("concurrent use of one link opens one session", async () => {
  await post("/api/register", ana);
  const token = outbox[0]!.token;
  const codes = (await Promise.all([1, 2, 3, 4].map(() => post("/api/verify", { token })))).map((r) => r.statusCode);
  assert.equal(codes.filter((c) => c === 200).length, 1);
  assert.equal((await db.user.findFirstOrThrow()).balance, 10);
});

test("story reward is paid once, even in parallel", async () => {
  const { session } = await enter();
  await Promise.all([1, 2, 3, 4].map(() => post("/api/rewards/story", undefined, session)));
  const res = await post("/api/rewards/story", undefined, session);
  assert.equal(res.json().balance, 20);
  assert.equal(res.json().storyRewarded, true);
  assert.equal((await post("/api/rewards/story")).statusCode, 401);
});

test("usernames are unique ignoring case; stale unverified ones are released", async () => {
  await post("/api/register", ana);
  const rival = { ...ana, username: "ANA", email: "other@example.com" };
  assert.equal((await post("/api/register", rival)).statusCode, 409);
  await db.user.updateMany({ data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
  assert.equal((await post("/api/register", rival)).statusCode, 202);
});

test("re-registering a verified email cannot change the account", async () => {
  await enter();
  assert.equal((await post("/api/register", { ...ana, username: "Hacker", country: "FR" })).statusCode, 202);
  const user = await db.user.findFirstOrThrow();
  assert.equal(user.username, "Ana");
  assert.equal(user.country, "ES");
});

test("login does not reveal unknown emails; repeated requests send one mail", async () => {
  assert.equal((await post("/api/login", { email: "nobody@example.com" })).statusCode, 202);
  await post("/api/register", ana);
  await post("/api/register", ana);
  assert.equal(outbox.length, 1);
});

test("expired links and invalid input are rejected; logout ends the session", async () => {
  await post("/api/register", ana);
  await db.loginToken.updateMany({ data: { expiresAt: new Date(0) } });
  assert.equal((await post("/api/verify", { token: outbox[0]!.token })).statusCode, 410);
  assert.equal((await post("/api/register", { ...ana, country: "ZZ" })).json().field, "country");
  assert.equal((await post("/api/register", { ...ana, username: "a b" })).json().field, "username");

  await db.user.deleteMany();
  outbox.length = 0;
  const { session } = await enter();
  assert.equal((await post("/api/logout", undefined, session)).statusCode, 204);
  assert.equal((await app.inject({ url: "/api/me", cookies: { session } })).statusCode, 401);
});
