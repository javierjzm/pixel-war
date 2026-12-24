import { SHOP_CLOSES_BEFORE_END_MS } from "../../../shared/game.ts";
import { HttpError } from "./errors.ts";

export type Schedule = ReturnType<typeof createSchedule>;

/** When the game can be played. */
export function createSchedule(startsAt: Date, endsAt: Date) {
  const assertUntil = (end: number) => {
    if (Date.now() < startsAt.getTime()) throw new HttpError(403, "not_started");
    if (Date.now() >= end) throw new HttpError(403, "ended");
  };
  return {
    startsAt,
    endsAt,
    hasEnded: () => Date.now() >= endsAt.getTime(),
    assertPlaying: () => assertUntil(endsAt.getTime()),
    assertSelling: () => assertUntil(endsAt.getTime() - SHOP_CLOSES_BEFORE_END_MS),
  };
}
