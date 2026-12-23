import { useEffect, useState } from "react";
import { useT } from "./i18n.ts";

const START = Date.parse("2027-01-01T00:00:00+01:00");
const secondsLeft = () => Math.max(0, Math.floor((START - Date.now()) / 1000));

export function Countdown() {
  const { t } = useT();
  const [left, setLeft] = useState(secondsLeft);
  useEffect(() => {
    const id = setInterval(() => setLeft(secondsLeft()), 1000);
    return () => clearInterval(id);
  }, []);
  const parts = [
    [Math.floor(left / 86400), t("days")],
    [Math.floor(left / 3600) % 24, t("hours")],
    [Math.floor(left / 60) % 60, t("minutes")],
    [left % 60, t("seconds")],
  ] as const;
  return (
    <div className="countdown" role="timer">
      {parts.map(([value, label]) => (
        <div key={label}><b>{String(value).padStart(2, "0")}</b><span>{label}</span></div>
      ))}
    </div>
  );
}
