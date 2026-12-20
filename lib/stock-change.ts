// The sums behind the edit screen's stock box (components/stock-adjust.tsx).

export interface StoreStock {
  storeId: string
  name: string
  quantity: number
  /** An audit is counting this store right now: its stock can't be changed. */
  counting: boolean
}

export interface StockHistoryRow {
  id: string
  change: number
  reason: string
  by: string | null
  at: string
  place: string
  /** The answer was lost while saving, so this may or may not have gone through. */
  unsure: boolean
}

/** GET /api/products/<id>/stock. `stock` = all unsold pieces; `available` = what is free in the godown. */
export interface StockNumbers {
  stock: number
  inStores: number
  onTheWay: number
  available: number
  stores: StoreStock[]
  /** null = couldn't be read. */
  history: StockHistoryRow[] | null
}

export const GODOWN = "godown"

export const REDUCE_REASONS = [
  { value: "lost", label: "Lost" },
  { value: "damaged", label: "Damaged" },
  { value: "count_correction", label: "Count was wrong" },
] as const

export const MAX_STOCK_CHANGE = 100000

export function reasonLabel(reason: string): string {
  return reason === "added" ? "Added" : REDUCE_REASONS.find((r) => r.value === reason)?.label ?? reason
}

export function piecesAt(now: StockNumbers, place: string): number {
  return place === GODOWN ? now.available : now.stores.find((s) => s.storeId === place)?.quantity ?? 0
}

/** "+3", "3" or "-2" typed in a box -> the change; null when it isn't a whole number. An empty box is 0. */
export function parseChange(typed: string): number | null {
  const text = typed.trim()
  if (text === "") return 0
  return /^[+-]?\d{1,9}$/.test(text) ? Number(text) : null
}

/** One press of + or -. Never below what is there, and a store never goes up. */
export function stepChange(now: StockNumbers, place: string, typed: string, step: 1 | -1): number {
  const next = (parseChange(typed) ?? 0) + step
  const most = place === GODOWN ? MAX_STOCK_CHANGE : 0
  return Math.max(-piecesAt(now, place), Math.min(most, next)) + 0 // + 0 turns -0 into 0
}

/** The change to save, or why it can't be. Neither when nothing is entered. */
export function checkStockChange(now: StockNumbers, place: string, typed: string): { change?: number; error?: string } {
  const change = parseChange(typed)
  if (change === null) return { error: "Enter a whole number." }
  if (change === 0) return {}
  if (Math.abs(change) > MAX_STOCK_CHANGE) return { error: `The most at one time is ${MAX_STOCK_CHANGE}.` }
  if (change > 0 && place !== GODOWN) return { error: "New pieces go to the godown. Send them to the store with an order." }
  const have = piecesAt(now, place)
  if (-change > have) {
    return { error: `Only ${have} ${place === GODOWN ? "in the godown" : "in this store"}, so you can't reduce ${-change}.` }
  }
  return { change }
}
