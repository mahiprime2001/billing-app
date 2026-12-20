import test from "node:test"
import assert from "node:assert/strict"
import { afterStockChange, checkStockChange } from "./stock-change.ts"

const now = { stock: 70, inStores: 45, onTheWay: 5, available: 20 }

test("typing the pieces gives a signed change", () => {
  assert.deepEqual(checkStockChange("add", "10", now), { change: 10 })
  assert.deepEqual(checkStockChange("remove", " 20 ", now), { change: -20 })
})

test("an empty box is not a mistake", () => {
  assert.deepEqual(checkStockChange("add", "", now), {})
})

test("only whole numbers from 1 up", () => {
  for (const bad of ["0", "-3", "1.5", "abc", "1e3", "100001"]) {
    assert.ok(checkStockChange("add", bad, now).error, bad)
  }
})

test("you can't remove more than the godown has", () => {
  assert.match(checkStockChange("remove", "21", now).error!, /Only 20 in the godown/)
  assert.match(checkStockChange("remove", "1", { ...now, available: 0 }).error!, /Nothing is free/)
})

test("the preview only moves the godown", () => {
  assert.deepEqual(afterStockChange(now, 10), { stock: 80, inStores: 45, onTheWay: 5, available: 30 })
})

test("if stores hold more than we own on paper, the godown stays at 0 until that is covered", () => {
  assert.equal(afterStockChange({ stock: 40, inStores: 45, onTheWay: 0, available: 0 }, 3).available, 0)
})
