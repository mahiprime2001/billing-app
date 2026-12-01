import type { Batch } from "./types"

/**
 * Batches matching every word typed, in the place or the batch number (capitals ignored, any order).
 * Best first: the place starts with the first word, then the batch number does, then the rest (list order kept).
 */
export function matchBatches<T extends Pick<Batch, "place" | "batchNumber">>(batches: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return batches
  const found = batches.filter((b) => {
    const text = `${b.place ?? ""} ${b.batchNumber ?? ""}`.toLowerCase()
    return words.every((w) => text.includes(w))
  })
  const first = words[0]
  const rank = (b: T) => {
    if ((b.place ?? "").toLowerCase().startsWith(first)) return 0
    if ((b.batchNumber ?? "").toLowerCase().startsWith(first)) return 1
    return 2
  }
  return found.map((b, i) => ({ b, i })).sort((x, y) => rank(x.b) - rank(y.b) || x.i - y.i).map((x) => x.b)
}
