import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { useT } from "./i18n.ts";
import { Link, navigate } from "./router.tsx";

const LiveMap = lazy(() => import("./LiveMap.tsx"));

/** The live map is a big download, so it waits until the player gets near it. */
export function HomeMap({ ended }: { ended: boolean }) {
  const { t } = useT();
  const section = useRef<HTMLElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && setNear(true), { rootMargin: "200px" });
    observer.observe(section.current!);
    return () => observer.disconnect();
  }, []);

  const loading = <p className="map-message muted" role="status">{t("loading")}</p>;
  return (
    <section className="map home-map panel" id="mapa" ref={section}>
      {/* A shortcut for the mouse; the link below does the same for everybody. */}
      <div onClick={() => navigate("/mapa")}>{near ? <Suspense fallback={loading}><LiveMap /></Suspense> : loading}</div>
      <Link className="primary button map-enter" href="/mapa">{t(ended ? "seeMap" : "enterMap")}</Link>
    </section>
  );
}
