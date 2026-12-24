import { z } from "zod";
import { DEFAULT_END, DEFAULT_START } from "../../../shared/game.ts";

// Compose passes unset variables as empty strings.
const optional = z.string().optional().transform((value) => value || undefined);

const integer = (fallback: number, min: number, max: number) =>
  z.preprocess((value) => value || undefined, z.coerce.number().int().min(min).max(max).default(fallback));

const date = (fallback: string) =>
  optional
    .transform((value) => new Date(value ?? fallback))
    .refine((value) => !Number.isNaN(value.getTime()), "invalid date");

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PUBLIC_URL: z.url().transform((u) => u.replace(/\/+$/, "")),
  GOOGLE_CLIENT_ID: optional,
  GOOGLE_CLIENT_SECRET: optional,
  GOOGLE_AUTH_URL: z.url().default("https://accounts.google.com/o/oauth2/v2/auth"),
  GOOGLE_TOKEN_URL: z.url().default("https://oauth2.googleapis.com/token"),
  SMTP_URL: optional,
  MAIL_FROM: optional,
  PORT: z.coerce.number().default(3000),
  GAME_START: date(DEFAULT_START),
  GAME_END: date(DEFAULT_END),
  STRIPE_SECRET_KEY: optional,
  STRIPE_WEBHOOK_SECRET: optional,
  PAYPAL_CLIENT_ID: optional,
  PAYPAL_CLIENT_SECRET: optional,
  PAYPAL_API: z.preprocess((value) => value || undefined, z.url().default("https://api-m.paypal.com")),
  INSTAGRAM_USERNAME: optional.transform((value) => value?.replace(/^@/, "")),
  INSTAGRAM_ACCESS_TOKEN: optional,
  INSTAGRAM_APP_SECRET: optional,
  INSTAGRAM_VERIFY_TOKEN: optional,
  AD_VIDEO_URL: optional,
  AD_LINK_URL: optional,
  AD_SECONDS: integer(15, 5, 120),
  AD_DAILY_LIMIT: integer(15, 1, 100),
  TURNSTILE_SITE_KEY: optional,
  TURNSTILE_SECRET_KEY: optional,
  GIFTS_PER_NETWORK: integer(15, 1, 10_000),
}).refine((config) => config.GAME_START < config.GAME_END, "GAME_END must be after GAME_START");

export type Config = z.infer<typeof schema>;
export const loadConfig = (): Config => schema.parse(process.env);

export const googleOptions = (config: Config) =>
  config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET
    ? {
        clientId: config.GOOGLE_CLIENT_ID,
        clientSecret: config.GOOGLE_CLIENT_SECRET,
        authUrl: config.GOOGLE_AUTH_URL,
        tokenUrl: config.GOOGLE_TOKEN_URL,
      }
    : null;

export const mailOptions = (config: Config) =>
  config.SMTP_URL && config.MAIL_FROM ? { url: config.SMTP_URL, from: config.MAIL_FROM } : null;

export const stripeOptions = (config: Config) =>
  config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET
    ? { secretKey: config.STRIPE_SECRET_KEY, webhookSecret: config.STRIPE_WEBHOOK_SECRET }
    : null;

export const paypalOptions = (config: Config) =>
  config.PAYPAL_CLIENT_ID && config.PAYPAL_CLIENT_SECRET
    ? { api: config.PAYPAL_API, clientId: config.PAYPAL_CLIENT_ID, secret: config.PAYPAL_CLIENT_SECRET }
    : null;

export const instagramOptions = (config: Config) =>
  config.INSTAGRAM_USERNAME &&
  config.INSTAGRAM_ACCESS_TOKEN &&
  config.INSTAGRAM_APP_SECRET &&
  config.INSTAGRAM_VERIFY_TOKEN
    ? {
        username: config.INSTAGRAM_USERNAME,
        accessToken: config.INSTAGRAM_ACCESS_TOKEN,
        appSecret: config.INSTAGRAM_APP_SECRET,
        verifyToken: config.INSTAGRAM_VERIFY_TOKEN,
      }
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
