// The sums behind the edit screen's "Add stock / Remove stock" (components/stock-adjust.tsx).

/** GET /api/products/<id>/stock. `stock` = all unsold pieces; `available` = what is free in the godown. */
export interface StockNumbers {
  stock: number
  inStores: number
  onTheWay: number
  available: number
}

export type StockMode = "add" | "remove"

export const MAX_STOCK_CHANGE = 100000

/** The signed change to send, or why it can't be saved. An empty box is neither. */
export function checkStockChange(
  mode: StockMode,
  typed: string,
  now: StockNumbers,
): { change?: number; error?: string } {
  const text = typed.trim()
  if (text === "") return {}
  if (!/^\d+$/.test(text) || Number(text) === 0) return { error: "Enter a whole number, 1 or more." }
  const pieces = Number(text)
  if (pieces > MAX_STOCK_CHANGE) return { error: `That's too many. The most at one time is ${MAX_STOCK_CHANGE}.` }
  if (mode === "remove" && pieces > now.available) {
    return {
      error:
        now.available === 0
          ? "Nothing is free in the godown to remove."
          : `Only ${now.available} in the godown, so you can't remove ${pieces}.`,
    }
  }
  return { change: mode === "add" ? pieces : -pieces }
}

export function afterStockChange(now: StockNumbers, change: number): StockNumbers {
  const stock = now.stock + change
  return { ...now, stock, available: Math.max(0, stock - now.inStores - now.onTheWay) }
}
