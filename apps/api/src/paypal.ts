import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { PAINT_PRICE_CENTS } from "../../../shared/game.ts";
import { type Accounts, credit, revoke } from "./accounts.ts";
import type { Db } from "./db.ts";
import { HttpError } from "./errors.ts";
import type { Schedule } from "./schedule.ts";
import { checkoutBody } from "./shop.ts";

export type PayPalOptions = { api: string; clientId: string; secret: string };
type Options = { db: Db; accounts: Accounts; schedule: Schedule; publicUrl: string; paypal: PayPalOptions };

const orderId = z.string().regex(/^[A-Z0-9]{1,36}$/);
const captureBody = z.object({ orderId });
const orderSchema = z.object({
  status: z.string(),
  purchase_units: z
    .array(
      z.object({
        custom_id: z.string(),
        payments: z
          .object({
            captures: z
              .array(
                z.object({
                  id: z.string(),
                  status: z.string(),
                  amount: z.object({ currency_code: z.string(), value: z.string() }),
                }),
              )
              .default([]),
            refunds: z
              .array(z.object({ status: z.string(), amount: z.object({ value: z.string() }) }))
              .default([]),
          })
          .optional(),
      }),
    )
    .length(1),
});
const purchase = z.tuple([z.uuid(), z.coerce.number().int().positive()]);
const webhookBody = z.object({
  event_type: z.string(),
  resource: z.object({
    id: z.string().optional(),
    supplementary_data: z.object({ related_ids: z.object({ order_id: orderId.optional() }) }).optional(),
  }),
});

const refundedBody = z.object({
  event_type: z.string(),
  resource: z.object({ id: z.string(), links: z.array(z.object({ href: z.string() })).default([]) }),
});
const captureSchema = z.object({
  supplementary_data: z.object({ related_ids: z.object({ order_id: orderId }) }),
});

const price = (quantity: number) => ((quantity * PAINT_PRICE_CENTS) / 100).toFixed(2);

