import { type FormEvent, useEffect, useMemo, useState } from "react";
import { COUNTRY_CODES } from "../../../shared/countries.ts";
import { INVITE_REWARD, INVITES_PER_DAY } from "../../../shared/game.ts";
import { api, ApiError, get, type Profile } from "./api.ts";
import { Flag } from "./flags.tsx";
import { countryName, type Key, useT } from "./i18n.ts";
import { CheckIcon, ShareIcon } from "./icons.tsx";
import { GoogleButton, InAppWarning } from "./Google.tsx";
import { clearInvite, inviteLink, isInvite, readInvite } from "./invite.ts";
import { Link, navigate } from "./router.tsx";
import { useSession } from "./session.ts";
import { createStory, shareStory } from "./share.ts";
import { Turnstile } from "./Turnstile.tsx";

export type View = "register" | "login" | "activate" | "profile";
type Props = {
  view: View;
  setView: (view: View) => void;
  token: string | null;
};

const region = new Intl.Locale(navigator.language).region ?? "";
const defaultCountry = COUNTRY_CODES.includes(region) ? region : "ES";

export function Enlist({ view, setView, token }: Props) {
  const { me, setMe, started, ended, config } = useSession();
  const { t, locale } = useT();
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [byEmail, setByEmail] = useState(false);
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [country, setCountry] = useState(defaultCountry);
  const [error, setError] = useState<Key | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [inviter, setInviter] = useState<{ username: string; country: string } | null>(null);

  useEffect(() => {
    setError(null);
    setSent(false);
  }, [view]);

  useEffect(() => {
    const name = readInvite();
    if (name) get<typeof inviter>(`/invite/${encodeURIComponent(name)}`).then(setInviter, () => {});
  }, []);

  const countries = useMemo(
    () =>
      COUNTRY_CODES.map((code) => ({ code, name: countryName(code, locale) })).sort((a, b) =>
        a.name.localeCompare(b.name, locale),
      ),
    [locale],
  );

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof ApiError ? e.key : "err_error");
    } finally {
      setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(async () => {
      if (view === "login") await api("/login", { email, locale });
      else {
        if (config?.captcha && !captcha) throw new ApiError("captcha");
        try {
          const player = { username, country, captcha: captcha ?? undefined, invite: readInvite() };
          if (byEmail) await api("/register", { ...player, email, locale });
          else {
            setMe(await api<Profile>("/guest", player));
            clearInvite();
            if (isInvite(location.pathname)) navigate("/");
            return setView("profile");
          }
        } catch (e) {
          setAttempt((n) => n + 1);
          throw e;
        }
      }
      setSent(true);
    });
  };

  const activate = () =>
    run(async () => {
      setMe(await api<Profile>("/verify", { token }));
      history.replaceState(null, "", "/");
      setView("profile");
    });

  const alert = error && <p className="error" role="alert">{t(error)}</p>;
  const emailField = (
    <label>
      {t("email")}
      <input type="email" name="email" autoComplete="email" required maxLength={254} placeholder={t("emailPlaceholder")} value={email} onChange={(e) => setEmail(e.target.value)} />
    </label>
  );

  let content;
  if (view === "profile" && me) {
    content = (
      <>
        <h2>{t("welcome")}</h2>
        <p className="player"><Flag code={me.country} /><span><small>{t("yourFlag")}: {countryName(me.country, locale)}</small><strong>{me.username}</strong></span></p>
        <p className="balance"><b>{me.balance}</b> {t(started ? "balanceLive" : "balance")}</p>
        <p className="muted">{t(ended ? "overNote" : !me.gifts ? "giftLimit" : started ? "giftNoteLive" : "giftNote")}</p>
        {!me.saved && config?.google && (
          <div className="save">
            <p>{t("saveNote")}</p>
            <InAppWarning />
            <GoogleButton />
          </div>
        )}
        {started && <Link className="primary button" href="/mapa">{t(ended ? "seeMap" : "enterMap")}</Link>}
      </>
    );
  } else if (view === "activate") {
    content = (
      <>
        <h2>{t("activateTitle")}</h2>
        <p className="muted">{t("activateNote")}</p>
        {alert}
        <button type="button" className="primary" disabled={busy} onClick={activate}>{t("activate")}</button>
      </>
    );
  } else if (sent) {
    content = (
      <div role="status">
        <h2>{t("checkMail")}</h2>
        <p>{t(view === "login" ? "checkMailLogin" : "checkMailRegister").replace("{email}", email)}</p>
        <p className="muted">{t("spam")}</p>
        <button type="button" className="secondary" onClick={() => setSent(false)}>{t("back")}</button>
      </div>
    );
  } else if (view === "login") {
    content = (
      <form onSubmit={submit}>
        <h2>{t("login")}</h2>
        <p className="muted">{t("loginGoogle")}</p>
        <InAppWarning />
        {config?.google && <GoogleButton />}
        {config?.email && (
          <>
            <p className="muted">{t("loginNote")}</p>
            {emailField}
            {alert}
            <button className="primary" disabled={busy}>{t(busy ? "sending" : "loginSubmit")}</button>
          </>
        )}
        <button type="button" className="secondary" onClick={() => setView("register")}>{t("back")}</button>
      </form>
    );
  } else if (ended) {
    content = (
      <>
        <h2>{t("over")}</h2>
        <p className="muted">{t("overNote")}</p>
        <Link className="primary button" href="/mapa">{t("seeMap")}</Link>
      </>
    );
  } else {
    content = (
      <form onSubmit={submit}>
        <h2>{t("enlist")}</h2>
        {inviter && <p className="player"><Flag code={inviter.country} /><span><strong>{inviter.username}</strong><small>{t("invitedBy")}</small></span></p>}
        <p className="gift">{t("gift")}</p>
        <p className="muted">{t(started ? "giftNoteLive" : "giftNote")}</p>
        <InAppWarning />
        <hr />
        <label>
          {t("username")}
          <input name="username" autoComplete="username" required minLength={3} maxLength={20} placeholder={t("usernamePlaceholder")} value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        {byEmail && emailField}
        <label>
          {t("flag")}
          <span className="select">
            <Flag code={country} />
            <select name="country" value={country} onChange={(e) => setCountry(e.target.value)}>
              {countries.map(({ code, name }) => <option key={code} value={code}>{name}</option>)}
            </select>
          </span>
        </label>
        {config?.captcha && <Turnstile key={attempt} siteKey={config.captcha} locale={locale} onToken={setCaptcha} onError={() => setError("err_captcha")} />}
        {alert}
        <button className="primary" disabled={busy}>{t(busy ? "sending" : started ? "submitLive" : "submit")}</button>
        <p className="muted small">{t(byEmail ? "mailNote" : "guestNote")}</p>
        {config?.email && <button type="button" className="link" onClick={() => setByEmail(!byEmail)}>{t(byEmail ? "useGuest" : "useEmail")}</button>}
      </form>
    );
  }

  return (
    <aside className="enlist panel" id="alistate">
      {content}
      {!ended && <ShareBox />}
      {me && <DeleteAccount />}
    </aside>
  );
}

