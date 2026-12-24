import { lazy, Suspense, useEffect, useState } from "react";
import { DEFAULT_END, DEFAULT_START, type PublicConfig } from "../../../shared/game.ts";
import { api, ApiError, get, type Profile } from "./api.ts";
import { Countdown } from "./Countdown.tsx";
import { Enlist, type View } from "./Enlist.tsx";
import { Flag } from "./flags.tsx";
import { Globe } from "./Globe.tsx";
import { HomeMap } from "./HomeMap.tsx";
import { dictionaries, formatMoment, type Key, type Locale, LocaleContext } from "./i18n.ts";
import { PixelsIcon } from "./icons.tsx";
import { isInvite } from "./invite.ts";
import { MonthRace } from "./Months.tsx";
import { contact, Privacy, Rules, Terms } from "./Legal.tsx";
import { Result } from "./Result.tsx";
import { Link, navigate, usePath } from "./router.tsx";
import { type Session, SessionContext } from "./session.ts";
import { WorldMap } from "./WorldMap.tsx";

const Game = lazy(() => import("./Game.tsx"));

/** What happened at Google, told by the API in the address. */
function readOutcome(): Key | null {
  const params = new URLSearchParams(location.search);
  const key = `google_${params.get("google")}`;
  if (!params.has("google")) return null;
  history.replaceState(null, "", location.pathname);
  return key in dictionaries.es ? (key as Key) : "google_error";
}
const outcome = readOutcome();

const readToken = () => new URLSearchParams(location.hash.slice(1)).get("entrar");
const initialLocale = (): Locale => {
  const saved = localStorage.getItem("locale");
  if (saved === "es" || saved === "en") return saved;
  return /^(es|ca|gl|eu)\b/.test(navigator.language) ? "es" : "en";
};
const scrollToForm = (behavior: ScrollBehavior) =>
  document.getElementById("alistate")?.scrollIntoView({ behavior, block: "center" });

