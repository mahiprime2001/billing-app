import test from "node:test"
import assert from "node:assert/strict"
import { matchBatches } from "./batch-search.ts"

const B = [
  { id: "1", place: "Hyderabad Begum Bazar", batchNumber: "B-2026-11-01" },
  { id: "2", place: "Nellore", batchNumber: "B-2026-11-14" },
  { id: "3", place: "Mumbai Zaveri", batchNumber: "NEL-77" },
  { id: "4", place: "Nellore Trunk Road", batchNumber: "B-2026-10-02" },
]
const ids = (q: string) => matchBatches(B, q).map((b) => b.id)

test("an empty search shows every batch in its order", () => {
  assert.deepEqual(ids(""), ["1", "2", "3", "4"])
  assert.deepEqual(ids("   "), ["1", "2", "3", "4"])
})

test("matches the place or the batch number, capitals ignored, places starting with it first", () => {
  assert.deepEqual(ids("nel"), ["2", "4", "3"], "Nellore places first, then the batch number NEL-77")
  assert.deepEqual(ids("ZAVERI"), ["3"])
  assert.deepEqual(ids("2026-11"), ["1", "2"])
})

test("every word must match, in any order", () => {
  assert.deepEqual(ids("nellore 11"), ["2"])
  assert.deepEqual(ids("trunk nellore"), ["4"])
  assert.deepEqual(ids("chennai"), [])
})
