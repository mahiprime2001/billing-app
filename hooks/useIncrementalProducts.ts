"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type { Product as ProductType } from "@/lib/types"
import { getLocalProducts, type LocalProduct } from "@/lib/resilient-client"
import {
  loadSharedProducts,
  savedProducts,
  sharedProducts,
  sharedProductsFresh,
  subscribeSharedProducts,
  updateSharedProducts,
} from "@/lib/products-store"

// The list itself lives in lib/products-store.ts, shared with Analytics, the audit view, discount rules and
// the order product picker: one download for all of them, kept while the app is open and saved on the PC.
// Coming back to a page shows it at once and refreshes quietly behind it.

// The local mirror only stores what lib/local-db.ts's products table has --
// no createdAt/updatedAt/batchid. synced_at (when this row was last pulled)
// stands in for both timestamps rather than leaving them blank; this is a
// deliberately partial view for the offline fallback, not the full record.
function localProductToProductType(p: LocalProduct & { global_stock?: number | null; synced_at?: string }): ProductType {
  const asOf = p.synced_at ?? new Date(0).toISOString()
  return {
    id: p.id,
    name: p.name,
    price: p.price ?? 0,
    barcode: p.barcode ?? undefined,
    stock: p.global_stock ?? p.stock ?? 0,
    globalStock: p.global_stock ?? undefined,
    sellingPrice: p.selling_price ?? undefined,
    createdAt: asOf,
    updatedAt: asOf,
    tax: p.tax ?? undefined,
    hsnCodeId: p.hsn_code_id ?? undefined,
  }
}

type Updater<T> = T | ((prev: T) => T)

type MutateOptions = boolean | { revalidate?: boolean }

export interface IncrementalProductsResult {
  data: ProductType[]
  error: Error | null
  isLoading: boolean
  isStreaming: boolean
  loadedPages: number
  totalCount: number | null
  progress: number
  isOfflineFallback: boolean
  // A list is on screen and a fresh one is loading behind it (no loading bar, just "Updating...")
  isRefreshing: boolean
  mutate: (
    updater?: Updater<ProductType[]> | undefined,
    options?: MutateOptions,
  ) => Promise<ProductType[]>
}

function shouldRevalidate(options?: MutateOptions): boolean {
  if (options === undefined) return true
  if (typeof options === "boolean") return options
  return options.revalidate !== false
}

// pageSize is kept for the callers' sake; the shared list always loads the same way.
export function useIncrementalProducts(_pageSize?: number): IncrementalProductsResult {
  const [data, setData] = useState<ProductType[]>(() => sharedProducts() ?? [])
  const [error, setError] = useState<Error | null>(null)
  const [isLoading, setIsLoading] = useState(() => !sharedProducts())
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [loadedPages, setLoadedPages] = useState(0)
  const [totalCount, setTotalCount] = useState<number | null>(() => sharedProducts()?.length ?? null)
  const [isOfflineFallback, setIsOfflineFallback] = useState(false)

  const fetchVersionRef = useRef(0)

  // Another page loaded or edited the shared list: show it here too.
  useEffect(
    () =>
      subscribeSharedProducts((products) => {
        setData(products)
        setTotalCount(products.length)
        setIsLoading(false)
      }),
    [],
  )

  const fetchAll = useCallback(async (force = false): Promise<ProductType[]> => {
    const myVersion = ++fetchVersionRef.current
    const current = () => fetchVersionRef.current === myVersion
    setError(null)
    setIsOfflineFallback(false)

    // "Quiet" = a list is already on screen: load the fresh one behind it and swap it in only when
    // complete, so the table never empties or shrinks.
    let held = sharedProducts()
    if (!held) {
      // First page opened since the app started: the copy saved on this PC, at once.
      held = await savedProducts()
      if (!current()) return held ?? []
    }
    let quiet = Boolean(held && held.length > 0)
    if (quiet) {
      setData(held as ProductType[])
      setTotalCount((held as ProductType[]).length)
      setIsLoading(false)
      setIsStreaming(false)
      setIsRefreshing(!(sharedProductsFresh() && !force))
    } else {
      setIsLoading(true)
      setIsStreaming(true)
      setLoadedPages(0)
      setTotalCount(null)
      // Nothing saved yet: the PC's small local mirror (kept by lib/periodic-refresh.ts) as a head start.
      getLocalProducts()
        .then((local) => {
          if (!current() || quiet || local.length === 0) return
          quiet = true
          setData(local.map(localProductToProductType))
          setTotalCount(local.length)
          setIsLoading(false)
          setIsStreaming(false)
          setIsRefreshing(true)
        })
        .catch(() => {})
    }

    try {
      const all = await loadSharedProducts({
        force,
        onProgress: ({ soFar, pagesDone, total }) => {
          if (!current() || quiet) return // a list is on screen: the complete new one replaces it at the end
          setData(soFar)
          setLoadedPages(pagesDone)
          if (typeof total === "number") setTotalCount(total)
          setIsLoading(false)
        },
      })
      if (current()) {
        setData(all)
        setTotalCount(all.length)
      }
      return all
    } catch (err) {
      // A list is already on screen: keep it (never swap in a half-loaded one) and say it could not be refreshed.
      if (quiet) {
        if (current()) setIsOfflineFallback(true)
        return sharedProducts() ?? []
      }
      // Nothing at all to show: fall back to the PC's local mirror instead of a blank page.
      try {
        const local = await getLocalProducts()
        if (current() && local.length > 0) {
          const mapped = local.map(localProductToProductType)
          setData(mapped)
          setIsOfflineFallback(true)
          setTotalCount(mapped.length)
          return mapped
        }
      } catch {
        // no local mirror either (e.g. not running in Tauri)
      }
      if (current()) setError(err as Error)
      return []
    } finally {
      if (current()) {
        setIsLoading(false)
        setIsStreaming(false)
        setIsRefreshing(false)
      }
    }
  }, [])

  useEffect(() => {
    fetchAll().catch(() => {})
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const mutate = useCallback(
    async (updater?: Updater<ProductType[]>, options?: MutateOptions) => {
      if (updater !== undefined) {
        // Changes the shared list: every page that shows products sees the edit at once.
        if (typeof updater === "function") {
          updateSharedProducts((prev) => {
            const next = (updater as (prev: ProductType[]) => ProductType[])(prev.length ? prev : data)
            return Array.isArray(next) ? next : prev
          })
        } else if (Array.isArray(updater)) {
          updateSharedProducts(updater)
        }
      }
      if (shouldRevalidate(options)) {
        // An explicit revalidate (after creating/editing a product) must see live data.
        return fetchAll(true)
      }
      return sharedProducts() ?? data
    },
    [fetchAll, data],
  )

  const progress = totalCount && totalCount > 0
    ? Math.min(1, data.length / totalCount)
    : isStreaming
      ? Math.min(0.95, loadedPages * 0.15)
      : data.length > 0
        ? 1
        : 0

  return {
    data,
    error,
    isLoading,
    isStreaming,
    loadedPages,
    totalCount,
    progress,
    isOfflineFallback,
    isRefreshing,
    mutate,
  }
}
