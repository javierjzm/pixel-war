import { useEffect, useState } from "react";
import type { Months } from "../../../shared/game.ts";
import { get } from "./api.ts";
import { Countdown } from "./Countdown.tsx";
import { Flag } from "./flags.tsx";
import { countryName, formatNumber, type Locale, useT } from "./i18n.ts";
import { TrophyIcon } from "./icons.tsx";

export function useMonths(refreshSeconds: number) {
  const [months, setMonths] = useState<Months | null>(null);
  useEffect(() => {
    const load = () => get<Months>("/months").then(setMonths, () => {});
    void load();
    const id = setInterval(load, refreshSeconds * 1000);
    return () => clearInterval(id);
  }, [refreshSeconds]);
  return months;
}

/** "2027-01" as "enero" or, with the year, "enero de 2027". */
export const monthName = (month: string, locale: Locale, year = false) =>
  new Intl.DateTimeFormat(locale, { month: "long", ...(year && { year: "numeric" }), timeZone: "UTC" }).format(new Date(`${month}-15`));

const names = (countries: string[], locale: Locale) =>
  new Intl.ListFormat(locale).format(countries.map((code) => countryName(code, locale)));

/** The current race, for the home page. */
export function MonthRace() {
  const { t, locale } = useT();
  const months = useMonths(60);
  if (!months?.current) return null;
  const { month, endsAt, standings } = months.current;
  const [leader] = standings;
  const [last] = months.winners;
  return (
    <div className="race">
      <p className="muted">{t("monthEndsIn").replace("{month}", monthName(month, locale))}</p>
      <Countdown to={Date.parse(endsAt)} />
      {leader && <p className="leader"><Flag code={leader.country} /><span>{t("monthLeader")} <b>{countryName(leader.country, locale)}</b></span></p>}
      {last && <p className="leader"><TrophyIcon /><span>{t("monthLast").replace("{month}", monthName(last.month, locale))} <b>{names(last.countries, locale)}</b></span></p>}
    </div>
  );
}

/** Every month already decided. */
export function MonthWinners() {
  const { t, locale } = useT();
  const months = useMonths(60);
  if (!months?.winners.length) return null;
  return (
    <section className="ranking panel">
      <h2><TrophyIcon />{t("monthWinners")}</h2>
      <p className="columns"><span>{t("country")}</span><span>{t("monthPaints")}</span></p>
      <ol>
        {months.winners.map(({ month, countries, paints }) => (
          <li key={month}>
            {countries.map((code) => <Flag key={code} code={code} />)}
            <span className="month"><small>{monthName(month, locale, true)}</small>{names(countries, locale)}</span>
            <b>{formatNumber(paints, locale)}</b>
          </li>
        ))}
      </ol>
    </section>
  );
}
