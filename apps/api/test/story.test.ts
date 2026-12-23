import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { after, before, beforeEach, test, type TestContext } from "node:test";
import { sha256 } from "../src/accounts.ts";
import { buildApp } from "../src/app.ts";
import { createDb } from "../src/db.ts";

const url = process.env.DATABASE_URL ?? "";
assert.match(url, /\/pixelwar_test(\?|$)/);

const db = createDb(url);
const instagram = { username: "pixelgame", accessToken: "first", appSecret: "app-secret", verifyToken: "verify-me" };
const base = { db, publicUrl: "http://localhost", startsAt: new Date(0), rateLimits: false, sendLink: async () => {} };
const app = await buildApp({ ...base, instagram });

before(() => app.ready());
beforeEach(async () => {
  await db.user.deleteMany();
  await db.storyClaim.deleteMany();
  await db.instagramToken.deleteMany();
});
after(async () => {
  await app.close();
  await db.$disconnect();
});

async function player(name: string) {
  const email = `${name}@example.com`;
  const user = await db.user.create({
    data: { username: name, usernameKey: name, email, emailKey: email, country: "ES" },
  });
  await db.session.create({ data: { hash: sha256(name), userId: user.id, expiresAt: new Date(Date.now() + 60_000) } });
  return name;
}
const claim = (session: string, code: string) =>
  app.inject({ method: "POST", url: "/api/rewards/story", payload: { code }, cookies: { session } });

/** Same shape as the example in Meta's story mention documentation. */
const mention = (sender: string, type = "story_mention") => ({
  object: "instagram",
  entry: [
    {
      id: "OUR_ACCOUNT",
      time: 1,
      messaging: [
        {
          sender: { id: sender },
          recipient: { id: "OUR_ACCOUNT" },
          timestamp: 1,
          message: { mid: "MID", attachments: [{ type, payload: { url: "https://cdn.test/story" } }] },
        },
      ],
    },
  ],
});
function notify(body: object, secret = instagram.appSecret) {
  const payload = JSON.stringify(body);
  const signature = `sha256=${createHmac("sha256", secret).update(payload).digest("hex")}`;
  return app.inject({
    method: "POST",
    url: "/api/instagram/webhook",
    payload,
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
  });
}
function fakeInstagram(t: TestContext) {
  const state = { sent: [] as { to: string; code: string; bytes: number; token: string }[], down: false };
  t.mock.method(globalThis, "fetch", async (target: string, init: RequestInit = {}) => {
    if (state.down) return new Response("down", { status: 500 });
    if (target.includes("/refresh_access_token")) return Response.json({ access_token: "second", expires_in: 5_184_000 });
    assert.equal(target, "https://graph.instagram.com/v27.0/me/messages");
    const { recipient, message } = JSON.parse(String(init.body));
    state.sent.push({
      to: recipient.id,
      code: /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(message.text)![0],
      bytes: Buffer.byteLength(message.text),
      token: new Headers(init.headers).get("authorization")!,
    });
    return Response.json({ recipient_id: recipient.id, message_id: "m" });
  });
  return state;
}

test("a mention gets one code, worth 10 paints once", async (t) => {
  const { sent } = fakeInstagram(t);
  const [ana, leo] = [await player("ana"), await player("leo")];
  const notices = await Promise.all([1, 2, 3].map(() => notify(mention("IG1"))));
  assert.deepEqual(notices.map((res) => res.statusCode), [200, 200, 200]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "IG1");
  assert.ok(sent[0]!.bytes <= 1000);

  assert.equal((await claim(ana, "WRONG-CODE")).json().error, "story_code");
  const both = await Promise.all([claim(ana, sent[0]!.code.toLowerCase()), claim(leo, sent[0]!.code)]);
  assert.deepEqual(both.map((res) => res.statusCode).sort(), [200, 410]);
  assert.equal(both.find((res) => res.statusCode === 200)!.json().balance, 10);

  // The same Instagram account never gets another one, not even later.
  await db.storyClaim.updateMany({ data: { expiresAt: new Date(0) } });
  await notify(mention("IG1"));
  assert.equal(sent.length, 1);
});

test("a rewarded player does not use up a second code", async (t) => {
  const { sent } = fakeInstagram(t);
  const [ana, leo] = [await player("ana"), await player("leo")];
  await notify(mention("IG1"));
  await notify(mention("IG2"));
  await claim(ana, sent[0]!.code);
  assert.equal((await claim(ana, sent[1]!.code)).json().balance, 10);
  assert.equal((await claim(leo, sent[1]!.code)).json().balance, 10);
});

test("an account without gifts cannot claim", async (t) => {
  const { sent } = fakeInstagram(t);
  const ana = await player("ana");
  await db.user.updateMany({ data: { gifts: false } });
  await notify(mention("IG1"));
  assert.equal((await claim(ana, sent[0]!.code)).json().error, "gift_limit");
});

test("forged notices, other messages and our own are ignored; expired codes fail", async (t) => {
  const { sent } = fakeInstagram(t);
  const ana = await player("ana");
  assert.equal((await notify(mention("IG1"), "other-secret")).statusCode, 400);
  assert.equal((await app.inject({ method: "POST", url: "/api/instagram/webhook", payload: mention("IG1") })).statusCode, 400);
  assert.equal((await notify(mention("IG1", "image"))).statusCode, 200);
  assert.equal((await notify(mention("OUR_ACCOUNT"))).statusCode, 200);
  assert.equal((await notify({ object: "instagram", entry: [{ id: "OUR_ACCOUNT", changes: [] }] })).statusCode, 200);
  assert.equal(sent.length, 0);
  await notify(mention("IG1"));
  await db.storyClaim.updateMany({ data: { expiresAt: new Date(0) } });
  assert.equal((await claim(ana, sent[0]!.code)).statusCode, 410);
  await notify(mention("IG1"));
  assert.equal((await claim(ana, sent[1]!.code)).json().balance, 10);
});

test("if the message cannot be sent, Instagram's retry gets a new code", async (t) => {
  const state = fakeInstagram(t);
  state.down = true;
  assert.equal((await notify(mention("IG1"))).statusCode, 503);
  state.down = false;
  assert.equal((await notify(mention("IG1"))).statusCode, 200);
  assert.equal((await claim(await player("ana"), state.sent[0]!.code)).json().balance, 10);
});

test("webhook handshake, public account and token renewal", async (t) => {
  const { sent } = fakeInstagram(t);
  const handshake = (token: string) =>
    app.inject(`/api/instagram/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=1158201444`);
  assert.equal((await handshake("verify-me")).body, "1158201444");
  assert.equal((await handshake("nope")).statusCode, 403);
  assert.equal((await app.inject("/api/config")).json().instagram, "pixelgame");

  const live = await buildApp({ ...base, instagram });
  await live.listen({ port: 0, host: "127.0.0.1" });
  for (let i = 0; i < 50 && !(await db.instagramToken.count()); i++) await new Promise((r) => setTimeout(r, 50));
  await live.close();
  await notify(mention("IG9"));
  assert.equal(sent[0]!.token, "Bearer second");
});
