import { z } from "zod";
import { DEFAULT_START } from "../../../shared/game.ts";

// Compose passes unset variables as empty strings.
const optional = z.string().optional().transform((value) => value || undefined);

const integer = (fallback: number, min: number, max: number) =>
  z.preprocess((value) => value || undefined, z.coerce.number().int().min(min).max(max).default(fallback));

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PUBLIC_URL: z.url().transform((u) => u.replace(/\/+$/, "")),
  SMTP_URL: z.string().min(1),
  MAIL_FROM: z.string().min(1),
  PORT: z.coerce.number().default(3000),
  GAME_START: optional
    .transform((value) => new Date(value ?? DEFAULT_START))
    .refine((date) => !Number.isNaN(date.getTime()), "invalid date"),
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  PAYPAL_CLIENT_ID: optional,
  PAYPAL_CLIENT_SECRET: optional,
  PAYPAL_API: z.preprocess((value) => value || undefined, z.url().default("https://api-m.paypal.com")),
  AD_VIDEO_URL: optional,
  AD_LINK_URL: optional,
  AD_SECONDS: integer(15, 5, 120),
  AD_DAILY_LIMIT: integer(15, 1, 100),
  TURNSTILE_SITE_KEY: optional,
  TURNSTILE_SECRET_KEY: optional,
  GIFTS_PER_NETWORK: integer(4, 1, 10_000),
});

export type Config = z.infer<typeof schema>;
export const loadConfig = (): Config => schema.parse(process.env);

export const stripeOptions = (config: Config) =>
  config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET
    ? { secretKey: config.STRIPE_SECRET_KEY, webhookSecret: config.STRIPE_WEBHOOK_SECRET }
    : null;

export const paypalOptions = (config: Config) =>
  config.PAYPAL_CLIENT_ID && config.PAYPAL_CLIENT_SECRET
    ? { api: config.PAYPAL_API, clientId: config.PAYPAL_CLIENT_ID, secret: config.PAYPAL_CLIENT_SECRET }
    : null;

export const captchaOptions = (config: Config) =>
  config.TURNSTILE_SITE_KEY && config.TURNSTILE_SECRET_KEY
    ? { siteKey: config.TURNSTILE_SITE_KEY, secret: config.TURNSTILE_SECRET_KEY }
    : null;

export const adOptions = (config: Config) =>
  config.AD_VIDEO_URL
    ? {
        videoUrl: config.AD_VIDEO_URL,
        linkUrl: config.AD_LINK_URL ?? null,
        seconds: config.AD_SECONDS,
        dailyLimit: config.AD_DAILY_LIMIT,
      }
    : null;
