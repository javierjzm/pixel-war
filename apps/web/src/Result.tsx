import { useEffect, useState } from "react";
import { get } from "./api.ts";
import { Flag } from "./flags.tsx";
import { countryName, formatNumber, useT } from "./i18n.ts";
import { TrophyIcon } from "./icons.tsx";
import { Link } from "./router.tsx";

type Row = { country: string; tiles: number };

/** Who won, once the game is over. */
export function Result() {
  const { t, locale } = useT();
  const [result, setResult] = useState<{ winners: Row[]; podium: Row[] } | null>(null);
  useEffect(() => {
    get<typeof result>("/result").then(setResult, () => {});
  }, []);
  const names = result?.winners.map(({ country }) => countryName(country, locale)) ?? [];
  return (
    <div className="result">
      {names.length > 0 && (
        <p className="winner">
          <TrophyIcon />
          <span><small>{t(names.length > 1 ? "winners" : "winner")}</small><strong>{new Intl.ListFormat(locale).format(names)}</strong></span>
        </p>
      )}
      <ol>
        {result?.podium.map(({ country, tiles }) => (
          <li key={country}><Flag code={country} />{countryName(country, locale)}<b>{formatNumber(tiles, locale)}</b></li>
        ))}
      </ol>
      <Link className="primary button enter" href="/ranking">{t("fullRanking")}</Link>
    </div>
  );
}
