const TTL = 10_000;

/** Shares one query among everybody who asks within a few seconds. */
export function cached<T>(load: () => Promise<T>) {
  let last: { at: number; value: Promise<T> } | null = null;
  return () => {
    if (!last || Date.now() - last.at > TTL) {
      const value = load();
      last = { at: Date.now(), value };
      value.catch(() => (last = null));
    }
    return last.value;
  };
}
