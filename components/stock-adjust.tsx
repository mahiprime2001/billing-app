"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Minus, Plus } from "lucide-react"
import { API_BASE } from "@/lib/api-base"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { afterStockChange, checkStockChange, type StockMode, type StockNumbers } from "@/lib/stock-change"

export type { StockNumbers }

const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`

/**
 * Product edit screen: where the pieces are, and buttons to add to / remove from the godown.
 * It sends only the change (+10 / -5); the server applies it to the stock at that moment, so a sale made while the
 * screen is open is kept. Saved by its own button, separately from name and price.
 */
export function StockAdjust({
  productId,
  sold,
  onSaved,
  onUnsavedChange,
  onSavingChange,
}: {
  productId: string
  sold?: number
  onSaved: (numbers: StockNumbers) => void
  /** What is typed but not saved, e.g. "10" ("" when the box is empty). */
  onUnsavedChange: (typed: string) => void
  onSavingChange: (saving: boolean) => void
}) {
  const [numbers, setNumbers] = useState<StockNumbers | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [mode, setMode] = useState<StockMode>("add")
  const [typed, setTypedState] = useState("")
  const [saving, setSavingState] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const savingRef = useRef(false)

  const setTyped = (value: string) => {
    setTypedState(value)
    onUnsavedChange(value.trim())
  }
  const setSaving = (value: boolean) => {
    savingRef.current = value
    setSavingState(value)
    onSavingChange(value)
  }

  const load = useCallback(async () => {
    setLoadError(false)
    setNumbers(null)
    try {
      const res = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}/stock`, { cache: "no-store" })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setNumbers(await res.json())
    } catch {
      setLoadError(true)
    }
  }, [productId])

  useEffect(() => {
    void load()
  }, [load])

  // Closing the edit screen forgets what was typed.
  useEffect(() => () => onUnsavedChange(""), [onUnsavedChange])

  const check = numbers ? checkStockChange(mode, typed, numbers) : {}
  const after = numbers && check.change ? afterStockChange(numbers, check.change) : null

  const save = async () => {
    if (!check.change || savingRef.current) return
    const change = check.change
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}/stock/adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ change }),
      })
      const body = await res.json().catch(() => null)
      if (res.ok && body?.stock) {
        setNumbers(body.stock)
        setTyped("")
        onSaved(body.stock)
        setMessage({ ok: true, text: `${change > 0 ? "Added" : "Removed"} ${pieces(Math.abs(change))}.` })
        return
      }
      setMessage({ ok: false, text: body?.error || `Stock was not saved (HTTP ${res.status}).` })
      if (body?.stock) setNumbers(body.stock)
      else if (body?.unsure || res.status >= 500) {
        // It may have been saved: clear the box so it isn't added twice, and read the real number again.
        setTyped("")
        await load()
      }
    } catch {
      setMessage({ ok: false, text: "The connection dropped. Check the stock number before trying again." })
      setTyped("")
      await load()
    } finally {
      setSaving(false)
    }
  }

  const tiles: [string, number | undefined][] = numbers
    ? [
        ["Godown", numbers.available],
        ["In stores", numbers.inStores],
        ...(numbers.onTheWay > 0 ? ([["On the way", numbers.onTheWay]] as [string, number][]) : []),
        ["Sold", sold],
      ]
    : []

  return (
    <div className="space-y-3 rounded-md border p-3" data-testid="stock-adjust">
      <Label htmlFor="stock-change">Stock</Label>

      {loadError ? (
        <div className="flex items-center justify-between gap-2 text-sm text-muted-foreground">
          <span>Couldn&apos;t read the stock. Changing stock needs internet.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      ) : !numbers ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Reading the latest stock…
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-x-8 gap-y-2">
            {tiles.map(([label, value]) => (
              <div key={label}>
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className="text-lg font-semibold tabular-nums">{value ?? "–"}</div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(["add", "remove"] as const).map((m) => (
              <Button
                key={m}
                type="button"
                size="sm"
                variant={mode === m ? "default" : "outline"}
                aria-pressed={mode === m}
                disabled={saving}
                onClick={() => {
                  setMode(m)
                  setMessage(null)
                }}
              >
                {m === "add" ? <Plus className="mr-1 h-3 w-3" /> : <Minus className="mr-1 h-3 w-3" />}
                {m === "add" ? "Add stock" : "Remove stock"}
              </Button>
            ))}
            <Input
              id="stock-change"
              className="w-28"
              inputMode="numeric"
              autoComplete="off"
              placeholder="How many"
              value={typed}
              disabled={saving}
              onChange={(e) => {
                setTyped(e.target.value)
                setMessage(null)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  void save()
                }
              }}
            />
          </div>

          {check.error && <p className="text-sm text-red-600">{check.error}</p>}

          {after && check.change && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-muted px-3 py-2 text-sm">
              <span className="tabular-nums">
                Godown: {numbers.available} → <strong>{after.available}</strong>
              </span>
              <Button type="button" size="sm" disabled={saving} onClick={() => void save()}>
                {saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                {check.change > 0 ? "Add" : "Remove"} {pieces(Math.abs(check.change))}
              </Button>
            </div>
          )}
        </>
      )}

      {message && (
        <p role="status" className={`text-sm ${message.ok ? "text-green-700" : "text-red-600"}`}>
          {message.text}
        </p>
      )}
    </div>
  )
}
