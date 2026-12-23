const KEY = "invite";

export const isInvite = (path: string) => path.startsWith("/i/");
export const inviteLink = (username: string) => `${location.origin}/i/${encodeURIComponent(username)}`;

// Kept for visitors who look around the site before enlisting.
if (isInvite(location.pathname)) {
  try {
    localStorage.setItem(KEY, decodeURIComponent(location.pathname.split("/")[2] ?? ""));
  } catch {
    // Malformed address: the visitor enlists without an inviter.
  }
}

/** Name of the player whose link brought this visitor. */
export const readInvite = () => localStorage.getItem(KEY) || undefined;
export const clearInvite = () => localStorage.removeItem(KEY);
