// Keeps the local Products/Stores/tax mirror from going stale while online
// -- a different concern from lib/sync-processor.ts's 15s queue-drain loop
// (that one pushes local writes OUT; this one pulls fresh server data IN).
// 60s to match siri-api's own response cache TTL (siri-api/cache.py) --
// there's no point pulling more often than the server itself refreshes,
// and this is the actual "background updates" mechanism for the pages that
// read from the local mirror (Products/Stores/Billing/Users) rather than
// api-cache.ts's per-endpoint cache (see hooks/useBackgroundPoll.ts for
// that side of it).
import {
  pullAllProducts,
  pullAllStores,
  pullTaxPercentage,
  pullAllCustomers,
  pullAllUsers,
  pullRecentBills,
} from "./resilient-client";

let refreshHandle: ReturnType<typeof setInterval> | null = null;
let refreshInFlight = false;

// Every minute only the newest bills (one page) are pulled. The whole catalog (~9 pages of 1000), stores,
// customers, users, tax and the deeper bill pass (10 pages) run every 10 minutes: they change slowly and were
// most of what every open admin app downloaded each minute.
const SLOW_EVERY_MS = 10 * 60_000;
let slowPulledAt = Date.now(); // the login's initial sync (lib/initial-sync.ts) just did the full pass

export function startPeriodicRefreshLoop(intervalMs = 60_000): () => void {
  if (typeof window === "undefined") return () => {};

  const run = async () => {
    // offline, or the app is minimized: nothing to do (caught up on the next tick once shown)
    if (refreshInFlight || !navigator.onLine || document.hidden) return;
    refreshInFlight = true;
    const slow = Date.now() - slowPulledAt >= SLOW_EVERY_MS;
    if (slow) slowPulledAt = Date.now();
    try {
      await Promise.all(
        slow
          ? [pullAllProducts(), pullAllStores(), pullTaxPercentage(), pullAllCustomers(), pullAllUsers(), pullRecentBills()]
          : [pullRecentBills(1)]
      );
    } finally {
      refreshInFlight = false;
    }
  };

  // back online after a gap: catch up on everything, not just the newest bills
  const onOnline = () => {
    slowPulledAt = 0;
    void run();
  };

  if (!refreshHandle) {
    refreshHandle = setInterval(run, intervalMs);
  }
  window.addEventListener("online", onOnline);

  return () => {
    window.removeEventListener("online", onOnline);
  };
}
