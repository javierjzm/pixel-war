import { useT } from "./i18n.ts";
import { Link } from "./router.tsx";
import { INVITES_PER_DAY } from "../../../shared/game.ts";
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
          <li>Puedes jugar como invitado. Para comprar, ver anuncios o invitar amigos hay que guardar la cuenta con Google.</li>
          <li>Recibes 10 pintadas al crear tu cuenta.</li>
          <li>Recibes otras 10 por cada amigo que entre por tu enlace, cree su primera cuenta y la guarde con Google. Cuentan hasta {INVITES_PER_DAY} amigos cada 24 horas.</li>
          {config?.instagram && <li>Recibes 10 más, una sola vez, al mencionar a @{config.instagram} en una story de Instagram y canjear el código que te enviamos.</li>}
          <li>Una cuenta por persona. Las pintadas gratis se dan una vez por navegador y a un número limitado de cuentas al día por conexión.</li>
          <li>Todas las casillas cubren la misma superficie: 20 × 20 km.</li>
          <li>El ranking cuenta las casillas que cada bandera controla en este momento.</li>
          {config?.ads && <li>Cada anuncio completo da 1 pintada. Hay que esperar 5 minutos entre anuncios, con un máximo de {config.ads.dailyLimit} cada 24 horas.</li>}
          {config?.shop && <li>También puedes comprar pintadas a 0,10 € cada una.</li>}
        </ul>
      ) : (
        <ul>
          <li>The game starts on 1 January 2027 at 00:00, Madrid time.</li>
          <li>Each paint places your flag on one land tile.</li>
          <li>You can paint over a tile that has another flag. It also costs 1 paint.</li>
          <li>You can play as a guest. To buy, watch ads or invite friends you must save your account with Google.</li>
          <li>You get 10 paints when you create your account.</li>
          <li>You get another 10 for each friend who comes through your link, creates their first account and saves it with Google. Up to {INVITES_PER_DAY} friends count every 24 hours.</li>
          {config?.instagram && <li>You get 10 more, once, when you mention @{config.instagram} in an Instagram story and redeem the code we send you.</li>}
          <li>One account per person. Free paints are given once per browser and to a limited number of accounts per connection each day.</li>
          <li>Every tile covers the same area: 20 × 20 km.</li>
          <li>The ranking counts the tiles each flag controls right now.</li>
          {config?.ads && <li>Each completed ad gives 1 paint. You must wait 5 minutes between ads, up to {config.ads.dailyLimit} every 24 hours.</li>}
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
          <p>Guardamos tu nombre de jugador, la bandera que eliges y los movimientos de tu saldo de pintadas{config?.email && ", y tu correo si te registras con él"}. Los usamos para crear tu cuenta y hacer funcionar el juego.</p>
          <p>Tu nombre de jugador y tu bandera son públicos en el ranking y en las casillas que pintas. Tu nombre también aparece en tu enlace de invitación. Si entras por el enlace de otro jugador, guardamos quién te invitó para darle su premio.</p>
          {config?.google && <p>Si guardas tu cuenta con Google, guardamos el identificador que Google nos da para reconocerte. Google también nos envía tu correo, pero no lo guardamos ni lo usamos.</p>}
          {config?.shop?.card && <p>Los pagos con tarjeta los gestiona Stripe, que recibe tus datos de pago y el correo que indiques. Nosotros nunca vemos la tarjeta.</p>}
          {config?.shop?.paypal && <p>Los pagos con PayPal los gestiona PayPal. Le enviamos un identificador interno de tu cuenta y la compra, sin tu correo ni tu nombre de jugador.</p>}
          <p>Para evitar cuentas falsas, al crear tu cuenta guardamos durante unas 24 horas la dirección IP desde la que lo haces. Puede permanecer hasta 14 días más en las copias de seguridad.</p>
          {config?.instagram && <p>Si nos mencionas en una story, Instagram nos avisa y te respondemos con un código. Guardamos una huella de tu identificador de Instagram para dar el premio una sola vez, no tu usuario ni la story.</p>}
          {config?.captcha && <p>Al registrarte, Cloudflare Turnstile comprueba que no eres un robot. Para ello recibe tu IP y datos técnicos de tu navegador.</p>}
          <p>Usamos dos cookies: una mantiene tu sesión, hasta 180 días después de tu última visita, y otra, con un número aleatorio, reconoce el navegador durante un año para no repetir el regalo de bienvenida. Al entrar con Google se añade otra que dura como mucho 10 minutos. No usamos cookies de publicidad ni de analítica.</p>
          <p>Para acceder a tus datos, corregirlos o borrarlos, escribe al contacto indicado. También puedes reclamar ante la Agencia Española de Protección de Datos.</p>
        </>
      ) : (
        <>
          <p><strong>Controller:</strong> {owner}. <strong>Contact:</strong> {contact}.</p>
          <p>We store your player name, chosen flag and changes to your paint balance{config?.email && ", and your email if you sign up with it"}. We use them to create your account and run the game.</p>
          <p>Your player name and flag are public in the ranking and on the tiles you paint. Your name also appears in your invite link. If you come through another player's link, we store who invited you to give them their reward.</p>
          {config?.google && <p>If you save your account with Google, we store the identifier Google gives us to recognise you. Google also sends us your email, but we neither store nor use it.</p>}
          {config?.shop?.card && <p>Card payments are handled by Stripe, which receives your payment details and the email you enter. We never see your card.</p>}
          {config?.shop?.paypal && <p>PayPal payments are handled by PayPal. We send it an internal identifier of your account and the purchase, without your email or player name.</p>}
          <p>To prevent fake accounts, when you create yours we keep the IP address you do it from for about 24 hours. It may stay in backups for up to 14 more days.</p>
          {config?.instagram && <p>If you mention us in a story, Instagram notifies us and we reply with a code. We keep a fingerprint of your Instagram identifier so the reward is given only once, not your username or the story.</p>}
          {config?.captcha && <p>When you sign up, Cloudflare Turnstile checks that you are not a robot. To do so it receives your IP and technical data about your browser.</p>}
          <p>We use two cookies: one keeps you logged in, for up to 180 days after your last visit, and the other, a random number, recognises the browser for a year so the welcome gift is not repeated. Signing in with Google adds another that lasts 10 minutes at most. We use no advertising or analytics cookies.</p>
          <p>To access, correct or delete your data, write to the contact above. You can also complain to the Spanish Data Protection Agency.</p>
        </>
      )}
      <Link href="/">{t("home")}</Link>
    </article>
  );
}
