"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Loader2, Minus, Plus } from "lucide-react"
import { API_BASE } from "@/lib/api-base"
import { formatDisplayDateTime } from "@/app/utils/formatDate"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  checkStockChange,
  GODOWN,
  piecesAt,
  reasonLabel,
  REDUCE_REASONS,
  stepChange,
  type StockNumbers,
} from "@/lib/stock-change"

export type { StockNumbers }

const pieces = (n: number) => `${n} ${n === 1 ? "piece" : "pieces"}`
const signed = (n: number) => (n > 0 ? `+${n}` : n === 0 ? "" : String(n))

/**
 * Product edit screen: + and - for the godown, and - for each store that holds the product.
 * Presses add up and are saved once, with their own button. Only the change is sent (+3 / -2); the server applies it
 * to the stock at that moment, so a sale made while the screen is open is kept.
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
  /** What is entered but not saved, e.g. "+3" ("" when nothing is). */
  onUnsavedChange: (typed: string) => void
  onSavingChange: (saving: boolean) => void
}) {
  const [numbers, setNumbers] = useState<StockNumbers | null>(null)
  const [loadError, setLoadError] = useState(false)
  // One place at a time: starting on another place drops the number entered for the first.
  const [entry, setEntry] = useState({ place: GODOWN, typed: "" })
  const [reason, setReason] = useState("")
  const [confirming, setConfirming] = useState(false)
  const [saving, setSavingState] = useState(false)
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null)
  const savingRef = useRef(false)

  const enter = (place: string, typed: string) => {
    setEntry({ place, typed })
    onUnsavedChange(typed.trim())
    setConfirming(false)
    setMessage(null)
  }
  const clear = () => {
    setEntry({ place: GODOWN, typed: "" })
    onUnsavedChange("")
    setReason("")
    setConfirming(false)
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

  // Closing the edit screen forgets what was entered.
  useEffect(() => () => onUnsavedChange(""), [onUnsavedChange])

  const { change, error } = numbers ? checkStockChange(numbers, entry.place, entry.typed) : {}
  const store = numbers?.stores.find((s) => s.storeId === entry.place)
  const placeName = entry.place === GODOWN ? "Godown" : store?.name ?? "Store"
  const needsReason = !!change && change < 0
  const ready = !!change && (!needsReason || !!reason)

  const save = async () => {
    if (!change || !ready || savingRef.current) return
    setSaving(true)
    setMessage(null)
    try {
      const res = await fetch(`${API_BASE}/api/products/${encodeURIComponent(productId)}/stock/adjust`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          change,
          ...(needsReason ? { reason } : {}),
          ...(entry.place === GODOWN ? {} : { storeId: entry.place }),
        }),
      })
      const body = await res.json().catch(() => null)
      if (res.ok) {
        clear()
        setMessage({
          ok: true,
          text: change > 0 ? `Added ${pieces(change)} to the godown.` : `Reduced ${pieces(-change)} from ${placeName}.`,
        })
        if (body?.stock) {
          setNumbers(body.stock)
          onSaved(body.stock)
        } else await load()
        return
      }
      setConfirming(false)
      setMessage({ ok: false, text: body?.error || `Stock was not saved (HTTP ${res.status}).` })
      if (body?.stock) setNumbers(body.stock)
      else if (body?.unsure || res.status >= 500) {
        // It may have been saved: drop the number so it isn't counted twice, and read the real stock again.
        clear()
        await load()
      }
    } catch {
      clear()
      setMessage({ ok: false, text: "The connection dropped. Check the numbers before trying again." })
      await load()
    } finally {
      setSaving(false)
    }
  }

  // A plain function, not a component, so typing keeps the cursor in the box.
  const stepper = (place: string, label: string, disabled = false) => {
    if (!numbers) return null
    const typed = entry.place === place ? entry.typed : ""
    const atLeast = stepChange(numbers, place, typed, -1) === (checkStockChange(numbers, place, typed).change ?? 0)
    return (
      <div className="flex shrink-0 items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={`Reduce ${label}`}
          disabled={saving || disabled || atLeast}
          onClick={() => enter(place, signed(stepChange(numbers, place, typed, -1)))}
        >
          <Minus className="h-4 w-4" />
        </Button>
        <Input
          className="w-16 text-center tabular-nums"
          inputMode="numeric"
          autoComplete="off"
          placeholder="0"
          aria-label={`Change for ${label}`}
          value={typed}
          disabled={saving || disabled}
          onChange={(e) => {
            // In a store row a plain 2 means "reduce 2": stores only go down here.
            const text = e.target.value
            enter(place, place !== GODOWN && /^\d+$/.test(text) && Number(text) > 0 ? `-${text}` : text)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault()
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="icon"
          aria-label={place === GODOWN ? "Add to Godown" : `Undo one for ${label}`}
          disabled={saving || disabled || (place !== GODOWN && !typed)}
          onClick={() => enter(place, signed(stepChange(numbers, place, typed, 1)))}
        >
          <Plus className="h-4 w-4" />
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-3 rounded-md border p-3" data-testid="stock-adjust">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-sm font-medium">Stock</span>
        {numbers && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {numbers.stock} unsold{sold != null && ` · ${sold} sold`}
          </span>
        )}
      </div>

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
          <div className="flex items-center justify-between gap-3">
            <div className="text-sm">
              Godown <strong className="ml-2 text-lg tabular-nums">{numbers.available}</strong>
            </div>
            {stepper(GODOWN, "Godown")}
          </div>

          {numbers.onTheWay > 0 && (
            <p className="text-sm text-muted-foreground">
              On the way to stores <strong className="ml-1 tabular-nums">{numbers.onTheWay}</strong>
              <span className="block text-xs">Not free to reduce. Change or delete the order first.</span>
            </p>
          )}

          {numbers.stores.length > 0 && (
            <div className="space-y-2 border-t pt-3">
              <p className="text-xs text-muted-foreground">
                In stores. Reduce here only if the piece is really gone. If it is coming back to you, the store should use
                Return to Admin.
              </p>
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {numbers.stores.map((s) => (
                  <div key={s.storeId} className="flex items-center justify-between gap-3">
                    <div className="min-w-0 text-sm">
                      <span className="break-words">{s.name}</span>
                      <strong className="ml-2 tabular-nums">{s.quantity}</strong>
                      {s.counting && <span className="block text-xs text-amber-700">Being counted in an audit</span>}
                    </div>
                    {stepper(s.storeId, s.name, s.counting)}
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <p className="text-sm text-red-600">{error}</p>}

          {!!change && (
            <div className="space-y-3 rounded bg-muted p-3 text-sm">
              <div className="tabular-nums">
                {placeName}: {piecesAt(numbers, entry.place)} → <strong>{piecesAt(numbers, entry.place) + change}</strong>
              </div>
              {needsReason && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Why?">
                  <span>Why?</span>
                  {REDUCE_REASONS.map((r) => (
                    <Button
                      key={r.value}
                      type="button"
                      size="sm"
                      variant={reason === r.value ? "default" : "outline"}
                      aria-pressed={reason === r.value}
                      disabled={saving}
                      onClick={() => setReason(r.value)}
                    >
                      {r.label}
                    </Button>
                  ))}
                </div>
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                {confirming && (
                  <span className="mr-auto font-medium">
                    Reduce {pieces(-change)} from {placeName}?
                  </span>
                )}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={saving}
                  onClick={() => (confirming ? setConfirming(false) : clear())}
                >
                  {confirming ? "No" : "Clear"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={saving || !ready}
                  // Taking pieces off a shop asks once more; the godown doesn't.
                  onClick={() => (entry.place !== GODOWN && !confirming ? setConfirming(true) : void save())}
                >
                  {saving && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}
                  {confirming ? "Yes, reduce" : "Save stock"}
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {message && (
        <p role="status" className={`text-sm ${message.ok ? "text-green-700" : "text-red-600"}`}>
          {message.text}
        </p>
      )}

      {numbers && (numbers.history === null || numbers.history.length > 0) && (
        <div className="border-t pt-3 text-xs text-muted-foreground">
          <p className="mb-1 font-medium">Last changes</p>
          {numbers.history === null ? (
            <p>Couldn&apos;t read the history.</p>
          ) : (
            numbers.history.map((h) => (
              <p key={h.id} className="tabular-nums">
                <strong className="text-foreground">{signed(h.change)}</strong> {h.place} · {reasonLabel(h.reason)} ·{" "}
                {h.by || "?"} · {formatDisplayDateTime(h.at)}
                {h.unsure && <span className="text-amber-700"> · may not have saved</span>}
              </p>
            ))
          )}
        </div>
      )}
    </div>
  )
}
