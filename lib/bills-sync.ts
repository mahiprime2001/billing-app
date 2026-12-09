// Bills for Analytics without downloading every bill every minute.
//
// The first time (and once a day, on the Refresh button, or when something looks off) the whole list is
// fetched. After that siri-api is asked only "what changed since <cursor>?" (GET /api/bills?since=...), which
// is usually a few bills. Changed bills replace the copy held here by id. siri-api also sends the bill count:
// if ours differs after merging (a bill was deleted, or a change slipped past), the whole list is fetched again.
// The list is kept on the device too, so the page opens with it at once, even with no connection.
import { API_BASE } from "./api-base"
import { readCache, writeCache } from "./api-cache"

type Bill = Record<string, any>

interface Answer {
  bills: Bill[]
  cursor: string
  total: number
}

interface State {
  byId: Map<string, Bill>
  cursor: string
  total: number
  fullAt: number
}

const SAVED_KEY = "bills-sync:v1"
const FULL_EVERY_MS = 24 * 60 * 60 * 1000   // the count check catches deletes in between
const EVERYTHING = "2000-01-01T00:00:00"
const RETRY_PAUSES_MS = [1000, 3000]

let state: State | null = null
let seeded = false
let running: Promise<SyncResult> | null = null
let fullNext = false

export interface SyncResult {
  bills: Bill[]
  /** false when nothing changed since the last answer: the page can keep what it shows */
  changed: boolean
}

const idOf = (b: Bill) => String(b?.id ?? "")

function newestFirst(bills: Iterable<Bill>): Bill[] {
  const when = (b: Bill) => String(b.createdAt ?? b.created_at ?? b.timestamp ?? "")
  return Array.from(bills).sort((a, b) => (when(a) < when(b) ? 1 : when(a) > when(b) ? -1 : 0))
}

async function ask(since: string): Promise<Answer> {
  const token = typeof window !== "undefined" ? localStorage.getItem("adminToken") : null
  const url = `${API_BASE}/api/bills?since=${encodeURIComponent(since)}`
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      if (r.ok) {
        const body = await r.json()
        if (!Array.isArray(body?.bills) || typeof body?.cursor !== "string" || typeof body?.total !== "number") {
          throw new Error("unexpected bills answer")
        }
        return body as Answer
      }
      // a real refusal (logged out, bad request): no point repeating it
      if (r.status < 500 || attempt >= RETRY_PAUSES_MS.length) throw new Error(`HTTP ${r.status}`)
    } catch (err) {
      if (attempt >= RETRY_PAUSES_MS.length) throw err
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSES_MS[attempt]))
  }
}

async function save(s: State): Promise<void> {
  await writeCache(SAVED_KEY, { bills: Array.from(s.byId.values()), cursor: s.cursor, total: s.total, fullAt: s.fullAt })
}

/** The bills kept on this device (to paint at once), or null. Also lets the next sync ask only for changes. */
export async function savedBills(): Promise<{ bills: Bill[]; cachedAt: string } | null> {
  if (state) return { bills: newestFirst(state.byId.values()), cachedAt: "" }
  const saved = await readCache<{ bills: Bill[]; cursor: string; total: number; fullAt: number }>(SAVED_KEY)
  seeded = true
  if (!saved || !Array.isArray(saved.data?.bills)) return null
  state = {
    byId: new Map(saved.data.bills.filter(idOf).map((b) => [idOf(b), b])),
    cursor: saved.data.cursor,
    total: saved.data.total,
    fullAt: saved.data.fullAt || 0,
  }
  return { bills: newestFirst(state.byId.values()), cachedAt: saved.cachedAt }
}

/** The next sync fetches the whole list (the Refresh button). */
export function fetchAllBillsNext(): void {
  fullNext = true
}

async function fetchEverything(): Promise<SyncResult> {
  const a = await ask(EVERYTHING)
  state = { byId: new Map(a.bills.filter(idOf).map((b) => [idOf(b), b])), cursor: a.cursor, total: a.total, fullAt: Date.now() }
  void save(state)
  return { bills: newestFirst(state.byId.values()), changed: true }
}

/** Brings the bills up to date. Throws when siri-api can't be reached (the page keeps what it shows). */
export function syncBills(): Promise<SyncResult> {
  if (running) return running
  running = (async () => {
    if (!seeded) await savedBills()
    const full = fullNext || !state || Date.now() - state.fullAt > FULL_EVERY_MS
    fullNext = false
    if (full) return fetchEverything()
    const s = state as State
    const a = await ask(s.cursor)
    for (const b of a.bills) {
      if (idOf(b)) s.byId.set(idOf(b), b)
    }
    s.cursor = a.cursor
    s.total = a.total
    // something was deleted (or missed): start clean -- at most every 10 minutes, so a count that never
    // quite matches can't turn every minute into a full download again
    if (s.byId.size !== a.total && Date.now() - s.fullAt > 10 * 60 * 1000) return fetchEverything()
    if (a.bills.length === 0) return { bills: newestFirst(s.byId.values()), changed: false }
    void save(s)
    return { bills: newestFirst(s.byId.values()), changed: true }
  })().finally(() => {
    running = null
  })
  return running
}
