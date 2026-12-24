import assert from "node:assert/strict";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import { rewardInviter } from "../src/accounts.ts";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db.ts";

const url = process.env.DATABASE_URL ?? "";
assert.match(url, /\/pixelwar_test(\?|$)/);

const db = createDb(url);
const google = {
  clientId: "client",
  clientSecret: "secret",
  authUrl: "https://google.test/auth",
  tokenUrl: "https://google.test/token",
};
const ads = { videoUrl: "/ads/test.mp4", linkUrl: null, seconds: 15, dailyLimit: 2 };
const paypal = { api: "https://paypal.test", clientId: "id", secret: "secret" };
const app = await buildApp({
  db,
  publicUrl: "http://localhost",
  startsAt: new Date(0),
  rateLimits: false,
  sendLink: null,
  google,
  ads,
  paypal,
});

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

type Jar = Record<string, string>;
async function send(jar: Jar, method: "GET" | "POST", path: string, payload?: object) {
  const res = await app.inject({ method, url: path, payload, cookies: jar });
  for (const { name, value } of res.cookies) {
    if (value) jar[name] = value;
    else delete jar[name];
  }
  return res;
}
async function guest(username: string, invite?: string, jar: Jar = {}) {
  const res = await send(jar, "POST", "/api/guest", { username, country: "ES", invite });
  assert.equal(res.statusCode, 200, res.body);
  return jar;
}
const me = async (jar: Jar) => (await send(jar, "GET", "/api/me")).json();

/** Goes to "Google" and back as the given account. */
async function withGoogle(t: TestContext, jar: Jar, sub: string, claims: object = {}, back = "/mapa/es") {
  const start = new URL((await send(jar, "GET", `/api/auth/google?back=${back}`)).headers.location!);
  assert.equal(start.origin + start.pathname, google.authUrl);
  assert.equal(start.searchParams.get("redirect_uri"), "http://localhost/api/auth/google/callback");
  const token = {
    iss: "https://accounts.google.com",
    aud: "client",
    exp: Date.now() / 1000 + 60,
    nonce: start.searchParams.get("nonce"),
    sub,
    ...claims,
  };
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ id_token: `x.${Buffer.from(JSON.stringify(token)).toString("base64url")}.x` }),
  );
  const res = await send(jar, "GET", `/api/auth/google/callback?code=c&state=${start.searchParams.get("state")}`);
  mock.mock.restore();
  return res.headers.location;
}

test("a guest plays at once, but must save the account to buy, watch ads or invite", async (t) => {
  const jar = await guest("Ana");
  assert.deepEqual(await me(jar), {
    username: "Ana",
    country: "ES",
    balance: 10,
    gifts: true,
    saved: false,
    storyRewarded: false,
    friends: 0,
  });
  assert.equal((await send(jar, "POST", "/api/paint", { tile: 3 })).json().balance, 9);
  for (const path of ["/api/shop/paypal", "/api/ads/start"]) {
    assert.equal((await send(jar, "POST", path, { quantity: 10 })).json().error, "save_first", path);
  }
  assert.equal(await withGoogle(t, jar, "g1"), "/mapa/es?google=saved");
  assert.equal((await me(jar)).saved, true);
  assert.equal((await send(jar, "POST", "/api/ads/start")).statusCode, 200);
});

test("google opens the saved account from another browser and never merges guests", async (t) => {
  const ana = await guest("Ana");
  await withGoogle(t, ana, "g1");
  const phone: Jar = {};
  assert.equal(await withGoogle(t, phone, "g1"), "/mapa/es?google=entered");
  assert.equal((await me(phone)).username, "Ana");

  const second = await guest("Bea");
  assert.equal(await withGoogle(t, second, "g1"), "/mapa/es?google=existing");
  const profile = await me(second);
  assert.equal(profile.username, "Ana");
  assert.equal(profile.balance, 10);

  assert.equal(await withGoogle(t, ana, "g2"), "/mapa/es?google=other");
  assert.equal((await me(ana)).username, "Ana");
  assert.equal(await withGoogle(t, {}, "g3"), "/mapa/es?google=unknown");
  assert.equal(await db.user.count({ where: { googleId: { not: null } } }), 1);
});

test("two guests racing for one google account: only one gets it", async (t) => {
  const jars = [await guest("Ana"), await guest("Bea")];
  await withGoogle(t, jars[0]!, "g1");
  await withGoogle(t, jars[1]!, "g1");
  assert.equal(await db.user.count({ where: { googleId: "g1" } }), 1);
});

