import { type FormEvent, type KeyboardEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { SHOP_CLOSES_BEFORE_END_MS } from "../../../shared/game.ts";
import { Ads } from "./Ads.tsx";
import { api, ApiError, get, type Profile } from "./api.ts";
import { Flag } from "./flags.tsx";
import { GoogleButton, InAppWarning } from "./Google.tsx";
import { countryName, formatMoment, type Key, useT } from "./i18n.ts";
import { BackIcon, CheckIcon, CloseIcon, FullscreenIcon, PlayIcon, SearchIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";
import { MonthWinners } from "./Months.tsx";
import { MapView } from "./mapView.ts";
import { Ranking } from "./Ranking.tsx";
import { Link, navigate, usePath } from "./router.tsx";
import { useSession } from "./session.ts";
import { BALANCE_BEFORE, Shop } from "./Shop.tsx";
import { GameStore, TERRITORIES } from "./store.ts";
import { Territory } from "./Territory.tsx";

let loading: Promise<GameStore> | null = null;
const loadStore = () =>
  (loading ??= GameStore.load().catch((error) => {
    loading = null;
    throw error;
  }));

/** Map and ranking pages: both share one live connection. */
export default function Game() {
  const { t } = useT();
  const path = usePath();
  const [store, setStore] = useState<GameStore | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let connected: GameStore | null = null;
    setFailed(false);
    loadStore().then(
      (loaded) => {
        if (!active) return;
        connected = loaded;
        loaded.connect();
        setStore(loaded);
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
      connected?.disconnect();
    };
  }, [attempt]);

  if (failed) {
    return (
      <main className="message">
        <p role="alert">{t("loadError")}</p>
        <button type="button" className="secondary" onClick={() => setAttempt(attempt + 1)}>{t("retry")}</button>
      </main>
    );
  }
  if (!store) return <main className="message"><p role="status">{t("loading")}</p></main>;
  return path === "/ranking" ? <RankingPage store={store} /> : <MapPage store={store} />;
}

const useStoreVersion = (store: GameStore) => useSyncExternalStore(store.subscribe, store.getVersion);

function RankingPage({ store }: { store: GameStore }) {
  useStoreVersion(store);
  return <main className="ranking-page"><Ranking store={store} /><MonthWinners /></main>;
}

const normalize = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

function MapPage({ store }: { store: GameStore }) {
  const { t, locale } = useT();
  const { me, setMe, config, started, startsAt, ended, endsAt } = useSession();
  useStoreVersion(store);
  const requested = usePath().split("/")[2]?.toUpperCase() ?? "";
  const country = TERRITORIES.includes(requested) ? requested : null;

  const panel = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tilesCanvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<MapView | null>(null);
  const [tile, setTile] = useState<number | null>(null);
  const [pickable, setPickable] = useState(false);
  const [paintMode, setPaintMode] = useState(false);
  const [modal, setModal] = useState<"shop" | "ads" | "save" | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<Key | null>(null);

  const canPaint = started && !ended && me !== null;
  const selling = Date.now() < endsAt - SHOP_CLOSES_BEFORE_END_MS;
  const openModal = (next: "shop" | "ads") => {
    setError(null);
    setModal(me?.saved ? next : "save");
  };

  async function paint(target: number) {
    if (!me) return;
    setError(null);
    if (!me.balance) return setError("err_no_paints");
    const flag = COUNTRY_CODES.indexOf(me.country) + 1;
    if (store.flags[target] === flag) return setError("err_already_yours");
    try {
      await api("/paint", { tile: target });
      store.paint(target, flag);
      setMe((current) => current && { ...current, balance: Math.max(0, current.balance - 1) });
    } catch (e) {
      setError(e instanceof ApiError ? e.key : "err_error");
      get<Profile>("/me").then(setMe, () => {});
    }
  }

  const pick = (target: number) => {
    setError(null);
    if (paintMode && canPaint) {
      setTile(null);
      void paint(target);
    } else setTile(target);
  };

  const events = {
    onTile: pick,
    onTerritory: (code: string) => navigate(`/mapa/${code.toLowerCase()}`),
    onPickable: setPickable,
    labelOf: (code: string) => countryName(code, locale),
  };

  useEffect(() => {
    const created = new MapView(canvas.current!, tilesCanvas.current!, store, events);
    view.current = created;
    return () => created.destroy();
  }, [store]);
  // The view lives across renders, so hand it the current callbacks each time.
  useEffect(() => {
    if (view.current) view.current.events = events;
  });
  useEffect(() => view.current?.redraw(), [locale]);
  useEffect(() => {
    setTile(null);
    view.current?.selectTerritory(country);
  }, [country, store]);
  useEffect(() => view.current?.selectTile(tile ?? -1), [tile]);

  // Back from PayPal: the buyer has approved the payment and this charges it.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("pago") !== "paypal") return;
    history.replaceState(null, "", location.pathname);
    setNotice(t("payPending"));
    api<{ status: string; paints: number; profile: Profile }>("/shop/paypal/capture", { orderId: params.get("token") }).then(
      ({ status, paints, profile }) => {
        setMe(profile);
        if (status === "declined") {
          setNotice(null);
          setError("err_payment_declined");
        } else setNotice(status === "completed" ? t("payDone").replace("{n}", String(paints)) : t("paySlow"));
      },
      () => setNotice(t("paySlow")),
    );
  }, []);

  // Back from Stripe: the webhook adds the paints, normally within seconds.
  useEffect(() => {
    if (new URLSearchParams(location.search).get("pago") !== "ok") return;
    history.replaceState(null, "", location.pathname);
    setNotice(t("payPending"));
    const stored = sessionStorage.getItem(BALANCE_BEFORE);
    let before = stored === null ? null : Number(stored);
    sessionStorage.removeItem(BALANCE_BEFORE);
    let tries = 0;
    const id = setInterval(async () => {
      const profile = await get<Profile>("/me").catch(() => null);
      if (profile && before !== null && profile.balance > before) {
        clearInterval(id);
        setMe(profile);
        setNotice(t("payDone").replace("{n}", String(profile.balance - before)));
      } else if (++tries > 12) {
        clearInterval(id);
        if (profile) setMe(profile);
        setNotice(t("paySlow"));
      }
      before ??= profile?.balance ?? null;
    }, 1500);
    return () => clearInterval(id);
  }, []);

  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (step && tile !== null) {
      event.preventDefault();
      const next = view.current?.neighbour(tile, step[0]!, step[1]!) ?? -1;
      if (next >= 0) setTile(next);
    } else if (event.key === "Enter" && canPaint) {
      if (tile !== null) void paint(tile);
    } else if (event.key === "Escape") setTile(null);
  };

  const name = country && countryName(country, locale);

  return (
    <main className="game">
      <header className="game-title">
        <div>
          {country && <Link className="back" href="/mapa"><BackIcon />{t("worldMap")}</Link>}
          <h1>{name ?? t("worldMap")}</h1>
          <p className="muted">{t(!country ? "worldHint" : pickable ? "countryHint" : "zoomHint")}</p>
        </div>
        {canPaint && (
          <div className="actions">
            {config?.ads && <button type="button" className="secondary" onClick={() => openModal("ads")}><PlayIcon />{t("watchAd")}</button>}
            {config?.shop && selling && <button type="button" className="primary" onClick={() => openModal("shop")}>{t("buy")}</button>}
          </div>
        )}
      </header>
      {notice && <p className="notice panel" role="status">{notice}<button type="button" className="link" onClick={() => setNotice(null)}>{t("close")}</button></p>}

      <section className="map game-map panel" ref={panel}>
        <canvas ref={tilesCanvas} aria-hidden="true" />
        <canvas ref={canvas} role="application" tabIndex={0} aria-label={t("gameMapLabel")} onKeyDown={onKeyDown} />
        <Search key={`${country}-${locale}`} initial={name ?? ""} />
        <p className={store.live ? "status live" : "status"} role="status">{t(store.live ? "connected" : "reconnecting")}</p>
        <div className="map-controls">
          <button type="button" onClick={() => view.current?.zoomBy(1.8)} aria-label={t("zoomIn")}>+</button>
          <button type="button" onClick={() => view.current?.zoomBy(1 / 1.8)} aria-label={t("zoomOut")}>−</button>
          {document.fullscreenEnabled && (
            <button
              type="button"
              onClick={() => (document.fullscreenElement ? document.exitFullscreen() : panel.current?.requestFullscreen())}
              aria-label={t("fullscreen")}
            >
              <FullscreenIcon />
            </button>
          )}
        </div>
        {tile !== null ? (
          <TileCard key={tile} store={store} tile={tile} error={error} onPaint={canPaint ? () => paint(tile) : null} onClose={() => setTile(null)} />
        ) : (
          error && <p className="toast error" role="alert">{t(error)}</p>
        )}
      </section>

      {country ? <Territory store={store} code={country} /> : <Ranking store={store} limit={5} />}

      <section className="bottom-bar panel">
        {me ? (
          <>
            <Flag code={me.country} />
            <p className="own"><small>{t("yourFlag")}</small><strong>{countryName(me.country, locale)}</strong></p>
            <p className="have">{me.balance} {t(me.balance === 1 ? "paint" : "paints")}</p>
            {started && !ended && (
              <label className="switch">
                <input type="checkbox" checked={paintMode} onChange={(e) => setPaintMode(e.target.checked)} />
                {t("paintMode")}
              </label>
            )}
          </>
        ) : (
          !ended && <Link className="primary button" href="/">{t("enlist")}</Link>
        )}
        <p className="muted hint">{ended ? t("overNote") : !started ? t("startsIn").replace("{date}", formatMoment(startsAt, locale)) : t(me ? "barHint" : "barLogin")}</p>
      </section>

      {modal === "shop" && me && <Shop me={me} onClose={() => setModal(null)} />}
      {modal === "ads" && me && <Ads onClose={() => setModal(null)} />}
      {modal === "save" && (
        <Modal title={t("saveTitle")} icon={<CheckIcon />} onClose={() => setModal(null)}>
          <p className="muted">{t("saveFirst")}</p>
          <InAppWarning />
          {config?.google && <GoogleButton />}
        </Modal>
      )}
    </main>
  );
}

