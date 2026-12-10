// Keeps a working admin logged in. siri-api's login token lasts 2 hours from when it was issued, no matter
// how much the admin is doing, so without this the app sends someone back to the login page mid-work.
// While the app is open and in front, the token is swapped for a fresh one (POST /api/auth/refresh) once
// it is RENEW_AFTER_MS old: checked every minute, and right away when the app comes back to the front.
// A token that has already run out can't be renewed; then the usual "log in again" happens.
import { useEffect } from "react";
import { API_BASE } from "@/lib/api-base";

const TOKEN_KEY = "adminToken";
const RENEW_AFTER_MS = 20 * 60 * 1000;
const LOOK_EVERY_MS = 60 * 1000;

/** When the token was issued (ms), from its "iat" claim; null when it can't be read. */
export function issuedAtMs(token: string): number | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const json = atob(part.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(part.length / 4) * 4, "="));
    const iat = Number(JSON.parse(json)?.iat);
    return Number.isFinite(iat) ? iat * 1000 : null;
  } catch {
    return null;
  }
}

let renewing = false;

async function renewIfDue(): Promise<void> {
  if (renewing || document.hidden) return;
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token) return;
  const iat = issuedAtMs(token);
  if (iat !== null && Date.now() - iat < RENEW_AFTER_MS) return;
  renewing = true;
  try {
    // fetch is the app's patched one: it adds the token, and logs out on a 401 (token already ran out)
    const r = await fetch(`${API_BASE}/api/auth/refresh`, { method: "POST" });
    if (!r.ok) return;
    const fresh = (await r.json())?.access_token;
    // only if nobody logged out / in meanwhile
    if (typeof fresh === "string" && fresh && localStorage.getItem(TOKEN_KEY) === token) {
      localStorage.setItem(TOKEN_KEY, fresh);
    }
  } catch {
    // no internet right now: try again on the next look
  } finally {
    renewing = false;
  }
}

export function useSessionRefresh(): void {
  useEffect(() => {
    const look = () => void renewIfDue();
    look();
    const id = setInterval(look, LOOK_EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
}