function DeleteAccount() {
  const { me, forget } = useSession();
  const { t } = useT();
  const [error, setError] = useState<Key | null>(null);

  async function remove() {
    if (!confirm(t("deleteConfirm").replace("{n}", String(me!.balance)))) return;
    try {
      await api("/account/delete");
      forget();
    } catch (e) {
      setError(e instanceof ApiError ? e.key : "err_error");
    }
  }

  return (
    <p className="delete">
      <button type="button" className="link" onClick={remove}>{t("deleteAccount")}</button>
      {error && <span className="error" role="alert">{t(error)}</span>}
    </p>
  );
}

/** The player's link and a story image that carries it. Each friend who joins through it pays. */
function ShareBox() {
  const { me, started, config } = useSession();
  const { t, locale } = useT();
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<Key | null>(null);
  const [copied, setCopied] = useState(false);
  const username = me?.saved ? me.username : undefined;
  const country = me?.country;
  const link = username && inviteLink(username);

  // Prepared in advance: the share sheet only opens synchronously after a tap.
  useEffect(() => {
    setFile(null);
    if (!username || !country) return;
    let current = true;
    createStory(country, {
      intro: t("shareImage1"),
      country: countryName(country, locale),
      username,
      footer: t(started ? "shareImageLive" : "shareImage2"),
      link: `${location.host}/i/${username}`,
    }).then(
      (story) => current && setFile(story),
      () => current && setError("err_error"),
    );
    return () => {
      current = false;
    };
  }, [username, country, locale, started]);

  function copy() {
    setError(null);
    navigator.clipboard.writeText(link!).then(
      () => setCopied(true),
      () => setError("err_copy"),
    );
  }

  function send() {
    if (!navigator.share) return copy();
    navigator.share({ text: t("inviteText"), url: link! }).catch((e: Error) => {
      if (e.name !== "AbortError") copy();
    });
  }

  return (
    <section className="share">
      <h3><ShareIcon />{t("shareTitle")}</h3>
      <p>{t("shareNote").replace("{n}", String(INVITES_PER_DAY))}</p>
      {link ? (
        <>
          <ol>
            <li>{t("shareStep1")}</li>
            <li>{t("shareStep2")}</li>
            <li>{t("shareStep3")}</li>
          </ol>
          {/* Not awaited: the share sheet must open within the same tap. */}
          <button type="button" className="primary" disabled={!file} onClick={() => { copy(); void shareStory(file!); }}>{t("share")}</button>
          <label>
            {t("inviteLink")}
            <input readOnly value={link} onFocus={(e) => e.target.select()} />
          </label>
          <button type="button" className="secondary" onClick={send}>{t("inviteSend")}</button>
          <p role="status">{copied && <><CheckIcon /> {t("inviteCopied")}</>}</p>
          {me!.friends > 0 && (
            <p className="friends">{t(me!.friends === 1 ? "friend" : "friends").replace("{n}", String(me!.friends))} <b>+{me!.friends * INVITE_REWARD}</b></p>
          )}
        </>
      ) : (
        <p><b>{t(me ? "shareSave" : "shareLocked")}</b></p>
      )}
      {error && <p className="error" role="alert">{t(error)}</p>}
      {config?.instagram && me?.saved && me.gifts && !me.storyRewarded && <StoryCode account={config.instagram} />}
    </section>
  );
}

const readCode = () => new URLSearchParams(location.hash.slice(1)).get("codigo") ?? "";

/** Extra reward for mentioning the game's Instagram account, proved with the code it sends. */
function StoryCode({ account }: { account: string }) {
  const { setMe } = useSession();
  const { t } = useT();
  const [code, setCode] = useState(readCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Key | null>(null);

  async function claim(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setMe(await api<Profile>("/rewards/story", { code }));
      history.replaceState(null, "", location.pathname);
    } catch (e) {
      setError(e instanceof ApiError ? e.key : "err_error");
      setBusy(false);
    }
  }

  return (
    <form className="code" onSubmit={claim}>
      <h3>{t("storyTitle")}</h3>
      <p>{t("storyMention")} <b>@{account}</b>. {t("storyMessage")}</p>
      <label>
        {t("storyCode")}
        <input name="code" required maxLength={20} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="ABCD-2345" value={code} onChange={(e) => setCode(e.target.value)} />
      </label>
      <button className="secondary" disabled={busy}>{t("storyClaim")}</button>
      <p>{t("storyPrivate").replace("{account}", account)}</p>
      {error && <p className="error" role="alert">{t(error)}</p>}
    </form>
  );
}
