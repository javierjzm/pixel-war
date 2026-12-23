import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  PUBLIC_URL: z.url().transform((u) => u.replace(/\/+$/, "")),
  SMTP_URL: z.string().min(1),
  MAIL_FROM: z.string().min(1),
  PORT: z.coerce.number().default(3000),
});

export type Config = z.infer<typeof schema>;
export const loadConfig = (): Config => schema.parse(process.env);
