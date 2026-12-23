import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { FLAG_COLORS } from "./colors.ts";
import { Flag } from "./flags.tsx";
import { countryName, formatNumber, useT } from "./i18n.ts";
import type { GameStore } from "./store.ts";

export function Territory({ store, code }: { store: GameStore; code: string }) {
  const { t, locale } = useT();
  const { total, empty, shares } = store.territoryControl(code);
  // "100 %" is reserved for territories that are really complete.
  const percent = (tiles: number) => {
    const value = (tiles / total) * 100;
    return tiles && value < 1 ? "<1 %" : `${tiles === total ? 100 : Math.min(99, Math.round(value))} %`;
  };
  return (
    <section className="territory panel">
      <h2><Flag code={code} />{countryName(code, locale)}</h2>
      <p className="muted">{t("territoryTiles").replace("{n}", formatNumber(total, locale))}</p>
      <hr />
      <p className="percent">{percent(total - empty)}</p>
      <p>{t("painted")}</p>
      <div className="bar" aria-hidden="true">
        {shares.map(({ flag, tiles }) => <span key={flag} style={{ flexGrow: tiles, background: FLAG_COLORS[flag] }} />)}
        <span style={{ flexGrow: empty, background: FLAG_COLORS[0] }} />
      </div>
      <h3>{t("controlByFlag")}</h3>
      <ul>
        {shares.map(({ flag, tiles }) => (
          <li key={flag}>
            <Flag code={COUNTRY_CODES[flag - 1]!} />
            <span className="name">{countryName(COUNTRY_CODES[flag - 1]!, locale)}<small>{formatNumber(tiles, locale)} {t("tiles")}</small></span>
            <b style={{ color: FLAG_COLORS[flag] }}>{percent(tiles)}</b>
          </li>
        ))}
        <li>
          <span className="flag blank" />
          <span className="name">{t("unpainted")}<small>{formatNumber(empty, locale)} {t("tiles")}</small></span>
          <b className="muted">{percent(empty)}</b>
        </li>
      </ul>
    </section>
  );
}
