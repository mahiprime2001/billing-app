// Pure helper for the Orders page's edit dialog (no app imports, so node --test can run it).

type EditRow = { id?: string; productId: string; assignedQty: number; processedQty: number; isLocked: boolean }

/** An order edit: the order as the server has it now, with the unsaved changes laid on top.
 * `baseIds`: the order's row ids when the edit started. Only those rows count as removed when the saved edit
 * lacks them; a row added on the server since then stays. What the shop already processed still wins: a locked
 * row keeps its quantity, and nothing goes below what was processed or gets removed. */
export function mergeEditDraft<T extends EditRow>(server: T[], saved: T[], baseIds?: string[]): T[] {
  const savedById = new Map(saved.filter((r) => r.id).map((r) => [r.id as string, r]))
  const base = new Set(baseIds ?? server.map((r) => r.id).filter(Boolean) as string[])
  const addedByMe = new Map(saved.filter((r) => !r.id && r.productId).map((r) => [r.productId, r]))
  const kept = server
    .filter((row) => !row.id || !base.has(row.id) || row.isLocked || row.processedQty > 0 || savedById.has(row.id))
    .map((row) => {
      const mine = (row.id ? savedById.get(row.id) : undefined) ?? addedByMe.get(row.productId)
      if (!mine || row.isLocked) return row
      return { ...row, assignedQty: Math.max(row.processedQty, Number(mine.assignedQty) || 0) }
    })
  const have = new Set(kept.map((r) => r.productId))
  const added = [...addedByMe.values()].filter((r) => !have.has(r.productId))
  return [...kept, ...added]
}
