import { buildApp } from "./app.ts";
import {
  adOptions,
  captchaOptions,
  googleOptions,
  instagramOptions,
  loadConfig,
  mailOptions,
  paypalOptions,
  stripeOptions,
} from "./config.ts";
import { createDb } from "./db.ts";
import { createMailer } from "./mail.ts";

const config = loadConfig();
const mail = mailOptions(config);
const db = createDb(config.DATABASE_URL);
const app = await buildApp({
  db,
  sendLink: mail && createMailer(mail),
  google: googleOptions(config),
  publicUrl: config.PUBLIC_URL,
  startsAt: config.GAME_START,
  endsAt: config.GAME_END,
  stripe: stripeOptions(config),
  paypal: paypalOptions(config),
  instagram: instagramOptions(config),
  ads: adOptions(config),
  captcha: captchaOptions(config),
  giftsPerNetwork: config.GIFTS_PER_NETWORK,
  logger: true,
});

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await app.close();
    await db.$disconnect();
    process.exit(0);
  });
}

await app.listen({ host: "0.0.0.0", port: config.PORT });