function Search({ initial }: { initial: string }) {
  const { t, locale } = useT();
  const [query, setQuery] = useState(initial);
  const options = useMemo(
    () =>
      TERRITORIES.map((code) => ({ code, name: countryName(code, locale) })).sort((a, b) =>
        a.name.localeCompare(b.name, locale),
      ),
    [locale],
  );
  const open = (code: string) => navigate(`/mapa/${code.toLowerCase()}`);

  const change = (value: string) => {
    setQuery(value);
    // Picking a suggestion fills in the exact name.
    const exact = options.find((option) => option.name === value);
    if (exact) open(exact.code);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = normalize(query);
    if (!text) return navigate("/mapa");
    const match =
      options.find((o) => normalize(o.name).startsWith(text)) ?? options.find((o) => normalize(o.name).includes(text));
    if (match) open(match.code);
  };
  return (
    <form className="search" role="search" onSubmit={submit}>
      <SearchIcon />
      <input name="country" list="territories" autoComplete="off" placeholder={t("search")} aria-label={t("search")} value={query} onFocus={(e) => e.target.select()} onChange={(e) => change(e.target.value)} />
      <datalist id="territories">{options.map(({ code, name }) => <option key={code} value={name} />)}</datalist>
    </form>
  );
}

type TileCardProps = { store: GameStore; tile: number; error: Key | null; onPaint: (() => Promise<void>) | null; onClose: () => void };

