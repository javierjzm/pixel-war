import nodemailer from "nodemailer";
import type { Config } from "./config.ts";

export type Locale = "es" | "en";
export type SendLink = (to: string, link: string, locale: Locale) => Promise<void>;

const copy = {
  es: {
    subject: "Tu acceso a Pixel World War I",
    intro: "Pulsa para entrar en Pixel World War I:",
    button: "Entrar",
    outro: "El enlace caduca en 24 horas y solo sirve una vez. Si no lo has pedido tú, ignora este correo.",
  },
  en: {
    subject: "Your Pixel World War I access",
    intro: "Click to enter Pixel World War I:",
    button: "Enter",
    outro: "This link expires in 24 hours and works once. If you didn't request it, ignore this email.",
  },
};

export function createMailer(config: Config): SendLink {
  const transport = nodemailer.createTransport(config.SMTP_URL);
  return async (to, link, locale) => {
    const t = copy[locale];
    await transport.sendMail({
      from: config.MAIL_FROM,
      to,
      subject: t.subject,
      text: `${t.intro}\n\n${link}\n\n${t.outro}`,
      html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;padding:32px;background:#0b1520;color:#f4f7fb">
<h1 style="font-size:22px">PIXEL WORLD WAR I</h1><p>${t.intro}</p>
<p><a href="${link}" style="display:inline-block;padding:14px 28px;background:#d9f36b;color:#0b1520;font-weight:bold;text-decoration:none;border-radius:8px">${t.button}</a></p>
<p style="color:#a9b7c6;font-size:13px">${t.outro}</p></div>`,
    });
  };
}
