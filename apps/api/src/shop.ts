import type { FastifyInstance } from "fastify";
import Stripe from "stripe";
import { z } from "zod";
import { MAX_PURCHASE, MIN_PURCHASE, PAINT_PRICE_CENTS } from "../../../shared/game.ts";
import { type Accounts, credit, revoke } from "./accounts.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { Schedule } from "./schedule.ts";
import { useRawJson } from "./rawJson.ts";

export type StripeOptions = { secretKey: string; webhookSecret: string };
type Options = { db: Db; accounts: Accounts; schedule: Schedule; publicUrl: string; stripe: StripeOptions };

export const checkoutBody = z.object({
  quantity: z.number().int().min(MIN_PURCHASE).max(MAX_PURCHASE),
  locale: z.enum(["es", "en"]).default("es"),
  /** The buyer asks for immediate delivery and gives up the right of withdrawal, as EU law requires. */
  consent: z.literal(true),
});
const metadata = z.object({ userId: z.uuid(), quantity: z.coerce.number().int().positive() });

export async function registerShop(app: FastifyInstance, options: Options) {
  const { db, accounts, schedule, publicUrl } = options;
  const stripe = new Stripe(options.stripe.secretKey, { maxNetworkRetries: 1, timeout: 15_000 });

  app.post("/api/shop/checkout", async (req) => {
    schedule.assertSelling();
    const user = await accounts.requireSaved(req);
    const { quantity, locale } = checkoutBody.parse(req.body);
    try {
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        // The longest Stripe allows is 24 hours.
        expires_at: Math.floor(Math.min(Date.now() + 23 * 3_600_000, schedule.endsAt.getTime()) / 1000),
        locale,
        ...(user.email && { customer_email: user.email }),
        line_items: [
          {
            quantity,
            price_data: {
              currency: "eur",
              unit_amount: PAINT_PRICE_CENTS,
              product_data: { name: locale === "es" ? "Pintadas · Pixel World War I" : "Paints · Pixel World War I" },
            },
          },
        ],
        metadata: { userId: user.id, quantity: String(quantity) },
        success_url: `${publicUrl}/mapa?pago=ok`,
        cancel_url: `${publicUrl}/mapa`,
      });
      return { url: session.url };
    } catch (error) {
      req.log.error(error);
      throw new HttpError(502, "shop_unavailable");
    }
  });

  const paymentId = (intent: string | { id: string } | null) => (typeof intent === "string" ? intent : intent?.id);
  const takeBack = (intent: string | { id: string } | null, cents: number) =>
    db.$transaction((tx) => revoke(tx, `stripe:${paymentId(intent)}`, Math.ceil(cents / PAINT_PRICE_CENTS)));

  // Own scope: signature checks need the raw body.
  await app.register(async (scope) => {
    useRawJson(scope);
    scope.post("/api/shop/webhook", { config: { rateLimit: false } }, async (req) => {
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(
          req.body as Buffer,
          String(req.headers["stripe-signature"]),
          options.stripe.webhookSecret,
        );
      } catch {
        throw new HttpError(400, "bad_signature");
      }
      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        const session = event.data.object;
        if (session.payment_status === "paid") {
          const { userId, quantity } = metadata.parse(session.metadata);
          await db.$transaction((tx) =>
            credit(tx, { key: `stripe:${paymentId(session.payment_intent)}`, userId, amount: quantity, reason: "purchase" }),
          );
        }
      } else if (event.type === "charge.refunded") {
        await takeBack(event.data.object.payment_intent, event.data.object.amount_refunded);
      } else if (event.type === "charge.dispute.created") {
        await takeBack(event.data.object.payment_intent, event.data.object.amount);
      }
      return { received: true };
    });
  });
}