function TileCard({ store, tile, error, onPaint, onClose }: TileCardProps) {
  const { t, locale } = useT();
  const { me } = useSession();
  const [painter, setPainter] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const flag = store.flags[tile]!;
  const code = flag ? COUNTRY_CODES[flag - 1]! : null;

  useEffect(() => {
    setPainter(null);
    if (!flag) return;
    let active = true;
    get<{ username: string | null } | null>(`/tiles/${tile}`).then(
      (info) => active && setPainter(info?.username ?? null),
      () => {}, // The flag itself is already on screen.
    );
    return () => {
      active = false;
    };
  }, [tile, flag]);

  const paint = async () => {
    setBusy(true);
    await onPaint?.();
    setBusy(false);
  };

  return (
    <div className="tile-card panel">
      <button type="button" className="link" onClick={onClose} aria-label={t("close")}><CloseIcon /></button>
      <small className="muted">{countryName(store.territoryOf(tile), locale)}</small>
      <p className="tile-owner">{code ? <Flag code={code} /> : <span className="flag blank" />}<strong>{code ? countryName(code, locale) : t("unpainted")}</strong></p>
      <p className="muted small">{code ? painter && t("paintedBy").replace("{name}", painter) : t("tileFree")}</p>
      {error && <p className="error" role="alert">{t(error)}</p>}
      {onPaint && <button type="button" className="primary" disabled={busy || code === me?.country} onClick={paint}>{t(code === me?.country ? "yoursAlready" : "paintIt")}</button>}
    </div>
  );
}
