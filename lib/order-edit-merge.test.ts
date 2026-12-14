import test from "node:test"
import assert from "node:assert/strict"
import { mergeEditDraft } from "./order-edit-merge.ts"

const row = (id: string | undefined, productId: string, assignedQty: number, processedQty = 0, isLocked = false) =>
  ({ id, productId, assignedQty, processedQty, isLocked })

test("unsaved quantity changes, removals and added products come back", () => {
  const server = [row("a", "p1", 5), row("b", "p2", 3), row("c", "p3", 2)]
  const saved = [row("a", "p1", 8), row("c", "p3", 2), row(undefined, "p9", 4)]     // b removed, p9 added
  assert.deepEqual(mergeEditDraft(server, saved), [row("a", "p1", 8), row("c", "p3", 2), row(undefined, "p9", 4)])
})

test("what the shop processed meanwhile wins", () => {
  const server = [row("a", "p1", 5, 4), row("b", "p2", 3, 3, true), row("c", "p3", 2, 1)]
  const saved = [row("a", "p1", 2), row("b", "p2", 9)]                            // c removed, but it was processed
  assert.deepEqual(mergeEditDraft(server, saved), [row("a", "p1", 4, 4), row("b", "p2", 3, 3, true), row("c", "p3", 2, 1)])
})

test("rows added on the server since the edit started stay; my new product merges into the same product", () => {
  const server = [row("a", "p1", 5), row("n", "p9", 1), row("m", "p7", 2)]          // n and m added by someone else
  const saved = [row("a", "p1", 5), row(undefined, "p9", 4)]                         // I added p9 too
  assert.deepEqual(mergeEditDraft(server, saved, ["a"]),
    [row("a", "p1", 5), row("n", "p9", 4), row("m", "p7", 2)])
})

test("without the starting rows (older saved copy) a missing row counts as removed", () => {
  const server = [row("a", "p1", 5), row("b", "p2", 3)]
  assert.deepEqual(mergeEditDraft(server, [row("a", "p1", 5)]), [row("a", "p1", 5)])
})
