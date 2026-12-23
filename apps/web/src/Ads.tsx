import { useEffect, useRef, useState } from "react";
import { AD_COOLDOWN_SECONDS, AD_REWARD } from "../../../shared/game.ts";
import { api, ApiError, get, type Profile } from "./api.ts";
import { type Key, useT } from "./i18n.ts";
import { CheckIcon, ClockIcon, PlayIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";
import { useSession } from "./session.ts";

type Status = { left: number; waitSeconds: number };
type View = { id: string; seconds: number; videoUrl: string; linkUrl: string | null };

export function Ads({ onClose }: { onClose: () => void }) {
  const { t } = useT();
  const { me, setMe, config } = useSession();
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [view, setView] = useState<View | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const [now, setNow] = useState(Date.now);

  const fail = (e: unknown) => {
    setView(null);
    setError(e instanceof ApiError ? e.key : "err_error");
  };
  const applyStatus = (status: Status) => setNextAt(Date.now() + status.waitSeconds * 1000);

  useEffect(() => {
    get<Status>("/ads").then(applyStatus, fail);
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

  async function start() {
    setBusy(true);
    setError(null);
    try {
      setView(await api<View>("/ads/start"));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }

  async function complete(id: string) {
    try {
      const result = await api<{ profile: Profile; ads: Status }>("/ads/complete", { id });
      setMe(result.profile);
      applyStatus(result.ads);
      setView(null);
      setDone(true);
    } catch (e) {
      fail(e);
    }
  }

  if (view) return <Player view={view} onDone={() => complete(view.id)} onFail={() => fail(null)} onClose={onClose} />;

  const wait = nextAt === null ? 0 : Math.max(0, Math.ceil((nextAt - now) / 1000));
  const parts = [Math.floor(wait / 3600), Math.floor(wait / 60) % 60, wait % 60].slice(wait >= 3600 ? 0 : 1);
  const clock = parts.map((part) => String(part).padStart(2, "0")).join(":");

  return (
    <Modal title={t(done ? "adDone" : "adTitle")} icon={done ? <CheckIcon /> : <PlayIcon />} onClose={onClose}>
      <p className="reward"><b>+{AD_REWARD}</b> {t(done ? "adReceived" : "adFree")}</p>
      <p className="muted">{done ? t("adBalance").replace("{n}", String(me?.balance ?? 0)) : t("adIntro")}</p>
      {wait > 0 ? (
        <div className="wait">
          <p><ClockIcon />{t("adNext")}<b>{clock}</b></p>
          {wait <= AD_COOLDOWN_SECONDS && <progress max={AD_COOLDOWN_SECONDS} value={AD_COOLDOWN_SECONDS - wait} />}
        </div>
      ) : (
        <div className="wait"><p><ClockIcon />{t("adRule").replace("{n}", String(config?.ads?.dailyLimit ?? 0))}</p></div>
      )}
      {error && <p className="error" role="alert">{t(error)}</p>}
      {!done && <button type="button" className="primary" disabled={busy || nextAt === null || wait > 0} onClick={start}>{t("adWatch")}</button>}
      <button type="button" className={done ? "primary" : "link center"} onClick={onClose}>{t("backToMap")}</button>
    </Modal>
  );
}

function Player({ view, onDone, onFail, onClose }: { view: View; onDone: () => void; onFail: () => void; onClose: () => void }) {
  const { t } = useT();
  const video = useRef<HTMLVideoElement>(null);
  const [left, setLeft] = useState(view.seconds);
  const finished = useRef(false);

  useEffect(() => {
    const startedAt = performance.now();
    const id = setInterval(() => {
      const player = video.current;
      if (!player || finished.current) return;
      const watched = player.ended ? view.seconds : player.currentTime;
      // The server measures from its own clock; half a second of margin avoids a false rejection.
      const elapsed = (performance.now() - startedAt) / 1000 - 0.5;
      const remaining = view.seconds - Math.min(watched, elapsed);
      setLeft(Math.max(0, Math.ceil(remaining)));
      if (remaining <= 0) {
        finished.current = true;
        onDone();
      }
    }, 250);
    return () => clearInterval(id);
  }, []);

  return (
    <Modal title={t("adPlaying").replace("{n}", String(left))} icon={<PlayIcon />} onClose={onClose}>
      <video ref={video} className="ad" src={view.videoUrl} autoPlay playsInline onError={onFail} onClick={() => video.current?.play()} />
      {view.linkUrl && <a className="secondary button" href={view.linkUrl} target="_blank" rel="noopener noreferrer sponsored">{t("adVisit")}</a>}
    </Modal>
  );
}
