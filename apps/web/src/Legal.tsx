import { INVITES_PER_DAY, MAX_PURCHASE, MIN_PURCHASE, PAINT_PRICE_CENTS } from "../../../shared/game.ts";
import { formatEuros, formatMoment, formatNumber, useT } from "./i18n.ts";
import { Link } from "./router.tsx";
import { useSession } from "./session.ts";

const PENDING = "[pendiente de completar]";
const { VITE_LEGAL_NAME, VITE_LEGAL_TAX_ID, VITE_LEGAL_ADDRESS, VITE_LEGAL_EMAIL } = import.meta.env;
const owner = [VITE_LEGAL_NAME || PENDING, VITE_LEGAL_TAX_ID && `NIF ${VITE_LEGAL_TAX_ID}`, VITE_LEGAL_ADDRESS]
  .filter(Boolean)
  .join(", ");
export const contact: string = VITE_LEGAL_EMAIL;

export function Rules() {
  const { t, locale } = useT();
  const { config, startsAt, endsAt } = useSession();
  const [start, end] = [startsAt, endsAt].map((time) => formatMoment(time, locale));
  return (
    <article className="legal-page panel">
      <h1>{t("howTo")}</h1>
      {locale === "es" ? (
        <ul>
          <li>La partida empieza el {start} y termina el {end}, hora de Madrid.</li>
          <li>Gana la bandera que controle más casillas cuando termine. Después el mapa ya no cambia y las pintadas sin usar se pierden.</li>
          <li>Además, cada mes gana la bandera que más pintadas haya hecho ese mes. El contador vuelve a cero el día 1, a las 00:00 de Madrid; el mapa no se borra.</li>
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
          <li>No se permiten nombres ofensivos, cuentas falsas ni programas que jueguen por ti. Podemos cambiar el nombre o expulsar a quien lo haga.</li>
        </ul>
      ) : (
        <ul>
          <li>The game starts on {start} and ends on {end}, Madrid time.</li>
          <li>The flag that controls the most tiles when it ends wins. After that the map no longer changes and unused paints are lost.</li>
          <li>Each month also has a winner: the flag that made the most paints in it. The count goes back to zero on the 1st at 00:00, Madrid time; the map is not erased.</li>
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
          <li>Offensive names, fake accounts and programs that play for you are not allowed. We may rename or remove anyone who uses them.</li>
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
          <p><strong>Responsable:</strong> {owner}. <strong>Contacto:</strong> {contact || PENDING}.</p>
          <p>Guardamos tu nombre de jugador, la bandera que eliges y los movimientos de tu saldo de pintadas{config?.email && ", y tu correo si te registras con él"}. Los usamos para crear tu cuenta y hacer funcionar el juego.</p>
          <p>Tu nombre de jugador y tu bandera son públicos en el ranking y en las casillas que pintas. Tu nombre también aparece en tu enlace de invitación. Si entras por el enlace de otro jugador, guardamos quién te invitó para darle su premio.</p>
          {config?.google && <p>Si guardas tu cuenta con Google, guardamos el identificador que Google nos da para reconocerte. Google también nos envía tu correo, pero no lo guardamos ni lo usamos.</p>}
          {config?.shop?.card && <p>Los pagos con tarjeta los gestiona Stripe, que recibe tus datos de pago y el correo que indiques. Nosotros nunca vemos la tarjeta.</p>}
          {config?.shop?.paypal && <p>Los pagos con PayPal los gestiona PayPal. Le enviamos un identificador interno de tu cuenta y la compra, sin tu correo ni tu nombre de jugador.</p>}
          <p>Para evitar cuentas falsas, al crear tu cuenta guardamos durante unas 24 horas la dirección IP desde la que lo haces. Puede permanecer hasta 14 días más en las copias de seguridad.</p>
          {config?.instagram && <p>Si nos mencionas en una story, Instagram nos avisa y te respondemos con un código. Guardamos una huella de tu identificador de Instagram para dar el premio una sola vez, no tu usuario ni la story.</p>}
          {config?.captcha && <p>Al registrarte, Cloudflare Turnstile comprueba que no eres un robot. Para ello recibe tu IP y datos técnicos de tu navegador.</p>}
          <p>Usamos dos cookies: una mantiene tu sesión, hasta 180 días después de tu última visita, y otra, con un número aleatorio, reconoce el navegador durante un año para no repetir el regalo de bienvenida. Al entrar con Google se añade otra que dura como mucho 10 minutos. No usamos cookies de publicidad ni de analítica.</p>
          <p>Puedes borrar tu cuenta en la página de inicio, debajo de tu perfil. Tus casillas se quedan en el mapa sin tu nombre. Si la tenías guardada, conservamos solo una huella de tu identificador, para no volver a premiar a quien te invitó. Las copias de seguridad se borran a los 14 días.</p>
          <p>Para acceder a tus datos o corregirlos, escribe al contacto indicado. También puedes reclamar ante la Agencia Española de Protección de Datos.</p>
        </>
      ) : (
        <>
          <p><strong>Controller:</strong> {owner}. <strong>Contact:</strong> {contact || PENDING}.</p>
          <p>We store your player name, chosen flag and changes to your paint balance{config?.email && ", and your email if you sign up with it"}. We use them to create your account and run the game.</p>
          <p>Your player name and flag are public in the ranking and on the tiles you paint. Your name also appears in your invite link. If you come through another player's link, we store who invited you to give them their reward.</p>
          {config?.google && <p>If you save your account with Google, we store the identifier Google gives us to recognise you. Google also sends us your email, but we neither store nor use it.</p>}
          {config?.shop?.card && <p>Card payments are handled by Stripe, which receives your payment details and the email you enter. We never see your card.</p>}
          {config?.shop?.paypal && <p>PayPal payments are handled by PayPal. We send it an internal identifier of your account and the purchase, without your email or player name.</p>}
          <p>To prevent fake accounts, when you create yours we keep the IP address you do it from for about 24 hours. It may stay in backups for up to 14 more days.</p>
          {config?.instagram && <p>If you mention us in a story, Instagram notifies us and we reply with a code. We keep a fingerprint of your Instagram identifier so the reward is given only once, not your username or the story.</p>}
          {config?.captcha && <p>When you sign up, Cloudflare Turnstile checks that you are not a robot. To do so it receives your IP and technical data about your browser.</p>}
          <p>We use two cookies: one keeps you logged in, for up to 180 days after your last visit, and the other, a random number, recognises the browser for a year so the welcome gift is not repeated. Signing in with Google adds another that lasts 10 minutes at most. We use no advertising or analytics cookies.</p>
          <p>You can delete your account on the home page, below your profile. Your tiles stay on the map without your name. If the account was saved, we keep only a fingerprint of your identifier, so whoever invited you is not rewarded again. Backups are erased after 14 days.</p>
          <p>To access or correct your data, write to the contact above. You can also complain to the Spanish Data Protection Agency.</p>
        </>
      )}
      <Link href="/">{t("home")}</Link>
    </article>
  );
}

