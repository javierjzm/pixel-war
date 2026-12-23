import { dictionaries, type Key } from "./i18n.ts";

export type Profile = { username: string; country: string; balance: number; gifts: boolean; saved: boolean; storyRewarded: boolean; friends: number };

export class ApiError extends Error {
  readonly key: Key;
  constructor(code: string) {
    super(code);
    const key = `err_${code}`;
    this.key = key in dictionaries.es ? (key as Key) : "err_error";
  }
}

export async function api<T = unknown>(path: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: "POST",
      ...(body && { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError("error");
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError((data?.error === "invalid" ? data.field : data?.error) ?? "error");
  return data as T;
}

export async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/api${path}`);
  if (!res.ok) throw new ApiError((await res.json().catch(() => null))?.error ?? "error");
  return res.json();
}
