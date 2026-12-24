import { useEffect, useState } from "react";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { get } from "./api.ts";
import { Flag } from "./flags.tsx";
import { countryName, formatNumber, useT } from "./i18n.ts";
import { TrophyIcon } from "./icons.tsx";
import { monthName, useMonths } from "./Months.tsx";
import { Link } from "./router.tsx";
import { useSession } from "./session.ts";
import type { GameStore } from "./store.ts";

type Player = { username: string; country: string; tiles: number };

export function Ranking({ store, limit }: { store: GameStore; limit?: number }) {
  const { t, locale } = useT();
  const { me } = useSession();
  const [tab, setTab] = useState<"countries" | "month" | "players">("countries");
  const months = useMonths(15);
  const current = months?.current;
  const [players, setPlayers] = useState<Player[] | null>(null);

  useEffect(() => {
    if (tab !== "players") return;
    const load = () => get<Player[]>("/ranking/players").then(setPlayers, () => setPlayers((old) => old ?? []));
    void load();
    const id = setInterval(load, 15_000);
    return () => clearInterval(id);
  }, [tab]);

  const rows =
    tab === "month"
      ? (current?.standings ?? []).map(({ country, paints }) => ({
          key: country, country, name: countryName(country, locale), tiles: paints, mine: country === me?.country,
        }))
      : tab === "countries"
      ? store.worldRanking().map(({ flag, tiles }) => {
          const country = COUNTRY_CODES[flag - 1]!;
          return { key: country, country, name: countryName(country, locale), tiles, mine: country === me?.country };
        })
      : players?.map((p) => ({ key: p.username, country: p.country, name: p.username, tiles: p.tiles, mine: p.username === me?.username }));

  return (
    <section className="ranking panel">
      <h2><TrophyIcon />{t("ranking")}</h2>
      <div className="tabs">
        {(current ? (["countries", "month", "players"] as const) : (["countries", "players"] as const)).map((id) => (
          <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>{id === "month" ? monthName(current!.month, locale) : t(id)}</button>
        ))}
      </div>
      {tab === "month" && <p className="muted small month-rule">{t("monthRule")}</p>}
      <p className="columns"><span>{t(tab === "players" ? "player" : "country")}</span><span>{t(tab === "month" ? "monthPaints" : "tilesHeld")}</span></p>
      {rows?.length === 0 && <p className="empty">{t("noPaintsYet")}</p>}
      <ol>
        {rows?.slice(0, limit).map((row, i) => (
          <li key={row.key} className={row.mine ? "mine" : undefined}>
            <span className="place">{String(i + 1).padStart(2, "0")}</span>
            <Flag code={row.country} />
            <span className="name">{row.name}</span>
            <b>{formatNumber(row.tiles, locale)}</b>
          </li>
        ))}
      </ol>
      {limit && <Link className="secondary button" href="/ranking">{t("fullRanking")}</Link>}
    </section>
  );
}
