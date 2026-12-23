/** Refreshes the list of throwaway mail providers (public domain). Run with `npm run update:disposable`. */
import { writeFileSync } from "node:fs";

const source =
  "https://raw.githubusercontent.com/disposable-email-domains/disposable-email-domains/main/disposable_email_blocklist.conf";
const res = await fetch(source);
if (!res.ok) throw new Error(`HTTP ${res.status}`);
const domains = (await res.text()).split(/\r?\n/).filter(Boolean);
if (domains.length < 5000 || domains.some((domain) => !/^[a-z0-9.-]+$/.test(domain))) throw new Error("unexpected list");
writeFileSync(new URL("../apps/api/src/disposable-domains.txt", import.meta.url), `${domains.join("\n")}\n`);
console.log(`${domains.length} domains`);
