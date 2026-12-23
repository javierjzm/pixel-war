// Stand-in for Google sign-in. Local development only: anyone can be anyone here.
import { createServer } from "node:http";

const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const escape = (value) => value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost:4011");
  const query = Object.fromEntries(url.searchParams);
  if (url.pathname === "/auth") {
    const hidden = Object.entries(query).map(([k, v]) => `<input type="hidden" name="${escape(k)}" value="${escape(v)}">`);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<title>Google de pruebas</title><body style="font:18px sans-serif;max-width:420px;margin:80px auto">
<h1>Google de pruebas</h1><p>Solo en local. Cada nombre es una cuenta distinta.</p>
<form action="/accept">${hidden.join("")}<input name="account" value="cuenta1" required style="font:inherit"> <button style="font:inherit">Entrar</button></form>`);
  } else if (url.pathname === "/accept") {
    const back = new URL(query.redirect_uri);
    back.searchParams.set("state", query.state);
    back.searchParams.set("code", encode({ sub: query.account, nonce: query.nonce, aud: query.client_id }));
    res.writeHead(302, { location: back.href }).end();
  } else if (url.pathname === "/token") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const claims = JSON.parse(Buffer.from(new URLSearchParams(body).get("code"), "base64url").toString());
    const token = { iss: "https://accounts.google.com", exp: Math.floor(Date.now() / 1000) + 3600, ...claims };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id_token: `${encode({ alg: "none" })}.${encode(token)}.x` }));
  } else res.writeHead(404).end();
}).listen(4011);
