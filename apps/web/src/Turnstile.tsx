import { useEffect, useRef } from "react";

type Widget = {
  render: (element: HTMLElement, options: Record<string, unknown>) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: Widget;
  }
}

let loading: Promise<Widget> | null = null;
function load() {
  loading ??= new Promise<Widget>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile missing")));
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error("turnstile blocked"));
    };
    document.head.append(script);
  });
  return loading;
}

type Props = { siteKey: string; locale: string; onToken: (token: string | null) => void; onError: () => void };

/** Cloudflare's "are you human" box. Each token works once: remount it (new key) to get another. */
export function Turnstile({ siteKey, locale, onToken, onError }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let remove = () => {};
    let current = true;
    onToken(null);
    load().then(
      (widget) => {
        if (!current || !box.current) return;
        const id = widget.render(box.current, {
          sitekey: siteKey,
          language: locale,
          theme: "dark",
          size: "flexible",
          callback: onToken,
          "expired-callback": () => onToken(null),
          "error-callback": onError,
        });
        remove = () => widget.remove(id);
      },
      () => current && onError(),
    );
    return () => {
      current = false;
      remove();
    };
  }, [siteKey, locale]);
  return <div className="captcha" ref={box} />;
}
