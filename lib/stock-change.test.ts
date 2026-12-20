import test from "node:test"
import assert from "node:assert/strict"
import { checkStockChange, GODOWN, stepChange, type StockNumbers } from "./stock-change.ts"

const now: StockNumbers = {
  stock: 70, inStores: 45, onTheWay: 5, available: 20, history: [],
  stores: [
    { storeId: "s1", name: "A", quantity: 40, counting: false },
    { storeId: "s2", name: "B", quantity: 5, counting: false },
  ],
}

test("each press is one piece", () => {
  assert.equal(stepChange(now, GODOWN, "", 1), 1)
  assert.equal(stepChange(now, GODOWN, "+2", 1), 3)
  assert.equal(stepChange(now, GODOWN, "1", -1), 0)
  assert.equal(stepChange(now, "s2", "", -1), -1)
})

test("presses stop at what is there, and a store never goes up", () => {
  assert.equal(stepChange(now, GODOWN, "-20", -1), -20)
  assert.equal(stepChange({ ...now, available: 0 }, GODOWN, "", -1), 0)
  assert.equal(stepChange(now, "s2", "-5", -1), -5)
  assert.equal(stepChange(now, "s2", "", 1), 0)
})

test("a typed number is checked the same way", () => {
  assert.deepEqual(checkStockChange(now, GODOWN, "50"), { change: 50 })
  assert.deepEqual(checkStockChange(now, "s1", "-40"), { change: -40 })
  assert.deepEqual(checkStockChange(now, GODOWN, ""), {})
  assert.match(checkStockChange(now, GODOWN, "-21").error!, /Only 20 in the godown/)
  assert.match(checkStockChange(now, "s2", "-6").error!, /Only 5 in this store/)
  assert.match(checkStockChange(now, "s1", "2").error!, /go to the godown/)
  assert.ok(checkStockChange(now, "gone", "-1").error)
})

test("only whole numbers", () => {
  for (const bad of ["1.5", "abc", "1e3", "--2", "-", "100001"]) assert.ok(checkStockChange(now, GODOWN, bad).error, bad)
})
