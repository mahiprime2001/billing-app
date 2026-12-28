"use client"

// ONE products list for the whole admin app. The Products page, Analytics, the audit view, discount rules,
// discount labels and the order product picker all read it, instead of each downloading all ~9,000 products
// its own way (going Products -> Analytics used to download the whole catalog twice).
//
// - Loaded once and kept while the app is open; a page asking again within FRESH_MS gets it at once.
// - Two pages asking at the same moment share one download.
// - Saved on the device (SQLite), so the first page opened after starting the app shows it straight away
//   while a fresh copy loads behind it.
// - An edit on one page (updateSharedProducts) shows on every page, and the next ask downloads again.
//
// Read from /api/products/page: same rows as /api/products plus the per-product stock totals
// (allocatedStock, inStoresStock, lifetimeStock, soldStock) -- checked on the live data 2026-12-28.
import { API_BASE } from "@/lib/api-base"
import { readCache, writeCache } from "@/lib/api-cache"
import type { Product } from "@/lib/types"

const FRESH_MS = 45_000
const SAVED_KEY = "products-shared:v1"
const PAGE_SIZE = 200
const SAFETY_PAGE_CAP = 500
// Kept low: the server has only a few worker slots shared by every user and page.
const PARALLEL_PAGES = 2
const PAGE_RETRY_ATTEMPTS = 3
const PAGE_RETRY_DELAY_MS = 1000
// A page can hang instead of failing; this turns that into a retryable error.
const PAGE_TIMEOUT_MS = 30_000

interface PageResponse {
  data: Product[]
  page: number
  pageSize: number
  total: number | null
  hasMore: boolean
}

let list: Product[] | null = null
let loadedAt = 0
let inFlight: Promise<Product[]> | null = null
let savedRead: Promise<Product[] | null> | null = null
const listeners = new Set<(products: Product[]) => void>()

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function tell(products: Product[]) {
  for (const fn of listeners) {
    try {
      fn(products)
    } catch {
      // one page's listener failing must not stop the others
    }
  }
}

/** The list held now (null before the first load). */
export function sharedProducts(): Product[] | null {
  return list
}

/** Was the held list downloaded (not just the device copy) under FRESH_MS ago? */
export function sharedProductsFresh(): boolean {
  return Boolean(list) && loadedAt > 0 && Date.now() - loadedAt < FRESH_MS
}

/** Called with the new list whenever it changes (a load finished, or an edit). Returns "stop listening". */
export function subscribeSharedProducts(fn: (products: Product[]) => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** The copy saved on this device, read once per app start (null if none). Also fills the shared list if empty. */
export function savedProducts(): Promise<Product[] | null> {
  if (!savedRead) {
    savedRead = readCache<Product[]>(SAVED_KEY)
      .then((saved) => {
        const rows = saved && Array.isArray(saved.data) ? saved.data : null
        if (rows && rows.length > 0 && !list) {
          list = rows // shown at once; loadedAt stays 0 so the next ask still downloads a fresh one
          tell(rows)
        }
        return rows
      })
      .catch(() => null)
  }
  return savedRead
}

async function fetchPage(page: number): Promise<PageResponse> {
  const url = `${API_BASE}/api/products/page?page=${page}&page_size=${PAGE_SIZE}`
  let lastErr: unknown
  for (let attempt = 1; attempt <= PAGE_RETRY_ATTEMPTS; attempt += 1) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS)
    try {
      const response = await fetch(url, { signal: controller.signal })
      if (!response.ok) throw new Error(`Failed to load products page ${page} (${response.status})`)
      return (await response.json()) as PageResponse
    } catch (err) {
      lastErr =
        err instanceof Error && err.name === "AbortError"
          ? new Error(`Timed out loading products page ${page} after ${PAGE_TIMEOUT_MS / 1000}s`)
          : err
      if (attempt < PAGE_RETRY_ATTEMPTS) await delay(PAGE_RETRY_DELAY_MS * attempt)
    } finally {
      clearTimeout(timer)
    }
  }
  throw lastErr
}

export interface LoadProgress {
  /** every page received so far, in page order (newest products first) */
  soFar: Product[]
  pagesDone: number
  total: number | null
}

async function downloadAll(onProgress?: (p: LoadProgress) => void): Promise<Product[]> {
  const buckets: Product[][] = []
  let pagesDone = 0
  let total: number | null = null
  const put = (page: number, items: Product[]) => {
    buckets[page - 1] = items
    pagesDone += 1
    if (onProgress) {
      const soFar: Product[] = []
      for (const b of buckets) if (b) soFar.push(...b)
      onProgress({ soFar, pagesDone, total })
    }
  }

  const first = await fetchPage(1)
  const firstItems = Array.isArray(first.data) ? first.data : []
  if (typeof first.total === "number") total = first.total
  put(1, firstItems)

  if (first.hasMore && firstItems.length > 0) {
    if (typeof first.total === "number" && first.total > 0) {
      const lastPage = Math.min(SAFETY_PAGE_CAP, Math.ceil(first.total / PAGE_SIZE))
      const remaining: number[] = []
      for (let p = 2; p <= lastPage; p += 1) remaining.push(p)
      let cursor = 0
      const worker = async () => {
        while (cursor < remaining.length) {
          const page = remaining[cursor++]
          const body = await fetchPage(page)
          put(page, Array.isArray(body.data) ? body.data : [])
        }
      }
      await Promise.all(Array.from({ length: Math.min(PARALLEL_PAGES, remaining.length) }, worker))
    } else {
      let page = 2
      let more = true
      while (more && page <= SAFETY_PAGE_CAP) {
        const body = await fetchPage(page)
        const items = Array.isArray(body.data) ? body.data : []
        put(page, items)
        more = Boolean(body.hasMore) && items.length > 0
        page += 1
      }
    }
  }

  const all: Product[] = []
  for (const b of buckets) if (b) all.push(...b)
  if (total !== null && new Set(all.map((p) => p?.id)).size < total) {
    // never keep (or save) a half catalog as if it were the whole one
    throw new Error(`products incomplete: ${all.length}/${total}`)
  }
  return all
}

/**
 * The full products list. Answers at once with the held list when it was downloaded under FRESH_MS ago
 * (unless `force`); joins a download already running; otherwise downloads it. `onProgress` gets the pages
 * as they arrive, only for the caller that started the download. Throws when the download fails (the held
 * list is left as it was).
 */
export function loadSharedProducts(
  options: { force?: boolean; onProgress?: (p: LoadProgress) => void } = {},
): Promise<Product[]> {
  const { force = false, onProgress } = options
  if (!force && sharedProductsFresh()) return Promise.resolve(list as Product[])
  if (inFlight) return inFlight
  inFlight = downloadAll(onProgress)
    .then((all) => {
      list = all
      loadedAt = Date.now()
      tell(all)
      void writeCache(SAVED_KEY, all)
      return all
    })
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

/**
 * An edit on one page: change the held list for every page at once. The next loadSharedProducts() call
 * downloads again (the edit may have changed more than this page knows, e.g. stock).
 */
export function updateSharedProducts(change: Product[] | ((prev: Product[]) => Product[])): Product[] {
  const prev = list ?? []
  const next = typeof change === "function" ? change(prev) : change
  list = Array.isArray(next) ? next : prev
  loadedAt = 0
  tell(list)
  return list
}

/** The next ask downloads again (after a save elsewhere that changes products, e.g. stock moved by an order). */
export function markSharedProductsOld(): void {
  loadedAt = 0
}