export async function registerPayPal(app: FastifyInstance, options: Options) {
  const { db, accounts, schedule, publicUrl, paypal } = options;
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken() {
    if (token && token.expiresAt > Date.now()) return token.value;
    const res = await fetch(`${paypal.api}/v1/oauth2/token`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${paypal.clientId}:${paypal.secret}`).toString("base64")}` },
      body: new URLSearchParams({ grant_type: "client_credentials" }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`PayPal login failed: HTTP ${res.status}`);
    const body = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: body.access_token, expiresAt: Date.now() + (body.expires_in - 60) * 1000 };
    return token.value;
  }

  async function call(method: "GET" | "POST", path: string, body?: object) {
    const res = await fetch(`${paypal.api}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${await accessToken()}`,
        "content-type": "application/json",
        ...(method === "POST" && { "paypal-request-id": randomUUID() }),
      },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) token = null;
    return res;
  }

  async function readOrder(id: string) {
    const res = await call("GET", `/v2/checkout/orders/${id}`);
    if (res.status === 404) throw new HttpError(404, "order_not_found");
    if (!res.ok) throw new Error(`PayPal order ${id}: HTTP ${res.status}`);
    return orderSchema.parse(await res.json());
  }

  /**
   * Charges an approved order and pays the paints. Safe to call any number of times, by anyone:
   * the order is always read from PayPal, and the paints go to the account that created it.
   */
  async function settle(id: string): Promise<{ status: "completed" | "pending" | "declined"; paints: number }> {
    let order = await readOrder(id);
    let refused = false;
    if (order.status === "APPROVED") {
      // Not charged: the paints could no longer be used.
      if (schedule.hasEnded()) return { status: "declined", paints: 0 };
      const res = await call("POST", `/v2/checkout/orders/${id}/capture`, {});
      // 422 also means that the buyer's return and the webhook met here and the other one charged it.
      refused = res.status === 422;
      if (!res.ok && res.status !== 409 && !refused) throw new Error(`PayPal capture ${id}: HTTP ${res.status}`);
      order = await readOrder(id);
    }
    const [unit] = order.purchase_units;
    const [userId, quantity] = purchase.parse(unit!.custom_id.split(":"));
    const capture = unit!.payments?.captures[0];
    if (!capture) return { status: refused ? "declined" : "pending", paints: quantity };
    if (capture.status === "DECLINED" || capture.status === "FAILED") return { status: "declined", paints: quantity };
    if (capture.status !== "COMPLETED") return { status: "pending", paints: quantity };
    if (capture.amount.currency_code !== "EUR" || capture.amount.value !== price(quantity)) {
      throw new Error(`PayPal capture ${capture.id}: paid amount does not match ${quantity} paints`);
    }
    await db.$transaction((tx) =>
      credit(tx, { key: `paypal:${capture.id}`, userId, amount: quantity, reason: "purchase" }),
    );
    return { status: "completed", paints: quantity };
  }

  /** Takes back the paints of a refunded or reversed payment, again by what PayPal says about the order. */
  async function takeBack(body: unknown) {
    const { event_type: type, resource } = refundedBody.parse(body);
    // The notice carries either the capture or a refund that links to it.
    const linked = resource.links.map(({ href }) => /\/payments\/captures\/([A-Z0-9]+)$/.exec(href)?.[1]).find(Boolean);
    const captureId = z.string().regex(/^[A-Z0-9]{1,36}$/).parse(linked ?? resource.id);
    const res = await call("GET", `/v2/payments/captures/${captureId}`);
    if (res.status === 404) throw new HttpError(404, "capture_not_found");
    if (!res.ok) throw new Error(`PayPal capture ${captureId}: HTTP ${res.status}`);
    const { related_ids: related } = captureSchema.parse(await res.json()).supplementary_data;
    const [unit] = (await readOrder(related.order_id)).purchase_units;
    const [, quantity] = purchase.parse(unit!.custom_id.split(":"));
    const { captures = [], refunds = [] } = unit!.payments ?? {};
    const capture = captures.find(({ id }) => id === captureId);
    const cents = refunds
      .filter(({ status }) => status === "COMPLETED")
      .reduce((sum, { amount }) => sum + Math.round(Number(amount.value) * 100), 0);
    const total = capture?.status === "REFUNDED" ? quantity : Math.ceil(cents / PAINT_PRICE_CENTS);
    if (!total) return app.log.error(`${type} for capture ${captureId} without a refund: check it by hand`);
    await db.$transaction((tx) => revoke(tx, `paypal:${captureId}`, total));
  }

  app.post("/api/shop/paypal", async (req) => {
    schedule.assertSelling();
    const user = await accounts.requireSaved(req);
    const { quantity, locale } = checkoutBody.parse(req.body);
    try {
      const res = await call("POST", "/v2/checkout/orders", {
        intent: "CAPTURE",
        purchase_units: [
          {
            custom_id: `${user.id}:${quantity}`,
            description: `${quantity} ${locale === "es" ? "pintadas" : "paints"} · Pixel World War I`,
            amount: { currency_code: "EUR", value: price(quantity) },
          },
        ],
        payment_source: {
          paypal: {
            experience_context: {
              brand_name: "Pixel World War I",
              locale: locale === "es" ? "es-ES" : "en-GB",
              shipping_preference: "NO_SHIPPING",
              user_action: "PAY_NOW",
              return_url: `${publicUrl}/mapa?pago=paypal`,
              cancel_url: `${publicUrl}/mapa`,
            },
          },
        },
      });
      const order = (await res.json()) as { links?: { rel: string; href: string }[] };
      const url = order.links?.find((link) => link.rel === "payer-action")?.href;
      if (!res.ok || !url) throw new Error(`PayPal create order: HTTP ${res.status}`);
      return { url };
    } catch (error) {
      req.log.error(error);
      throw new HttpError(502, "shop_unavailable");
    }
  });

  app.post("/api/shop/paypal/capture", async (req) => {
    const user = await accounts.requireUser(req);
    const result = await settle(captureBody.parse(req.body).orderId);
    return { ...result, profile: await accounts.profile(user.id) };
  });

  // Covers buyers who never come back to the site. The message is only a hint about which order
  // to look at, so a forged one achieves nothing. On an error PayPal retries for three days.
  app.post(
    "/api/shop/paypal/webhook",
    { bodyLimit: 1_048_576, config: { rateLimit: { max: 600, timeWindow: "1 minute" } } },
    async (req) => {
      const { event_type: type, resource } = webhookBody.parse(req.body);
      if (type === "CHECKOUT.ORDER.APPROVED") await settle(orderId.parse(resource.id));
      else if (type === "PAYMENT.CAPTURE.COMPLETED") {
        await settle(orderId.parse(resource.supplementary_data?.related_ids.order_id));
      } else if (type === "PAYMENT.CAPTURE.REFUNDED" || type === "PAYMENT.CAPTURE.REVERSED") await takeBack(req.body);
      return { received: true };
    },
  );
}
