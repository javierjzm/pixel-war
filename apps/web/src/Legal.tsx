import { useT } from "./i18n.ts";
import { Link } from "./router.tsx";
import { useSession } from "./session.ts";

const owner = import.meta.env.VITE_LEGAL_NAME || "[pendiente de completar]";
const contact = import.meta.env.VITE_LEGAL_EMAIL || "[pendiente de completar]";

export function Rules() {
  const { t, locale } = useT();
  const { config } = useSession();
  return (
    <article className="legal-page panel">
      <h1>{t("howTo")}</h1>
      {locale === "es" ? (
        <ul>
          <li>La partida empieza el 1 de enero de 2027 a las 00:00, hora de Madrid.</li>
          <li>Cada pintada coloca tu bandera en una casilla de tierra.</li>
          <li>Puedes pintar una casilla que ya tenga otra bandera. También cuesta 1 pintada.</li>
          <li>Recibes 10 pintadas al activar tu cuenta y otras 10, una sola vez, al pulsar Compartir story.</li>
          <li>Una cuenta por persona. Las pintadas gratis se dan una vez por navegador y a un número limitado de cuentas al día por conexión.</li>
          <li>Todas las casillas cubren la misma superficie: 20 × 20 km.</li>
          <li>El ranking cuenta las casillas que cada bandera controla en este momento.</li>
          {config?.ads && <li>Cada anuncio completo da 5 pintadas. Hay que esperar 5 minutos entre anuncios, con un máximo de {config.ads.dailyLimit} cada 24 horas.</li>}
          {config?.shop && <li>También puedes comprar pintadas a 0,10 € cada una.</li>}
        </ul>
      ) : (
        <ul>
          <li>The game starts on 1 January 2027 at 00:00, Madrid time.</li>
          <li>Each paint places your flag on one land tile.</li>
          <li>You can paint over a tile that has another flag. It also costs 1 paint.</li>
          <li>You get 10 paints when you activate your account and another 10, once, when you press Share story.</li>
          <li>One account per person. Free paints are given once per browser and to a limited number of accounts per connection each day.</li>
          <li>Every tile covers the same area: 20 × 20 km.</li>
          <li>The ranking counts the tiles each flag controls right now.</li>
          {config?.ads && <li>Each completed ad gives 5 paints. You must wait 5 minutes between ads, up to {config.ads.dailyLimit} every 24 hours.</li>}
          {config?.shop && <li>You can also buy paints at €0.10 each.</li>}
        </ul>
      )}
      <Link href="/">{t("home")}</Link>
    </article>
  );
}

export function Privacy() {
  const { t, locale } = useT();
  const { config } = useSession();
  return (
    <article className="legal-page panel">
      <h1>{t("privacy")}</h1>
      {locale === "es" ? (
        <>
          <p><strong>Responsable:</strong> {owner}. <strong>Contacto:</strong> {contact}.</p>
          <p>Guardamos tu nombre de jugador, tu correo, la bandera que eliges y los movimientos de tu saldo de pintadas. Los usamos para crear tu cuenta, enviarte los enlaces de acceso y hacer funcionar el juego.</p>
          <p>Tu nombre de jugador y tu bandera son públicos en el ranking y en las casillas que pintas. Tu correo no se publica.</p>
          {config?.shop && <p>Los pagos los gestiona Stripe, que recibe tu correo y los datos de tu tarjeta. Nosotros nunca vemos la tarjeta.</p>}
          <p>Para evitar cuentas falsas, al activar tu cuenta guardamos durante unas 24 horas la dirección IP desde la que lo haces. Puede permanecer hasta 14 días más en las copias de seguridad.</p>
          {config?.captcha && <p>Al registrarte, Cloudflare Turnstile comprueba que no eres un robot. Para ello recibe tu IP y datos técnicos de tu navegador.</p>}
          <p>Usamos dos cookies: una mantiene tu sesión y otra, con un número aleatorio, reconoce el navegador durante un año para no repetir el regalo de bienvenida. No usamos cookies de publicidad ni de analítica.</p>
          <p>Para acceder a tus datos, corregirlos o borrarlos, escribe al contacto indicado. También puedes reclamar ante la Agencia Española de Protección de Datos.</p>
        </>
      ) : (
        <>
          <p><strong>Controller:</strong> {owner}. <strong>Contact:</strong> {contact}.</p>
          <p>We store your player name, email, chosen flag and changes to your paint balance. We use them to create your account, email you access links and run the game.</p>
          <p>Your player name and flag are public in the ranking and on the tiles you paint. Your email is never published.</p>
          {config?.shop && <p>Payments are handled by Stripe, which receives your email and card details. We never see your card.</p>}
          <p>To prevent fake accounts, when you activate yours we keep the IP address you do it from for about 24 hours. It may stay in backups for up to 14 more days.</p>
          {config?.captcha && <p>When you sign up, Cloudflare Turnstile checks that you are not a robot. To do so it receives your IP and technical data about your browser.</p>}
          <p>We use two cookies: one keeps you logged in and the other, a random number, recognises the browser for a year so the welcome gift is not repeated. We use no advertising or analytics cookies.</p>
          <p>To access, correct or delete your data, write to the contact above. You can also complain to the Spanish Data Protection Agency.</p>
        </>
      )}
      <Link href="/">{t("home")}</Link>
    </article>
  );
}