test("forged, stale or cancelled google answers do nothing", async (t) => {
  const jar = await guest("Ana");
  assert.equal(await withGoogle(t, jar, "g1", { aud: "someone-else" }), "/mapa/es?google=error");
  assert.equal(await withGoogle(t, jar, "g1", { nonce: "old" }), "/mapa/es?google=error");
  assert.equal(await withGoogle(t, jar, "g1", { exp: 1 }), "/mapa/es?google=error");
  assert.equal(await withGoogle(t, jar, "g1", { iss: "https://evil.test" }), "/mapa/es?google=error");
  const callback = "/api/auth/google/callback";
  assert.equal((await send(jar, "GET", `${callback}?code=c&state=x`)).headers.location, "/?google=error");
  const start = new URL((await send(jar, "GET", "/api/auth/google?back=/mapa")).headers.location!);
  const cancelled = await send(jar, "GET", `${callback}?error=access_denied&state=${start.searchParams.get("state")}`);
  assert.equal(cancelled.headers.location, "/mapa");
  assert.equal((await me(jar)).saved, false);
  // Never sends anybody to another site.
  assert.equal(await withGoogle(t, jar, "g1", {}, "https://evil.test"), "/?google=saved");
  assert.equal(await withGoogle(t, jar, "g1", {}, "//evil.test"), "/?google=saved");
});

test("names: taken while in use, free once a lost guest is gone", async () => {
  const jar = await guest("Ana");
  const again = () => send({}, "POST", "/api/guest", { username: "ANA", country: "FR" });
  assert.equal((await again()).json().error, "username_taken");
  const old = { createdAt: new Date(Date.now() - 25 * 3_600_000) };
  await db.user.updateMany({ data: old });
  assert.equal((await again()).statusCode, 409);
  await send(jar, "POST", "/api/logout");
  assert.equal((await again()).statusCode, 200);
  // A saved account keeps its name for good.
  await db.user.updateMany({ data: { ...old, googleId: "g1" } });
  await db.session.deleteMany();
  assert.equal((await again()).statusCode, 409);
});

test("visits keep the session alive; email is off without a mail server", async () => {
  const jar = await guest("Ana");
  await db.session.updateMany({ data: { expiresAt: new Date(Date.now() + 86_400_000) } });
  await me(jar);
  const { expiresAt } = await db.session.findFirstOrThrow();
  assert.ok(expiresAt.getTime() > Date.now() + 179 * 86_400_000);
  const config = (await app.inject("/api/config")).json();
  assert.deepEqual([config.google, config.email], [true, false]);
  assert.equal((await send({}, "POST", "/api/register", {})).statusCode, 404);
});

test("each friend who comes through the link and saves the account pays 10, once", async (t) => {
  const ana = await guest("Ana");
  // A guest has no link yet.
  assert.equal((await app.inject("/api/invite/ana")).statusCode, 404);
  await withGoogle(t, ana, "g-ana");
  assert.deepEqual((await app.inject("/api/invite/ANA")).json(), { username: "Ana", country: "ES" });

  const bea = await guest("Bea", "ana");
  assert.equal((await me(ana)).balance, 10);
  await withGoogle(t, bea, "g-bea");
  await withGoogle(t, bea, "g-bea");
  await withGoogle(t, await guest("Leo", "Ana"), "g-leo");
  assert.deepEqual([(await me(ana)).balance, (await me(ana)).friends], [30, 2]);
  // The friend gets the usual welcome, nothing else.
  assert.equal((await me(bea)).balance, 10);

  // Same browser as Ana: no welcome gift, and nothing for the link either.
  await send(ana, "POST", "/api/logout");
  const own = await guest("Ana2", "ana", ana);
  await withGoogle(t, own, "g-ana2");
  assert.equal((await me(own)).balance, 0);
  await guest("Solo", "nobody");
  assert.equal(await db.ledgerEntry.count({ where: { reason: "invite" } }), 2);
});

test("no more than ten rewarded friends a day, even at once", async (t) => {
  const ana = await guest("Ana");
  await withGoogle(t, ana, "g-ana");
  const { id } = await db.user.findUniqueOrThrow({ where: { usernameKey: "ana" } });
  const friends = await Promise.all(
    Array.from({ length: 13 }, (_, i) =>
      db.user.create({ data: { username: `f${i}`, usernameKey: `f${i}`, country: "ES", googleId: `f${i}`, invitedById: id } }),
    ),
  );
  await Promise.all(friends.map((friend) => db.$transaction((tx) => rewardInviter(tx, friend.id), { maxWait: 10_000 })));
  assert.deepEqual([(await me(ana)).balance, (await me(ana)).friends], [110, 10]);
});

test("deleting the account and coming back does not count as another friend", async (t) => {
  const ana = await guest("Ana");
  await withGoogle(t, ana, "g-ana");
  for (const name of ["Bea", "Bea2", "Bea3"]) {
    const bea = await guest(name, "ana");
    await withGoogle(t, bea, "g-bea");
    assert.equal((await send(bea, "POST", "/api/account/delete")).statusCode, 204);
  }
  assert.equal((await me(ana)).balance, 20);
});
