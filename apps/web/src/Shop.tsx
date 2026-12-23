import { useState } from "react";
import { MAX_PURCHASE, MIN_PURCHASE, PACKS, PAINT_PRICE_CENTS } from "../../../shared/game.ts";
import { api, ApiError, type Profile } from "./api.ts";
import { Flag } from "./flags.tsx";
import { formatEuros, formatNumber, type Key, useT } from "./i18n.ts";
import { CartIcon, CheckIcon, PixelsIcon } from "./icons.tsx";
import { Modal } from "./Modal.tsx";
import { useSession } from "./session.ts";

export function Shop({ me, onClose }: { me: Profile; onClose: () => void }) {
  const { t, locale } = useT();
  const { config } = useSession();
  const [quantity, setQuantity] = useState<number>(PACKS[1]);
  const [custom, setCustom] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);
  const valid = Number.isInteger(quantity) && quantity >= MIN_PURCHASE && quantity <= MAX_PURCHASE;
  const euros = (paints: number) => formatEuros(paints * PAINT_PRICE_CENTS, locale);

  async function pay(method: "paypal" | "checkout") {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api<{ url: string }>(`/shop/${method}`, { quantity, locale });
      location.assign(url);
    } catch (e) {
      setError(e instanceof ApiError ? e.key : "err_error");
      setBusy(false);
    }
  }

  return (
    <Modal title={t("buy")} icon={<CartIcon />} onClose={onClose}>
      <p className="muted">{t("buyIntro")}</p>
      <h3>{t("choosePack")}</h3>
      <div className="packs">
        {PACKS.map((pack) => (
          <button
            key={pack}
            type="button"
            aria-pressed={!custom && quantity === pack}
            onClick={() => {
              setCustom("");
              setQuantity(pack);
            }}
          >
            <PixelsIcon />
            {!custom && quantity === pack && <CheckIcon />}
            <b>{pack}</b>
            <span>{t("paints")}</span>
            <em>{euros(pack)}</em>
          </button>
        ))}
      </div>
      <label className="other">
        <span>
          {t("otherAmount")}
          <small>
            {t("perPaint").replace("{price}", euros(1)).replace("{min}", String(MIN_PURCHASE)).replace("{max}", formatNumber(MAX_PURCHASE, locale))}
          </small>
        </span>
        <input
          type="number"
          name="quantity"
          inputMode="numeric"
          min={MIN_PURCHASE}
          max={MAX_PURCHASE}
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            setQuantity(e.target.value ? Number(e.target.value) : PACKS[1]);
          }}
        />
      </label>
      <p className="after"><Flag code={me.country} />{t("balanceAfter")}<b>{valid ? `${me.balance} + ${quantity} = ${me.balance + quantity}` : "—"}</b></p>
      <p className="total">{t("total")}<b>{valid ? euros(quantity) : "—"}</b></p>
      {error && <p className="error" role="alert">{t(error)}</p>}
      <div className="methods">
        {config?.shop?.paypal && <button type="button" className="primary" disabled={!valid || busy} onClick={() => pay("paypal")}>{t("payPaypal")}</button>}
        {config?.shop?.card && <button type="button" className={config.shop.paypal ? "secondary" : "primary"} disabled={!valid || busy} onClick={() => pay("checkout")}>{t("payCard")}</button>}
      </div>
      <p className="muted small center">{t("payNote")}</p>
    </Modal>
  );
}
