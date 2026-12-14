// Work in progress on the Orders screens (a new order being picked, the "saved to tray" orders, an order being
// edited), kept so closing the app, a shutdown or a power cut does not lose it.
//
// Windows: the app's own SQLite file (siri_local.db, see local-db.ts) - table order_drafts.
// Android tablet / plain browser: the SQL plugin is desktop-only, so the app's local storage is used instead
// (it also survives closing the app and restarting the tablet).
import { getDb } from "./local-db"

type Store = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

const LOCAL_PREFIX = "order-draft:"

const localStore: Store = {
  async get(key) {
    try {
      return window.localStorage.getItem(LOCAL_PREFIX + key)
    } catch {
      return null
    }
  },
  async set(key, value) {
    try {
      window.localStorage.setItem(LOCAL_PREFIX + key, value)
    } catch {
      // storage full / unavailable: nothing more we can do
    }
  },
  async remove(key) {
    try {
      window.localStorage.removeItem(LOCAL_PREFIX + key)
    } catch {
      // ignore
    }
  },
}

let storePromise: Promise<Store> | null = null

function store(): Promise<Store> {
  if (!storePromise) {
    storePromise = (async (): Promise<Store> => {
      try {
        const db = await getDb()
        await db.execute(
          `CREATE TABLE IF NOT EXISTS order_drafts (
            draft_key TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            updated_at TEXT NOT NULL
          )`,
        )
        return {
          async get(key) {
            const rows = await db.select<{ data: string }[]>("SELECT data FROM order_drafts WHERE draft_key = $1", [key])
            return rows.length ? rows[0].data : null
          },
          async set(key, value) {
            await db.execute(
              `INSERT INTO order_drafts (draft_key, data, updated_at) VALUES ($1, $2, datetime('now'))
               ON CONFLICT(draft_key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
              [key, value],
            )
          },
          async remove(key) {
            await db.execute("DELETE FROM order_drafts WHERE draft_key = $1", [key])
          },
        }
      } catch {
        return localStore // no SQLite here (tablet / browser)
      }
    })()
  }
  return storePromise
}

/** The saved value, or null. `legacyLocalKey`: an older localStorage key to take over once (then removed). */
export async function loadDraft<T>(key: string, legacyLocalKey?: string): Promise<T | null> {
  try {
    const s = await store()
    let raw = await s.get(key)
    if (raw === null && legacyLocalKey) {
      try {
        raw = window.localStorage.getItem(legacyLocalKey)
        if (raw !== null) {
          await s.set(key, raw)
          window.localStorage.removeItem(legacyLocalKey)
        }
      } catch {
        // ignore
      }
    }
    return raw === null ? null : (JSON.parse(raw) as T)
  } catch {
    return null
  }
}

export async function saveDraft(key: string, value: unknown): Promise<void> {
  try {
    await (await store()).set(key, JSON.stringify(value))
  } catch (error) {
    console.warn("[ORDER-DRAFTS] could not save", key, error)
  }
}

export async function deleteDraft(key: string): Promise<void> {
  try {
    await (await store()).remove(key)
  } catch {
    // ignore
  }
}