export function Terms() {
  const { t, locale } = useT();
  const { endsAt } = useSession();
  const end = formatMoment(endsAt, locale);
  const price = formatEuros(PAINT_PRICE_CENTS, locale);
  const [min, max] = [MIN_PURCHASE, MAX_PURCHASE].map((paints) => `${formatNumber(paints, locale)} (${formatEuros(paints * PAINT_PRICE_CENTS, locale)})`);
  return (
    <article className="legal-page panel">
      <h1>{t("terms")}</h1>
      {locale === "es" ? (
        <>
          <p><strong>Vendedor:</strong> {owner}. <strong>Contacto:</strong> {contact || PENDING}.</p>
          <p><strong>Qué compras.</strong> Pintadas para usar en este juego. Cada una coloca tu bandera en una casilla. Es contenido digital: no tiene valor fuera del juego, no se puede cambiar por dinero ni pasar a otra cuenta.</p>
          <p><strong>Las casillas no son tuyas para siempre.</strong> Cualquier jugador puede pintar encima de las tuyas en cualquier momento, y eso no da derecho a reembolso.</p>
          <p><strong>Hasta cuándo sirven.</strong> La partida termina el {end}, hora de Madrid. Las pintadas que no hayas usado para entonces se pierden, sin reembolso. Dejamos de vender una hora antes.</p>
          <p><strong>Precio.</strong> {price} por pintada, impuestos incluidos. Puedes comprar desde {min} hasta {max} en cada pago. El total se muestra antes de pagar.</p>
          <p><strong>Entrega.</strong> Las pintadas se suman a tu saldo cuando se confirma el pago, normalmente en segundos. Si no te llegan, escríbenos.</p>
          <p><strong>Desistimiento.</strong> Por ley tienes 14 días para arrepentirte de una compra a distancia. Al comprar pides recibir las pintadas al momento y aceptas que, una vez entregadas, pierdes ese derecho.</p>
          <p><strong>Reembolsos.</strong> Si hubo un error en el cobro o no recibiste tus pintadas, te devolvemos el dinero. Al devolver un pago se retiran sus pintadas de tu saldo.</p>
          <p><strong>Menores.</strong> Para comprar debes ser mayor de edad o tener permiso de tu padre, madre o tutor.</p>
          <p><strong>Expulsiones.</strong> Quien incumpla las reglas del juego puede perder su cuenta.</p>
          <p>Se aplica la ley española. Si vives en otro país de la Unión Europea, conservas la protección de las normas de consumo de tu país.</p>
        </>
      ) : (
        <>
          <p><strong>Seller:</strong> {owner}. <strong>Contact:</strong> {contact || PENDING}.</p>
          <p><strong>What you buy.</strong> Paints to use in this game. Each one places your flag on one tile. They are digital content: they have no value outside the game and cannot be exchanged for money or moved to another account.</p>
          <p><strong>Tiles are not yours for ever.</strong> Any player can paint over yours at any time, and that gives no right to a refund.</p>
          <p><strong>Until when they work.</strong> The game ends on {end}, Madrid time. Paints you have not used by then are lost, without a refund. We stop selling one hour before.</p>
          <p><strong>Price.</strong> {price} per paint, taxes included. You can buy from {min} to {max} in each payment. The total is shown before you pay.</p>
          <p><strong>Delivery.</strong> Paints are added to your balance when the payment is confirmed, normally within seconds. If they do not arrive, write to us.</p>
          <p><strong>Right of withdrawal.</strong> By law you have 14 days to change your mind about a distance purchase. When you buy, you ask to receive the paints at once and accept that you lose that right once they are delivered.</p>
          <p><strong>Refunds.</strong> If you were charged by mistake or did not receive your paints, we return your money. When a payment is refunded, its paints are removed from your balance.</p>
          <p><strong>Minors.</strong> To buy you must be of legal age or have permission from your parent or guardian.</p>
          <p><strong>Removal.</strong> Anyone who breaks the rules of the game may lose the account.</p>
          <p>Spanish law applies. If you live in another European Union country, you keep the protection of your own country's consumer rules.</p>
        </>
      )}
      <Link href="/">{t("home")}</Link>
    </article>
  );
}
