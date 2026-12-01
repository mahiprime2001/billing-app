"use client"

/**
 * The batch field of the Add / Edit Product dialogs. It looks like the old "Select a batch" box; click it and the
 * box itself becomes empty to type in, with the full batch list dropping down right below it. Typing narrows the
 * list to batches whose place OR batch code contains what was typed (every word, any order, capitals ignored).
 * Click a batch (or Enter on the only match) to fill the box; Escape or clicking elsewhere closes the list.
 * "No Batch" and "+ New Batch" stay in the list, as before.
 */
import { useMemo, useRef, useState } from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"
import { Check, ChevronDown, Plus } from "lucide-react"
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
  const boxRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const selected = batches.find((b) => b.id === value)
  const shown = useMemo(() => matchBatches(batches, query), [batches, query])

  const openList = () => {
    if (!open) {
      setQuery("")
      setOpen(true)
    }
  }
  const close = () => {
    setOpen(false)
    setQuery("")
    inputRef.current?.blur()
  }
  const pick = (batchId: string) => {
    onChange(batchId)
    close()
  }

  return (
    <PopoverPrimitive.Root open={open} onOpenChange={(o) => (o ? openList() : close())}>
      <PopoverPrimitive.Anchor asChild>
        <div
          ref={boxRef}
          onClick={() => {
            openList()
            inputRef.current?.focus()
          }}
          className={`flex h-10 w-full cursor-text items-center rounded-md border border-input bg-background px-3 text-sm
                      ring-offset-background ${open ? "ring-2 ring-ring ring-offset-2" : ""}`}
        >
          <input
            ref={inputRef}
            id={id}
            value={open ? query : selected ? `${selected.place} · ${selected.batchNumber}` : ""}
            placeholder={open ? "" : value ? "Unknown batch" : "Select a batch"}
            readOnly={!open}
            onFocus={openList}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault() // never submit the product form from here
                if (open && shown.length === 1) pick(shown[0].id)
                else openList()
              } else if (e.key === "Escape" && open) {
                e.preventDefault()
                e.stopPropagation() // close the list, not the whole dialog
                close()
              }
            }}
            autoComplete="off"
            className="h-full w-full cursor-text bg-transparent outline-none placeholder:text-muted-foreground"
          />
          <ChevronDown className={`ml-2 h-4 w-4 shrink-0 opacity-50 transition-transform ${open ? "rotate-180" : ""}`} />
        </div>
      </PopoverPrimitive.Anchor>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()} // keep typing in the box
          onInteractOutside={(e) => {
            if (boxRef.current?.contains(e.target as Node)) e.preventDefault() // a click in the box is not "outside"
          }}
          className="z-50 w-[var(--radix-popover-trigger-width)] min-w-[240px] rounded-md border bg-popover p-1
                     text-popover-foreground shadow-md"
          style={{ width: boxRef.current?.offsetWidth }}
        >
          <div className="max-h-64 overflow-y-auto">
            {!query && (
              <button type="button" onClick={() => pick("")}
                      className="flex w-full items-center rounded-sm py-1.5 pl-8 pr-2 text-left text-sm hover:bg-accent relative">
                {!value && <Check className="absolute left-2 h-4 w-4" />}
                No Batch
              </button>
            )}
            {shown.map((b) => (
              <button key={b.id} type="button" onClick={() => pick(b.id)}
                      className="relative flex w-full items-center rounded-sm py-1.5 pl-8 pr-2 text-left text-sm hover:bg-accent">
                {b.id === value && <Check className="absolute left-2 h-4 w-4" />}
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{b.place}</span>
                  <span className="truncate text-xs text-muted-foreground">{b.batchNumber}</span>
                </span>
              </button>
            ))}
            {query && shown.length === 0 && (
              <div className="px-2 py-3 text-center text-sm text-muted-foreground">No batch matches “{query}”</div>
            )}
          </div>
          <div className="my-1 h-px bg-border" />
          <button type="button" onClick={() => { close(); onNewBatch() }}
                  className="flex w-full items-center rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent">
            <Plus className="mr-2 h-4 w-4" />
            New Batch
          </button>
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