export function App() {
  const path = usePath();
  const [locale, setLocale] = useState(initialLocale);
  const [token, setToken] = useState(readToken);
  const [view, setView] = useState<View>(token ? "activate" : "register");
  const [me, setMe] = useState<Profile | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [started, setStarted] = useState(false);
  const [ended, setEnded] = useState(false);
  const [flash, setFlash] = useState(outcome);
  const startsAt = Date.parse(config?.startsAt ?? DEFAULT_START);
  const endsAt = Date.parse(config?.endsAt ?? DEFAULT_END);
  const t = (key: Key) => dictionaries[locale][key];

  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem("locale", locale);
  }, [locale]);

  useEffect(() => {
    get<Profile>("/me").then(
      (profile) => {
        setMe(profile);
        setView((current) => (current === "activate" ? current : "profile"));
      },
      // Otherwise logged out, or the API is restarting.
      (error) => error instanceof ApiError && error.key === "err_banned" && setFlash("err_banned"),
    );
    get<PublicConfig>("/config").then(setConfig, () => {});
    const onHash = () => {
      const next = readToken();
      if (!next) return;
      setToken(next);
      setView("activate");
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  // Opens and closes the game at the exact moment, by the server's clock, without a reload.
  useEffect(() => {
    if (!config) return;
    const offset = Date.parse(config.now) - Date.now();
    const check = () => {
      setStarted(Date.now() + offset >= startsAt);
      setEnded(Date.now() + offset >= endsAt);
    };
    check();
    const id = setInterval(check, 1000);
    return () => clearInterval(id);
  }, [config]);

  useEffect(() => {
    if (view === "activate") scrollToForm("auto");
  }, [view]);

  const show = (next: View) => {
    setView(next);
    // The invite address stays, so that "open in browser" from another app keeps it.
    if (!isInvite(path)) navigate("/");
    requestAnimationFrame(() => scrollToForm("smooth"));
  };
  const logout = async () => {
    if (me && !me.saved && !confirm(t("logoutGuest"))) return;
    await api("/logout").catch(() => {});
    forget();
  };

  const forget = () => {
    setMe(null);
    setView("register");
  };

  const session: Session = { me, setMe, config, started, startsAt, ended, endsAt, forget };
  const onMap = path === "/mapa" || path.startsWith("/mapa/");
  const link = (href: string, key: Key, current: boolean) => (
    <Link href={href} aria-current={current ? "page" : undefined}>{t(key)}</Link>
  );

  const titles: Record<string, Key> = {
    "/ranking": "ranking",
    "/reglas": "howTo",
    "/privacidad": "privacy",
    "/condiciones": "terms",
  };
  const home = path === "/" || isInvite(path);
  const title = onMap ? "map" : titles[path] ?? (home ? null : "notFound");
  useEffect(() => {
    document.title = title ? `${dictionaries[locale][title]} · Pixel World War I` : "Pixel World War I";
  }, [title, locale]);

  let page;
  if (onMap || path === "/ranking") {
    page = <Suspense fallback={<main className="message"><p role="status">{t("loading")}</p></main>}><Game /></Suspense>;
  } else if (path === "/reglas") page = <main><Rules /></main>;
  else if (path === "/privacidad") page = <main><Privacy /></main>;
  else if (path === "/condiciones") page = <main><Terms /></main>;
  else if (!home) {
    page = (
      <main className="message">
        <h1>{t("notFound")}</h1>
        <p className="muted">{t("notFoundNote")}</p>
        <Link className="primary button" href="/">{t("home")}</Link>
      </main>
    );
  } else {
    page = (
      <main className="home">
        <section className="hero">
          <Globe />
          <p className="eyebrow">{t(ended ? "over" : started ? "live" : "open")}</p>
          <h1>{t(ended ? "overTitle1" : "title1")} <em>{t(ended ? "overTitle2" : "title2")}</em></h1>
          {!ended && <p className="subtitle">{t("subtitle")}</p>}
          {ended ? (
            <Result />
          ) : started ? (
            <>
              <Link className="primary button enter" href="/mapa">{t("enterMap")}</Link>
              <MonthRace />
              <p className="muted ends">{t("endsOn").replace("{date}", formatMoment(endsAt, locale))}</p>
            </>
          ) : (
            <><p className="muted">{t("start")}</p><Countdown to={startsAt} /></>
          )}
        </section>
        <Enlist view={view} setView={setView} token={token} />
        {started ? <HomeMap ended={ended} /> : <WorldMap />}
      </main>
    );
  }

  return (
    <LocaleContext value={locale}>
      <SessionContext value={session}>
        <header className="top">
          <Link className="brand" href="/"><img src="/favicon.svg" alt="" width={36} height={36} />PIXEL WORLD WAR I</Link>
          <nav className="pages">
            {link("/mapa", "map", onMap)}
            {link("/ranking", "ranking", path === "/ranking")}
            {link("/reglas", "howTo", path === "/reglas")}
          </nav>
          <div className="tools">
            {me ? (
              <>
                <span className="balance-chip" title={t("paints")}><PixelsIcon />{me.balance}<span>{t(me.balance === 1 ? "paint" : "paints")}</span></span>
                <details className="account">
                  <summary aria-label={t("account")}><Flag code={me.country} /><span>{me.username}</span></summary>
                  <div className="panel"><Link href="/">{t("account")}</Link><button type="button" className="link" onClick={logout}>{t("logout")}</button></div>
                </details>
              </>
            ) : (
              <>
                <button type="button" className="link" onClick={() => show("login")}>{t("login")}</button>
                {!ended && <button type="button" className="primary wide" onClick={() => show("register")}>{t("enlist")}</button>}
              </>
            )}
            <select className="lang" name="locale" aria-label={t("language")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
              <option value="es">ES</option>
              <option value="en">EN</option>
            </select>
          </div>
        </header>
        {flash && (
          <p className="flash panel" role="status">{t(flash)}<button type="button" className="link" onClick={() => setFlash(null)}>{t("close")}</button></p>
        )}
        {page}
        <footer>
          <span>Pixel World War I</span>
          <nav>
            <Link href="/reglas">{t("rules")}</Link>
            <Link href="/condiciones">{t("terms")}</Link>
            <Link href="/privacidad">{t("privacy")}</Link>
            {contact && <a href={`mailto:${contact}`}>{t("contact")}</a>}
          </nav>
        </footer>
      </SessionContext>
    </LocaleContext>
  );
}
