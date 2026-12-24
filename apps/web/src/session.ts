import { createContext, useContext } from "react";
import type { PublicConfig } from "../../../shared/game.ts";
import type { Profile } from "./api.ts";
import type { Dispatch, SetStateAction } from "react";

export type Session = {
  me: Profile | null;
  setMe: Dispatch<SetStateAction<Profile | null>>;
  config: PublicConfig | null;
  started: boolean;
  startsAt: number;
  ended: boolean;
  endsAt: number;
  /** Back to the state of a visitor without an account. */
  forget: () => void;
};

export const SessionContext = createContext<Session | null>(null);
export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("SessionContext missing");
  return session;
}
