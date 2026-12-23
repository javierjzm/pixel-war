import { useT } from "./i18n.ts";

const owner = import.meta.env.VITE_LEGAL_NAME || "[pendiente de completar]";
const contact = import.meta.env.VITE_LEGAL_EMAIL || "[pendiente de completar]";

export function Rules() {
  const { t, locale } = useT();
  return (
    <article className="legal-page panel">
      <h1>{t("rules")}</h1>
      {locale === "es" ? (
        <ul>
          <li>La partida empieza el 1 de enero de 2027 a las 00:00, hora de Madrid.</li>
          <li>Cada pintada coloca tu bandera en una casilla de tierra.</li>
          <li>Puedes pintar una casilla que ya tenga otra bandera. También cuesta 1 pintada.</li>
          <li>Recibes 10 pintadas al activar tu cuenta y otras 10, una sola vez, al pulsar Compartir story.</li>
        </ul>
      ) : (
        <ul>
          <li>The game starts on 1 January 2027 at 00:00, Madrid time.</li>
          <li>Each paint places your flag on one land tile.</li>
          <li>You can paint over a tile that has another flag. It also costs 1 paint.</li>
          <li>You get 10 paints when you activate your account and another 10, once, when you press Share story.</li>
        </ul>
      )}
      <a href="/">{t("home")}</a>
    </article>
  );
}

export function Privacy() {
  const { t, locale } = useT();
  return (
    <article className="legal-page panel">
      <h1>{t("privacy")}</h1>
      {locale === "es" ? (
        <>
          <p><strong>Responsable:</strong> {owner}. <strong>Contacto:</strong> {contact}.</p>
          <p>Guardamos tu nombre de jugador, tu correo, la bandera que eliges y los movimientos de tu saldo de pintadas. Los usamos para crear tu cuenta, enviarte los enlaces de acceso y hacer funcionar el juego.</p>
          <p>Tu nombre de jugador y tu bandera serán públicos en el ranking. Tu correo no se publica.</p>
          <p>Usamos una única cookie, necesaria para mantener tu sesión. No usamos cookies de publicidad ni de analítica.</p>
          <p>Para acceder a tus datos, corregirlos o borrarlos, escribe al contacto indicado. También puedes reclamar ante la Agencia Española de Protección de Datos.</p>
        </>
      ) : (
        <>
          <p><strong>Controller:</strong> {owner}. <strong>Contact:</strong> {contact}.</p>
          <p>We store your player name, email, chosen flag and changes to your paint balance. We use them to create your account, email you access links and run the game.</p>
          <p>Your player name and flag will be public in the ranking. Your email is never published.</p>
          <p>We use a single cookie, required to keep you logged in. We use no advertising or analytics cookies.</p>
          <p>To access, correct or delete your data, write to the contact above. You can also complain to the Spanish Data Protection Agency.</p>
        </>
      )}
      <a href="/">{t("home")}</a>
    </article>
  );
}
