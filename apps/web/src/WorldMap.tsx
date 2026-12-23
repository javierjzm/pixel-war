import { geoNaturalEarth1, geoPath } from "d3-geo";
import { select } from "d3-selection";
import { zoom, type ZoomBehavior, zoomIdentity, type ZoomTransform } from "d3-zoom";
import { useEffect, useRef } from "react";
import { useT } from "./i18n.ts";
import { GlobeIcon, FullscreenIcon } from "./icons.tsx";
import { borders, land } from "./world.ts";

export function WorldMap() {
  const { t } = useT();
  const panel = useRef<HTMLElement>(null);
  const ref = useRef<HTMLCanvasElement>(null);
  const behavior = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const selection = select(canvas);
    let transform: ZoomTransform = zoomIdentity;
    let landPath = new Path2D();
    let borderPath = new Path2D();
    let ratio = 1;

    const tile = document.createElement("canvas");
    tile.width = tile.height = 4;
    const tileCtx = tile.getContext("2d")!;
    tileCtx.fillStyle = "rgba(125,160,185,.16)";
    tileCtx.fillRect(0, 0, 3, 3);
    const pattern = ctx.createPattern(tile, "repeat")!;

    function draw() {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(ratio * transform.k, 0, 0, ratio * transform.k, ratio * transform.x, ratio * transform.y);
      ctx.fillStyle = "#1c2f3f";
      ctx.fill(landPath);
      ctx.fillStyle = pattern;
      ctx.fill(landPath);
      ctx.strokeStyle = "#5d7a90";
      ctx.lineWidth = 0.7 / transform.k;
      ctx.stroke(borderPath);
    }

    const zoomer = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([1, 12])
      .filter((event: Event) => {
        // Leave page scrolling alone unless the player is clearly using the map.
        const active = transform.k > 1 || document.fullscreenElement !== null;
        if (event instanceof WheelEvent) return event.ctrlKey || document.fullscreenElement !== null;
        if ("touches" in event) return active || (event as TouchEvent).touches.length > 1;
        return !(event as MouseEvent).button;
      })
      .on("zoom", (event: { transform: ZoomTransform }) => {
        transform = event.transform;
        canvas.style.touchAction = transform.k > 1 ? "none" : "pan-y";
        draw();
      });
    behavior.current = zoomer;
    selection.call(zoomer);

    const resize = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = canvas;
      if (!w || !h) return;
      ratio = Math.min(devicePixelRatio, 2);
      canvas.width = w * ratio;
      canvas.height = h * ratio;
      const path = geoPath(geoNaturalEarth1().fitExtent([[12, 10], [w - 12, h - 10]], land));
      landPath = new Path2D(path(land) ?? "");
      borderPath = new Path2D(path(borders) ?? "");
      zoomer.extent([[0, 0], [w, h]]).translateExtent([[0, 0], [w, h]]);
      selection.call(zoomer.transform, zoomIdentity);
    });
    resize.observe(canvas);
    return () => {
      resize.disconnect();
      selection.on(".zoom", null);
    };
  }, []);

  const zoomBy = (factor: number) => {
    if (ref.current) behavior.current?.scaleBy(select(ref.current), factor);
  };
  const toggleFullscreen = () =>
    document.fullscreenElement ? document.exitFullscreen() : panel.current?.requestFullscreen();

  return (
    <section className="map panel" id="mapa" ref={panel}>
      <canvas ref={ref} role="img" aria-label={t("mapLabel")} />
      <p className="map-tag"><GlobeIcon />{t("preview")}</p>
      <div className="map-controls">
        <button type="button" onClick={() => zoomBy(1.6)} aria-label={t("zoomIn")}>+</button>
        <button type="button" onClick={() => zoomBy(1 / 1.6)} aria-label={t("zoomOut")}>−</button>
        {document.fullscreenEnabled && (
          <button type="button" onClick={toggleFullscreen} aria-label={t("fullscreen")}><FullscreenIcon /></button>
        )}
      </div>
    </section>
  );
}
