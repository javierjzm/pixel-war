/** Default start: 1 January 2027, 00:00 in Madrid. The server can override it with GAME_START. */
export const DEFAULT_START = "2027-01-01T00:00:00+01:00";
/** Default end, excluded. The server can override it with GAME_END. */
export const DEFAULT_END = "2028-01-01T00:00:00+01:00";
/** Sales stop this long before the end, so that nobody pays for paints they cannot use. */
export const SHOP_CLOSES_BEFORE_END_MS = 3_600_000;
export const PAINT_PRICE_CENTS = 10;
/** Most tiles that one request, so one brush stroke, can paint. */
export const MAX_TILES_PER_PAINT = 500;
export const PACKS = [25, 50, 100] as const;
export const MIN_PURCHASE = 10;
export const MAX_PURCHASE = 1000;
/** For each friend who comes through a player's link and saves the account. */
export const INVITE_REWARD = 10;
export const INVITES_PER_DAY = 10;
export const AD_REWARD = 1;
export const AD_COOLDOWN_SECONDS = 300;

/** The race for the most paints of each month, Madrid time. Every month starts from zero. */
export type Months = {
  /** Null before the start and after the end. */
  current: { month: string; endsAt: string; standings: { country: string; paints: number }[] } | null;
  /** Newest first, "2027-01". Several countries only if they tied; months without paints are left out. */
  winners: { month: string; countries: string[]; paints: number }[];
};

export type PublicConfig = {
  startsAt: string;
  endsAt: string;
  now: string;
  /** Whether paints are for sale. */
  shop: boolean;
  ads: { dailyLimit: number } | null;
  /** Ways to save an account and get back into it. */
  google: boolean;
  email: boolean;
  /** Turnstile site key, or null when sign-up has no captcha. */
  captcha: string | null;
  /** Instagram account to mention in a story, or null when stories are not checked. */
  instagram: string | null;
};
