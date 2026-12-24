import { useEffect, useState } from "react";
import { GameStore } from "./store.ts";

let loading: Promise<GameStore> | null = null;
const loadStore = () =>
  (loading ??= GameStore.load().catch((error) => {
    loading = null;
    throw error;
  }));

/** The one copy of the map, kept live while the component that asks for it is on screen. */
export function useStore() {
  const [store, setStore] = useState<GameStore | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let connected: GameStore | null = null;
    setFailed(false);
    loadStore().then(
      (loaded) => {
        if (!active) return;
        connected = loaded;
        loaded.connect();
        setStore(loaded);
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
      connected?.disconnect();
    };
  }, [attempt]);

  return { store, failed, retry: () => setAttempt(attempt + 1) };
}
