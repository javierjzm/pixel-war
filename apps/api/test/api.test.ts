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
  giftsPerNetwork: 4,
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
const verify = (token: string, ip: string, device?: string) =>
  app.inject({
    method: "POST",
    url: "/api/verify",
    payload: { token },
    headers: { "x-forwarded-for": ip },
    cookies: device ? { device } : {},
  });
const ana = { username: "Ana", email: "ana@example.com", country: "ES" };

async function enter() {
  await post("/api/register", ana);
  const res = await post("/api/verify", { token: outbox[0]!.token });
  return { res, session: res.cookies[0]!.value };
}

test("register, activate and receive 10 once", async () => {
  const { res, session } = await enter();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json(), { username: "Ana", country: "ES", balance: 10, gifts: true, saved: true, storyRewarded: false });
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

async function activate(name: string, ip: string, device?: string) {
  outbox.length = 0;
  await post("/api/register", { username: name, email: `${name}@example.com`, country: "ES" });
  return verify(outbox[0]!.token, ip, device);
}
const cookieOf = (res: Awaited<ReturnType<typeof verify>>, name: string) =>
  res.cookies.find((cookie) => cookie.name === name)!.value;

test("aliases of one mailbox share one account, and the link goes to the address on file", async () => {
  await post("/api/register", { ...ana, email: "ana.perez@gmail.com" });
  await post("/api/verify", { token: outbox[0]!.token });
  await post("/api/register", { username: "Ana2", email: "AnaPerez+2@googlemail.com", country: "FR" });
  assert.equal(await db.user.count(), 1);
  assert.equal(outbox[1]!.to, "ana.perez@gmail.com");
  await db.loginToken.deleteMany();
  await post("/api/login", { email: "a.n.a.perez@gmail.com" });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(outbox[2]!.to, "ana.perez@gmail.com");
});

test("throwaway mail providers are rejected, subdomains included", async () => {
  for (const email of ["x@mailinator.com", "x@inbox.yopmail.com"]) {
    const res = await post("/api/register", { ...ana, email });
    assert.equal(res.statusCode, 400);
    assert.equal(res.json().error, "disposable_email");
  }
  assert.equal(outbox.length, 0);
});

test("a browser gets the gift once; later accounts play without it", async () => {
  const first = await activate("uno", "203.0.113.1");
  const second = await activate("dos", "203.0.113.2", cookieOf(first, "device"));
  assert.equal(first.json().balance, 10);
  assert.equal(second.json().balance, 0);
  assert.equal(second.json().gifts, false);
  const story = await post("/api/rewards/story", undefined, cookieOf(second, "session"));
  assert.equal(story.statusCode, 403);
  assert.equal(story.json().error, "gift_limit");
  // Logging in to the first account from that browser changes nothing.
  outbox.length = 0;
  await db.loginToken.deleteMany();
  await post("/api/login", { email: "uno@example.com" });
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await verify(outbox[0]!.token, "203.0.113.1", cookieOf(first, "device"))).json().balance, 10);
});

test("a network gets four gifts a day, even in parallel, and is forgotten afterwards", async () => {
  const names = ["n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"].map((name) => `${name}x`);
  for (const name of names) await post("/api/register", { username: name, email: `${name}@example.com`, country: "ES" });
  // Same IPv6 /64: one home line.
  const all = await Promise.all(outbox.map(({ token }, i) => verify(token, `2001:db8:0:7::${i + 1}`)));
  assert.deepEqual(all.map((res) => res.statusCode), Array(8).fill(200));
  assert.equal(all.filter((res) => res.json().balance === 10).length, 4);
  assert.equal((await activate("fuera", "2001:db8:0:8::1")).json().balance, 10);

  await db.user.updateMany({ data: { verifiedAt: new Date(Date.now() - 25 * 3_600_000) } });
  assert.equal((await activate("manana", "2001:db8:0:7::99")).json().balance, 10);
  const later = await buildApp({ db, publicUrl: "http://localhost", startsAt: new Date(), sendLink: async () => {} });
  await later.ready();
  await later.close();
  assert.equal(await db.user.count({ where: { network: { not: null } } }), 1);
});

test("sign-up needs a valid captcha when it is configured", async (t) => {
  const guarded = await buildApp({
    db,
    publicUrl: "http://localhost",
    startsAt: new Date(),
    rateLimits: false,
    sendLink: async () => {},
    captcha: { siteKey: "site", secret: "secret" },
  });
  t.after(() => guarded.close());
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) =>
    Response.json({ success: (init.body as URLSearchParams).get("response") === "good" }),
  );
  const attempt = (captcha?: string) =>
    guarded.inject({ method: "POST", url: "/api/register", payload: { ...ana, captcha } });
  assert.equal((await attempt()).json().error, "captcha");
  assert.equal((await attempt("bad")).json().error, "captcha");
  assert.equal(await db.user.count(), 0);
  assert.equal((await attempt("good")).statusCode, 202);
  assert.equal((await guarded.inject("/api/config")).json().captcha, "site");
});
