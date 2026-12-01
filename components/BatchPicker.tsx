"use client"

/**
 * The batch field of the Add / Edit Product dialogs: a button that opens a list with a search box on top.
 * Typing narrows the list to batches whose place or batch number contains what was typed (every word, any order,
 * capitals ignored), e.g. "nel 26" finds place "Nellore", batch "B-2026-11". "No Batch" and "New Batch" stay there.
 */
import { useMemo, useState } from "react"
import { Check, ChevronsUpDown, Plus, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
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
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const selected = batches.find((b) => b.id === value)
  const shown = useMemo(() => matchBatches(batches, query), [batches, query])

  const pick = (batchId: string) => {
    onChange(batchId)
    setOpen(false)
    setQuery("")
  }

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQuery("") }}>
      <PopoverTrigger asChild>
        <Button id={id} type="button" variant="outline" role="combobox" aria-expanded={open}
                className="w-full justify-between font-normal">
          <span className={selected ? "truncate" : "truncate text-muted-foreground"}>
            {selected ? `${selected.place} · ${selected.batchNumber}` : value ? "Unknown batch" : "Select a batch"}
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[260px] p-0" align="start">
        <div className="flex items-center border-b px-3">
          <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && shown.length === 1) {
                e.preventDefault()
                pick(shown[0].id)
              }
            }}
            placeholder="Type a place or batch number…"
            className="flex h-10 w-full bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-64 overflow-y-auto p-1">
          {!query && (
            <button type="button" onClick={() => pick("")}
                    className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent">
              <Check className={`mr-2 h-4 w-4 ${value ? "opacity-0" : "opacity-100"}`} />
              No Batch
            </button>
          )}
          {shown.map((b) => (
            <button key={b.id} type="button" onClick={() => pick(b.id)}
                    className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent">
              <Check className={`mr-2 h-4 w-4 shrink-0 ${b.id === value ? "opacity-100" : "opacity-0"}`} />
              <span className="flex flex-col">
                <span>{b.place}</span>
                <span className="text-xs text-muted-foreground">{b.batchNumber}</span>
              </span>
            </button>
          ))}
          {query && shown.length === 0 && (
            <div className="px-2 py-3 text-center text-sm text-muted-foreground">No batch matches “{query}”</div>
          )}
        </div>
        <div className="border-t p-1">
          <button type="button" onClick={() => { setOpen(false); setQuery(""); onNewBatch() }}
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent">
            <Plus className="mr-2 h-4 w-4" />
            New Batch
          </button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
