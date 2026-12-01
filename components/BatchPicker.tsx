"use client"

/**
 * The batch field of the Add / Edit Product dialogs, laid out in the dialog itself (nothing to open first):
 *   an empty text box, and right below it the list of batches.
 * Typing narrows the list to batches whose place OR batch code contains what was typed (every word, any order,
 * capitals ignored). Click a batch to choose it; the chosen one is highlighted and shown above the box.
 * "No batch" and "New Batch" are at the top of the list.
 */
import { useMemo, useState } from "react"
import { Check, Plus, X } from "lucide-react"
import type { Batch } from "@/lib/types"
import { matchBatches } from "@/lib/batch-search"

interface Props {
  id?: string
  batches: Batch[]
  value: string // "" = no batch
  onChange: (batchId: string) => void
  onNewBatch: () => void
}

export function BatchPicker({ id, batches, value, onChange, onNewBatch }: Props) {
  const [query, setQuery] = useState("")
  const selected = batches.find((b) => b.id === value)
  const shown = useMemo(() => matchBatches(batches, query), [batches, query])

  return (
    <div className="space-y-2">
      {selected ? (
        <div className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50 px-3 py-1.5 text-sm">
          <span className="truncate">
            <span className="font-medium">{selected.place}</span>
            <span className="text-muted-foreground"> · {selected.batchNumber}</span>
          </span>
          <button type="button" onClick={() => onChange("")} title="Remove the batch"
                  className="ml-2 rounded p-0.5 text-muted-foreground hover:bg-blue-100 hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : (
        <div className="text-xs text-muted-foreground">No batch chosen</div>
      )}

      <input
        id={id}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault() // never submit the product form from here
            if (shown.length === 1) onChange(shown[0].id)
          }
        }}
        autoComplete="off"
        className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background
                   focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      />

      <div className="max-h-48 overflow-y-auto rounded-md border">
        {!query && (
          <div className="flex border-b">
            <button type="button" onClick={() => onChange("")}
                    className={`flex flex-1 items-center px-3 py-1.5 text-left text-sm hover:bg-accent ${!value ? "bg-accent" : ""}`}>
              <Check className={`mr-2 h-4 w-4 ${value ? "opacity-0" : "opacity-100"}`} />
              No batch
            </button>
            <button type="button" onClick={onNewBatch}
                    className="flex items-center border-l px-3 py-1.5 text-sm text-blue-700 hover:bg-accent">
              <Plus className="mr-1 h-4 w-4" />
              New Batch
            </button>
          </div>
        )}
        {shown.map((b) => (
          <button key={b.id} type="button" onClick={() => onChange(b.id)}
                  className={`flex w-full items-center px-3 py-1.5 text-left text-sm hover:bg-accent ${b.id === value ? "bg-blue-50" : ""}`}>
            <Check className={`mr-2 h-4 w-4 shrink-0 text-blue-600 ${b.id === value ? "opacity-100" : "opacity-0"}`} />
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{b.place}</span>
              <span className="truncate text-xs text-muted-foreground">{b.batchNumber}</span>
            </span>
          </button>
        ))}
        {query && shown.length === 0 && (
          <div className="px-3 py-3 text-center text-sm text-muted-foreground">
            No batch matches “{query}”.{" "}
            <button type="button" onClick={onNewBatch} className="text-blue-700 underline">New Batch</button>
          </div>
        )}
      </div>
    </div>
  )
}
