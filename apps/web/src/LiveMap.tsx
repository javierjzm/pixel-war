import { useEffect, useRef, useSyncExternalStore } from "react";
import { useT } from "./i18n.ts";
import { MapView } from "./mapView.ts";
import type { GameStore } from "./store.ts";
import { useStore } from "./useStore.ts";

/** The real map on the home page: it updates by itself, and leads to the one that can be painted. */
export default function LiveMap() {
  const { t } = useT();
  const { store, failed, retry } = useStore();
  if (store) return <Live store={store} />;
  return failed ? (
    <div className="map-message">
      <p role="alert">{t("loadError")}</p>
      <button
        type="button"
        className="secondary"
        onClick={(event) => {
          event.stopPropagation();
          retry();
        }}
      >
        {t("retry")}
      </button>
    </div>
  ) : (
    <p className="map-message muted" role="status">{t("loading")}</p>
  );
}

function Live({ store }: { store: GameStore }) {
  const { t } = useT();
  const canvas = useRef<HTMLCanvasElement>(null);
  const tilesCanvas = useRef<HTMLCanvasElement>(null);
  useSyncExternalStore(store.subscribe, store.getVersion);

  useEffect(() => {
    const nothing = () => {};
    const events = {
      onTile: nothing,
      onTerritory: nothing,
      onPickable: nothing,
      onMarks: nothing,
      labelOf: (code: string) => code,
    };
    const view = new MapView(canvas.current!, tilesCanvas.current!, store, events, { still: true });
    return () => view.destroy();
  }, [store]);

  return (
    <>
      <canvas ref={tilesCanvas} aria-hidden="true" />
      <canvas ref={canvas} role="img" aria-label={t("liveMapLabel")} />
      <p className={store.live ? "status live" : "status"}>{t(store.live ? "connected" : "reconnecting")}</p>
    </>
  );
}
