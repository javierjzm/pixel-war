import { useEffect, useState } from "react";
import { api, fetchMe, type Profile } from "./api.ts";
import { Countdown } from "./Countdown.tsx";
import { Enlist, type View } from "./Enlist.tsx";
import { Flag } from "./flags.tsx";
import { Globe } from "./Globe.tsx";
import { dictionaries, type Key, type Locale, LocaleContext } from "./i18n.ts";
import { Privacy, Rules } from "./Legal.tsx";
import { WorldMap } from "./WorldMap.tsx";

const readToken = () => new URLSearchParams(location.hash.slice(1)).get("entrar");
const initialLocale = (): Locale => {
  const saved = localStorage.getItem("locale");
  if (saved === "es" || saved === "en") return saved;
  return /^(es|ca|gl|eu)\b/.test(navigator.language) ? "es" : "en";
};

export function App() {
  const [locale, setLocale] = useState(initialLocale);
  const [token, setToken] = useState(readToken);
  const [view, setView] = useState<View>(token ? "activate" : "register");
  const [me, setMe] = useState<Profile | null>(null);
  const t = (key: Key) => dictionaries[locale][key];

  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem("locale", locale);
  }, [locale]);

  useEffect(() => {
    fetchMe().then(
      (profile) => {
        if (!profile) return;
        setMe(profile);
        setView((v) => (v === "activate" ? v : "profile"));
      },
      () => {}, // Offline or API restarting: stay logged out.
    );
    const onHash = () => {
      const next = readToken();
      if (!next) return;
      setToken(next);
      setView("activate");
    };
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    if (view === "activate") document.getElementById("alistate")?.scrollIntoView({ block: "center" });
  }, [view]);

  const show = (next: View) => {
    setView(next);
    document.getElementById("alistate")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  const logout = async () => {
    await api("/logout").catch(() => {});
    setMe(null);
    setView("register");
  };

  const page = location.pathname;
  const home = page !== "/privacidad" && page !== "/reglas";

  return (
    <LocaleContext value={locale}>
      <header className="top">
        <a className="brand" href="/"><img src="/favicon.svg" alt="" width={36} height={36} />PIXEL WORLD WAR I</a>
        <nav>
          {home && <a className="wide" href="#mapa">{t("map")}</a>}
          {home && !me && <button type="button" className="link" onClick={() => show("login")}>{t("login")}</button>}
          {home && !me && <button type="button" className="primary wide" onClick={() => show("register")}>{t("enlist")}</button>}
          {me && <span className="chip wide"><Flag code={me.country} />{me.username}</span>}
          {home && me && <button type="button" className="link" onClick={logout}>{t("logout")}</button>}
          <select className="lang" aria-label={t("language")} value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
            <option value="es">ES</option>
            <option value="en">EN</option>
          </select>
        </nav>
      </header>
      {home ? (
        <main className="home">
          <section className="hero">
            <Globe />
            <p className="eyebrow">{t("open")}</p>
            <h1>{t("title1")} <em>{t("title2")}</em></h1>
            <p className="subtitle">{t("subtitle")}</p>
            <p className="muted">{t("start")}</p>
            <Countdown />
          </section>
          <Enlist view={view} setView={setView} me={me} setMe={setMe} token={token} />
          <WorldMap />
        </main>
      ) : (
        <main>{page === "/reglas" ? <Rules /> : <Privacy />}</main>
      )}
      <footer>Pixel World War I</footer>
    </LocaleContext>
  );
}
