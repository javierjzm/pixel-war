import { readFileSync } from "node:fs";
import { isIPv6 } from "node:net";
import { HttpError } from "./errors.ts";

export type CaptchaOptions = { siteKey: string; secret: string };

const disposable = new Set(
  readFileSync(new URL("disposable-domains.txt", import.meta.url), "utf8").split(/\r?\n/).filter(Boolean),
);

/** The mailbox behind an address: "a.na+1@googlemail.com" and "ana@gmail.com" are the same person. */
export function canonicalEmail(email: string) {
  const at = email.lastIndexOf("@");
  const domain = email.slice(at + 1);
  const name = email.slice(0, at).replace(/(.)\+.*$/, "$1");
  return domain === "gmail.com" || domain === "googlemail.com"
    ? `${name.replaceAll(".", "")}@gmail.com`
    : `${name}@${domain}`;
}

/** True for throwaway mail providers, subdomains included. */
export function isDisposable(email: string) {
  const labels = email.slice(email.lastIndexOf("@") + 1).split(".");
  return labels.some((_, i) => disposable.has(labels.slice(i).join(".")));
}

/** IPv4 address, or the /64 of an IPv6 one: a single home line owns that whole block. */
export function networkOf(ip: string) {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!isIPv6(ip)) return ip;
  const [head = "", tail] = ip.split("%")[0]!.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  return `${groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(":")}::/64`;
}

/** Cloudflare Turnstile. If Cloudflare cannot be reached nobody gets in without the check. */
export async function assertHuman({ secret }: CaptchaOptions, token: string | undefined) {
  if (!token) throw new HttpError(400, "captcha");
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: new URLSearchParams({ secret, response: token }),
    signal: AbortSignal.timeout(8000),
  });
  const result = (await res.json()) as { success: boolean };
  if (!result.success) throw new HttpError(400, "captcha");
}
