"use client"

import { API_BASE } from "@/lib/api-base"
import { loadSharedProducts, sharedProducts } from "@/lib/products-store"
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { formatDisplayDate, formatDisplayDateTime } from '@/app/utils/formatDate'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Search, Package, Plus, Minus, X, CheckCircle2, AlertTriangle, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { loadDraft, saveDraft, deleteDraft } from "@/lib/order-drafts"

const API = API_BASE

export type AssignedProduct = {
  id: string // Changed to be a required string to match backend Product type
  barcode: string
  name: string
  price: number
  sellingprice: number
  stock?: number
  batchNumber?: string
  batch_number?: string
  batch?: string
  availableStock?: number // Available stock for assignment (global - total allocated)
  currentStoreStock?: number // Current stock assigned to this store
  totalAllocated?: number // Total allocated across all stores
  globalStock?: number // Global stock from products table
}

type Props = {
  storeId: string
  storeName?: string
  trigger: React.ReactNode
  onAssign: (storeId: string, products: AssignedProduct[]) => Promise<void> | void
}

type PendingDraftOrder = {
  id: string
  storeId: string
  storeName?: string
  status: "pending"
  createdAt: string
  updatedAt: string
  items: {
    productId: string
    quantity: number
  }[]
}

type AssignmentAutosave = {
  selected: Record<string, boolean>
  quantityMap: Record<string, number>
  scanOrder?: string[]
  activeDraftId?: string
  updatedAt: string
}

const toWholeStock = (value: unknown): number => {
  const num = Number(value)
  if (!Number.isFinite(num)) return 0
  return Math.max(0, Math.trunc(num))
}

// Products store multiple barcodes comma-separated in `barcode` and/or `barcodes`.
// Return every barcode lowercased for scan/search matching.
const getBarcodeList = (product: any): string[] => {
  const collect = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean)
    if (typeof value === "string") return value.split(",").map((v) => v.trim().toLowerCase()).filter(Boolean)
    return []
  }
  const set = new Set<string>([...collect(product?.barcode), ...collect(product?.barcodes)])
  return Array.from(set)
}

const matchesProductTerm = (product: any, termLower: string): boolean => {
  if (!termLower) return false
  const id = String(product?.id || "").toLowerCase()
  if (id === termLower) return true
  const codes = getBarcodeList(product)
  return codes.includes(termLower)
}

const normalizeProductStocks = (product: AssignedProduct): AssignedProduct => ({
  ...product,
  stock: toWholeStock(product.stock),
  availableStock: toWholeStock(product.availableStock),
  currentStoreStock: toWholeStock(product.currentStoreStock),
  totalAllocated: toWholeStock(product.totalAllocated),
  globalStock: toWholeStock(product.globalStock),
})

const getProductBatch = (product: AssignedProduct) => {
  if (typeof product.batchNumber === "string" && product.batchNumber.trim() !== "") {
    return product.batchNumber
  }
  if (typeof product.batch_number === "string" && product.batch_number.trim() !== "") {
    return product.batch_number
  }
  if (typeof product.batch === "string" && product.batch.trim() !== "") {
    return product.batch
  }
  if (product.batch && typeof product.batch === "object") {
    const batchObj = product.batch as any
    if (typeof batchObj.batchNumber === "string" && batchObj.batchNumber.trim() !== "") {
      return batchObj.batchNumber
    }
    if (typeof batchObj.batch_number === "string" && batchObj.batch_number.trim() !== "") {
      return batchObj.batch_number
    }
    if (typeof batchObj.batch === "string" && batchObj.batch.trim() !== "") {
      return batchObj.batch
    }
  }
  return "-"
}

export default function ProductAssignmentDialog({ storeId, storeName, trigger, onAssign }: Props) {
  const [open, setOpen] = useState(false)
  const [products, setProducts] = useState<AssignedProduct[]>([])
  const [allProducts, setAllProducts] = useState<AssignedProduct[]>([])
  const [selected, setSelected] = useState<Record<string, boolean>>({})
  const [quantityMap, setQuantityMap] = useState<Record<string, number>>({})
  const [scanOrder, setScanOrder] = useState<string[]>([])
  const [loading, setLoading] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [search, setSearch] = useState('')
  const [pendingOrders, setPendingOrders] = useState<PendingDraftOrder[]>([])
  const [activeDraftId, setActiveDraftId] = useState<string>("")
  const selectedListRef = useRef<HTMLDivElement>(null)
  // Kept in the app's SQLite file (tablet: local storage), see lib/order-drafts.ts. The old localStorage keys are
  // taken over once so nothing saved before this change is lost.
  const storageKey = `store-assignment-pending-orders:${storeId}`
  const autosaveKey = `store-assignment-autosave:${storeId}`
  const pendingDraftKey = `assign-pending:${storeId}`
  const autosaveDraftKey = `assign-autosave:${storeId}`
  // Saving the work in progress starts only after it has been loaded back, so an empty dialog never overwrites it.
  const autosaveLoadedRef = useRef(false)
  const autosaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearAutosave = () => {
    if (autosaveTimerRef.current) {
      clearTimeout(autosaveTimerRef.current)
      autosaveTimerRef.current = null
    }
    void deleteDraft(autosaveDraftKey)
  }

  useEffect(() => {
    if (open) {
      autosaveLoadedRef.current = false
      fetchProducts()
      void readPendingOrders().then(setPendingOrders)
    } else {
      autosaveLoadedRef.current = false
      setSelected({})
      setQuantityMap({})
      setScanOrder([])
      setSearch('')
      setActiveDraftId("")
    }
  }, [open])

  const readPendingOrders = async (): Promise<PendingDraftOrder[]> => {
    const parsed = await loadDraft<PendingDraftOrder[]>(pendingDraftKey, storageKey)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((row: PendingDraftOrder) => row?.status === "pending")
  }

  const persistPendingOrders = (orders: PendingDraftOrder[]) => {
    setPendingOrders(orders)
    void saveDraft(pendingDraftKey, orders)
  }

  const applyAutosave = async (productList: AssignedProduct[]) => {
    try {
      const parsed = await loadDraft<AssignmentAutosave>(autosaveDraftKey, autosaveKey)
      if (!parsed || typeof parsed !== "object") return

      const ids = new Set(productList.map((p) => p.id || p.barcode))
      const nextSelected: Record<string, boolean> = {}
      const nextQuantityMap: Record<string, number> = {}

      Object.entries(parsed.selected || {}).forEach(([id, isSelected]) => {
        if (isSelected && ids.has(id)) {
          nextSelected[id] = true
        }
      })

      Object.entries(parsed.quantityMap || {}).forEach(([id, qty]) => {
        if (ids.has(id)) {
          nextQuantityMap[id] = Number(qty) || 0
        }
      })

      setSelected(nextSelected)
      setQuantityMap(nextQuantityMap)
      const order = Array.isArray(parsed.scanOrder) ? parsed.scanOrder.filter((k) => nextSelected[k]) : []
      setScanOrder([...order, ...Object.keys(nextSelected).filter((k) => !order.includes(k))])
      if (typeof parsed.activeDraftId === "string") setActiveDraftId(parsed.activeDraftId)
    } catch {
      // Ignore malformed cache payload
    } finally {
      autosaveLoadedRef.current = true
    }
  }

  const handleClearAll = () => {
    setSelected({})
    setQuantityMap({})
    setScanOrder([])
    setSearch('')
    setActiveDraftId("")
    persistPendingOrders([])
    clearAutosave()
  }

  useEffect(() => {
    if (!open || !autosaveLoadedRef.current) return
    const payload: AssignmentAutosave = {
      selected,
      quantityMap,
      scanOrder,
      activeDraftId,
      updatedAt: new Date().toISOString(),
    }
    if (autosaveTimerRef.current) clearTimeout(autosaveTimerRef.current)
    autosaveTimerRef.current = setTimeout(() => {
      autosaveTimerRef.current = null
      void saveDraft(autosaveDraftKey, payload)
    }, 300)
  }, [open, selected, quantityMap, scanOrder, activeDraftId, autosaveDraftKey])

  const buildAssignmentsFromSelection = () => {
    const selectedProducts = products.filter(p => selected[p.id || p.barcode])
    const assignments: { productId: string; quantity: number }[] = []
    selectedProducts.forEach((p) => {
      const key = p.id || p.barcode
      assignments.push({
        productId: p.id,
        quantity: Number(quantityMap[key] || 0),
      })
    })
    return assignments
  }

  const applyDraft = (draftId: string) => {
    if (!draftId) return
    const draft = pendingOrders.find((d) => d.id === draftId)
    if (!draft) return

    const nextSelected: Record<string, boolean> = {}
    const nextQuantityMap: Record<string, number> = {}
    let missingCount = 0

    draft.items.forEach((item) => {
      const product = products.find((p) => p.id === item.productId)
      if (!product) {
        missingCount += 1
        return
      }
      const key = product.id || product.barcode
      const available = Number(product.availableStock || 0)
      if (available <= 0) {
        missingCount += 1
        return
      }
      nextSelected[key] = true
      nextQuantityMap[key] = Math.max(0, Math.min(available, Number(item.quantity || 0)))
    })

    setSelected(nextSelected)
    setQuantityMap(nextQuantityMap)
    setScanOrder(Object.keys(nextSelected).filter((k) => nextSelected[k]))
    setActiveDraftId(draftId)

    if (missingCount > 0) {
      alert(`Loaded draft with ${missingCount} item(s) skipped because they are unavailable now.`)
    }
  }

  const handleSaveDraft = () => {
    const assignments = buildAssignmentsFromSelection().filter((a) => a.quantity > 0)
    if (assignments.length === 0) {
      alert("Select at least one product with quantity > 0 to save")
      return
    }

    const now = new Date().toISOString()
    const draftId = activeDraftId || `draft-${Date.now()}`
    const nextDraft: PendingDraftOrder = {
      id: draftId,
      storeId,
      storeName,
      status: "pending",
      createdAt: activeDraftId ? (pendingOrders.find((d) => d.id === activeDraftId)?.createdAt || now) : now,
      updatedAt: now,
      items: assignments,
    }

    const nextOrders = pendingOrders.some((d) => d.id === draftId)
      ? pendingOrders.map((d) => (d.id === draftId ? nextDraft : d))
      : [nextDraft, ...pendingOrders]
    persistPendingOrders(nextOrders)
    setActiveDraftId(draftId)
    alert(`Saved order to tray (${assignments.length} item(s))`)
  }

  const fetchProducts = async (): Promise<AssignedProduct[]> => {
    setLoading(true)
    try {
      const res = await fetch(`${API}/api/stores/${storeId}/available-products`)
      if (res.ok) {
        const data = await res.json()
        const availableOnly = (Array.isArray(data) ? data : []).map((p) => normalizeProductStocks(p as AssignedProduct))
        setProducts(availableOnly)
        await applyAutosave(availableOnly)

        // Only to tell "all its stock is already assigned" from "not in the database" on a scan, so the
        // app's shared products list (lib/products-store.ts) is enough -- no second catalog download.
        try {
          const catalog = await loadSharedProducts().catch(() => sharedProducts() ?? [])
          setAllProducts(catalog.map((p) => normalizeProductStocks(p as unknown as AssignedProduct)))
        } catch {
          setAllProducts([])
        }

        return availableOnly
      }
    } catch (e) {
      console.error('Failed to fetch products:', e)
    } finally {
      setLoading(false)
    }
    return []
  }

  const toggleProduct = (id: string) => {
    setSelected(prev => {
      const newSelected = { ...prev, [id]: !prev[id] }

      if (newSelected[id]) {
        // Selecting: add to end of scan order (remove duplicate first)
        setScanOrder(prevOrder => [...prevOrder.filter(k => k !== id), id])
        // Initialize quantity to 1 when selecting
        if (!quantityMap[id]) {
          const product = products.find(p => (p.id || p.barcode) === id)
          if (product && (product.stock || 0) > 0) {
            setQuantityMap(prevQty => ({ ...prevQty, [id]: 1 }))
          }
        }
      } else {
        // Deselecting: remove from scan order
        setScanOrder(prevOrder => prevOrder.filter(k => k !== id))
      }

      return newSelected
    })
  }

  const getProductStock = (productId: string): number => {
    const product = products.find(p => (p.id || p.barcode) === productId)
    return product?.availableStock || 0
  }

  const updateQuantity = (id: string, delta: number) => {
    const availableStock = getProductStock(id)
    setQuantityMap(prev => {
      const current = prev[id] || 0
      const newVal = Math.max(0, Math.min(availableStock, current + delta))
      console.log(`Updating ${id}: ${current} → ${newVal}`)
      return { ...prev, [id]: newVal }
    })
  }

  const setQuantity = (id: string, val: number) => {
    const availableStock = getProductStock(id)
    const clampedVal = Math.max(0, Math.min(availableStock, val))
    console.log(`Setting ${id}: Input=${val}, Clamped=${clampedVal}, Available=${availableStock}`)
    setQuantityMap(prev => ({ ...prev, [id]: clampedVal }))
    
    if (val > availableStock) {
      setTimeout(() => {
        alert(`⚠️ Cannot exceed available stock (${availableStock} units)`)
      }, 100)
    }
  }

  const handleAssign = async () => {
const selectedProducts = products.filter(p => selected[p.id || p.barcode]);

    if (selectedProducts.length === 0) {
      alert('Please select at least one product');
      return;
    }

    const assignments = buildAssignmentsFromSelection();

    const hasZeroQuantity = assignments.some(a => a.quantity === 0);

    if (hasZeroQuantity) {
      if (!confirm('⚠️ Some products have 0 quantity. Continue anyway?')) {
        return;
      }
    }

    setAssigning(true);
    const successfulAssignments: AssignedProduct[] = [];
    const failedAssignments: { productId: string; error: string }[] = [];

    try {
      // Use the new dedicated assignment API
      const res = await fetch(`${API}/api/stores/${storeId}/assign-products`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          products: assignments // Send all assignments in one go
        }),
      });

      if (!res.ok) {
        let errorMsg = res.statusText;
        try {
          const err = await res.json();
          errorMsg = err.message || err.error || errorMsg;
        } catch {}
        alert(`❌ Failed to assign products: ${errorMsg}`);
        // Log individual failures if the backend provided them in a structured way
        // For simplicity, we assume the backend will return a general error or specific if implemented.
      } else {
        let orderMsg = "";
        try {
          const okPayload = await res.json();
          if (okPayload?.orderId) {
            orderMsg = `\nOrder ID: ${okPayload.orderId}`;
          }
        } catch {}
        alert(`✅ Created and sent order with ${assignments.length} product(s) to ${storeName || storeId}${orderMsg}`);
        // Assuming all sent assignments were successful if the overall API call was OK.
        // In a real-world scenario, the backend might return which ones succeeded/failed.
        successfulAssignments.push(...selectedProducts);

        if (activeDraftId) {
          const remainingDrafts = pendingOrders.filter((d) => d.id !== activeDraftId)
          persistPendingOrders(remainingDrafts)
          setActiveDraftId("")
        }
        clearAutosave()
      }
      
      if (onAssign) {
        await Promise.resolve(onAssign(storeId, successfulAssignments));
      }
      
      setOpen(false);
      setSelected({});
      setQuantityMap({});
      setScanOrder([]);
      setSearch('');
      
      setTimeout(() => fetchProducts(), 500);
      
    } catch (e) {
      console.error('❌ Assign error (general):', e);
      alert('❌ An error occurred during the assignment process');
    } finally {
      setAssigning(false);
    }
  }

  const normalizeStockValue = (value: unknown): number => {
    return toWholeStock(value)
  }

  const formatStock = (value: unknown): string => {
    return String(normalizeStockValue(value))
  }

  const filteredProducts = useMemo(() => {
    const searchTerm = search.toLowerCase()
    const recencyMap = new Map(scanOrder.map((key, index) => [key, index]))

    const list = products.filter((p) => {
      const available = normalizeStockValue(p.availableStock)
      const assigned = normalizeStockValue(p.currentStoreStock)
      const visible = available > 0 || assigned > 0
      if (!visible) return false
      if (!searchTerm) return true
      const name = p.name?.toLowerCase() || ""
      const batch = getProductBatch(p).toLowerCase()
      const codes = getBarcodeList(p)
      return (
        name.includes(searchTerm) ||
        batch.includes(searchTerm) ||
        codes.some((code) => code.includes(searchTerm))
      )
    })

    list.sort((a, b) => {
      const aKey = a.id || a.barcode
      const bKey = b.id || b.barcode
      const aSelected = Boolean(selected[aKey])
      const bSelected = Boolean(selected[bKey])

      if (aSelected !== bSelected) return aSelected ? -1 : 1

      if (aSelected && bSelected) {
        const aRecency = recencyMap.get(aKey) ?? -1
        const bRecency = recencyMap.get(bKey) ?? -1
        if (aRecency !== bRecency) return bRecency - aRecency
      }

      return (a.name || "").localeCompare(b.name || "")
    })

    return list
  }, [products, search, scanOrder, selected])

  const filteredProductKeys = filteredProducts.map((p) => p.id || p.barcode)
  const areAllFilteredSelected = filteredProductKeys.length > 0 && filteredProductKeys.every((key) => Boolean(selected[key]))

  const handleToggleSelectAll = () => {
    if (filteredProductKeys.length === 0) return

    if (areAllFilteredSelected) {
      setSelected((prev) => {
        const next = { ...prev }
        filteredProductKeys.forEach((key) => {
          delete next[key]
        })
        return next
      })
      setQuantityMap((prev) => {
        const next = { ...prev }
        filteredProductKeys.forEach((key) => {
          delete next[key]
        })
        return next
      })
      setScanOrder((prev) => prev.filter((key) => !filteredProductKeys.includes(key)))
      return
    }

    setSelected((prev) => {
      const next = { ...prev }
      filteredProductKeys.forEach((key) => {
        const product = products.find((p) => (p.id || p.barcode) === key)
        if (product && (product.availableStock || 0) > 0) {
          next[key] = true
        }
      })
      return next
    })

    setQuantityMap((prev) => {
      const next = { ...prev }
      filteredProductKeys.forEach((key) => {
        const product = products.find((p) => (p.id || p.barcode) === key)
        const available = normalizeStockValue(product?.availableStock)
        if (available > 0) {
          next[key] = available
        }
      })
      return next
    })

    setScanOrder((prev) => {
      const next = prev.filter((key) => !filteredProductKeys.includes(key))
      filteredProductKeys.forEach((key) => next.push(key))
      return next
    })
  }

  // Scroll selected list to top when a new product is scanned
  useEffect(() => {
    if (selectedListRef.current) {
      selectedListRef.current.scrollTop = 0
    }
  }, [scanOrder])

  const selectedCount = Object.values(selected).filter(Boolean).length
  // Last scanned on top: reverse scan order, then map to products
  const selectedProductsList = [...scanOrder]
    .reverse()
    .map(key => products.find(p => (p.id || p.barcode) === key))
    .filter(Boolean) as AssignedProduct[]
  const totalSelectedStock = selectedProductsList.reduce((sum, p) => {
    const key = p.id || p.barcode
    return sum + toWholeStock(quantityMap[key])
  }, 0)

  const handleBarcodeEnter = () => {
    const term = search.trim().toLowerCase()
    if (!term) return

    // Clear the input on every scan/enter (term is already captured above) so the
    // field resets whether the product is added or the scan errors out. This keeps
    // the next scan from being appended to a failed one.
    setSearch("")

    const exactAvailable = products.find((p) => matchesProductTerm(p, term))
    const exactInDatabase = allProducts.find((p) => matchesProductTerm(p, term))

    const candidate =
      exactAvailable ||
      (filteredProducts.length === 1 ? filteredProducts[0] : undefined) ||
      undefined

    if (!candidate) {
      if (exactInDatabase) {
        alert("All the stock is already assigned for this product")
      } else {
        alert("Product is not in the database")
      }
      return
    }

    const key = candidate.id || candidate.barcode
    const availableStock = normalizeStockValue(candidate.availableStock)
    if (availableStock <= 0) {
      alert("All the stock is already assigned for this product")
      return
    }

    setSelected((prev) => ({ ...prev, [key]: true }))
    setScanOrder((prev) => [...prev.filter(k => k !== key), key])
    setQuantityMap((prev) => {
      const current = prev[key] || 0
      const next = Math.min(availableStock, Math.max(1, current + 1))
      return { ...prev, [key]: next }
    })
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-w-[1600px] w-[95vw] h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-xl">
            <Package className="h-5 w-5" />
            Create Store Order for {storeName || storeId}
          </DialogTitle>
          <DialogDescription>
            Select products, save to tray if needed, then create/send the order when ready
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-hidden flex gap-6 min-w-0">
          {/* Left Side - Product List */}
          <div className="flex-1 min-w-0 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by name or barcode..."
                  value={search}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearch(e.target.value)}
                  onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      handleBarcodeEnter()
                    }
                  }}
                  className="pl-9"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-sm text-muted-foreground">
                <Checkbox
                  checked={areAllFilteredSelected}
                  onCheckedChange={handleToggleSelectAll}
                />
                Select all
              </label>
            </div>

            <div className="flex-1 border rounded-xl overflow-hidden bg-muted/10 min-h-0">
              <div className="max-h-[calc(85vh-260px)] overflow-auto">
                <Table className="min-w-[900px]">
                  <TableHeader className="sticky top-0 bg-muted/40 z-10">
                    <TableRow>
                      <TableHead className="w-12">#</TableHead>
                      <TableHead>Barcode</TableHead>
                      <TableHead>Product</TableHead>
                      <TableHead>Batch</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead className="text-center">Available</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-12">
                          <Loader2 className="h-6 w-6 animate-spin mx-auto text-muted-foreground" />
                        </TableCell>
                      </TableRow>
                    ) : filteredProducts.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                          No products found
                        </TableCell>
                      </TableRow>
                    ) : (
                      filteredProducts.map((p) => {
                        const key = p.id || p.barcode
                        const isSelected = selected[key]
                        const hasStock = (p.availableStock || 0) > 0
                        
                        return (
                          <TableRow
                            key={key}
                            onClick={() => hasStock && toggleProduct(key)}
                            className={cn(
                              "transition-colors",
                              hasStock && "cursor-pointer",
                              !hasStock && "opacity-50 cursor-not-allowed",
                              isSelected && "bg-primary/5 hover:bg-primary/10"
                            )}
                          >
                            <TableCell>
                              <div className={cn(
                                "w-5 h-5 rounded border-2 flex items-center justify-center transition-all",
                                isSelected 
                                  ? "bg-primary border-primary scale-110" 
                                  : hasStock 
                                    ? "border-muted-foreground/30 hover:border-primary/50"
                                    : "border-muted-foreground/10"
                              )}>
                                {isSelected && <CheckCircle2 className="h-3 w-3 text-primary-foreground" />}
                              </div>
                            </TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{p.barcode}</TableCell>
                            <TableCell className="font-medium">{p.name}</TableCell>
                            <TableCell className="font-mono text-xs text-muted-foreground">{getProductBatch(p)}</TableCell>
                            <TableCell className="text-right font-semibold">
                              ₹{Number((p as any).sellingprice ?? (p as any).sellingPrice ?? (p as any).selling_price ?? p.price ?? 0).toFixed(2)}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge variant={p.availableStock === 0 ? "destructive" : "outline"}>
                                {formatStock(p.availableStock)}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        )
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="text-xs text-muted-foreground flex items-center justify-between">
              <span>{filteredProducts.length} product(s) available</span>
              <span className="font-medium">{selectedCount} selected</span>
            </div>
          </div>

          {/* Right Side - Selected Products */}
          <div className="w-96 shrink-0 border rounded-xl p-5 flex flex-col gap-4 bg-muted/20 min-h-0">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold">Selected Products</div>
                {selectedCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={handleClearAll}
                  >
                    Clear All
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="text-sm">{selectedCount} selected</Badge>
                <Badge variant="outline" className="text-sm">Total Stock: {formatStock(totalSelectedStock)}</Badge>
              </div>
            </div>

            {pendingOrders.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">Pending Orders (Tray)</div>
                <Select
                  value={activeDraftId}
                  onValueChange={(value) => {
                    setActiveDraftId(value)
                    applyDraft(value)
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Load pending order" />
                  </SelectTrigger>
                  <SelectContent>
                    {pendingOrders.map((draft) => (
                      <SelectItem key={draft.id} value={draft.id}>
                        {formatDisplayDateTime(draft.updatedAt)} • {draft.items.length} item(s)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {selectedProductsList.length === 0 ? (
              <div className="flex-1 flex items-center justify-center text-center text-muted-foreground">
                <div className="space-y-3">
                  <Package className="h-16 w-16 mx-auto opacity-10" />
                  <div>
                    <p className="font-medium">No products selected</p>
                    <p className="text-xs mt-1">Click on products to select them</p>
                  </div>
                </div>
              </div>
            ) : (
              <div ref={selectedListRef} className="flex-1 max-h-[calc(85vh-320px)] overflow-auto space-y-3 pr-1">
                {selectedProductsList.map(p => {
                  const key = p.id || p.barcode
                  const qty = quantityMap[key] || 0
                  const availableStock = normalizeStockValue(p.availableStock)
                  const currentStoreStock = normalizeStockValue(p.currentStoreStock)
                  const isOverStock = qty > availableStock
                  
                  return (
                    <div key={key} className="bg-background border rounded-xl p-4 space-y-3 shadow-sm">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex-1 min-w-0">
                          <div className="font-medium truncate">{p.name}</div>
                          <div className="text-xs text-muted-foreground font-mono mt-0.5">{p.barcode}</div>
                          <div className="text-xs text-muted-foreground mt-1 space-y-0.5">
                            <div>
                              Batch: <span className="font-semibold">{getProductBatch(p)}</span>
                            </div>
                            <div>
                              Available: <span className="font-semibold">{formatStock(availableStock)}</span>
                              {currentStoreStock > 0 && (
                                <> • Already assigned: <span className="font-semibold">{formatStock(currentStoreStock)}</span></>
                              )}
                            </div>
                            <div>
                              Price: <span className="font-semibold">₹{Number((p as any).sellingprice ?? (p as any).sellingPrice ?? (p as any).selling_price ?? p.price ?? 0).toFixed(2)}</span>
                            </div>
                          </div>
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7 shrink-0 hover:bg-destructive/10 hover:text-destructive"
                          onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation()
                            toggleProduct(key)
                          }}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>

                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-9 w-9 rounded-lg"
                          onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation()
                            updateQuantity(key, -1)
                          }}
                          disabled={qty === 0}
                        >
                          <Minus className="h-4 w-4" />
                        </Button>
                        <div className="flex-1 relative">
                          <Input
                            type="number"
                            min="0"
                            max={availableStock}
                            value={qty}
                            onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                              e.stopPropagation()
                              const val = parseInt(e.target.value) || 0
                              setQuantity(key, val)
                            }}
                            onBlur={() => {
                              console.log(`Current quantity for ${key}:`, quantityMap[key])
                            }}
                            className={cn(
                              "h-9 text-center font-bold text-lg rounded-lg",
                              isOverStock && "border-destructive focus-visible:ring-destructive"
                            )}
                            onClick={(e: React.MouseEvent<HTMLInputElement>) => e.stopPropagation()}
                          />
                          {isOverStock && (
                            <AlertTriangle className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4 text-destructive" />
                          )}
                        </div>
                        <Button
                          variant="outline"
                          size="icon"
                          className="h-9 w-9 rounded-lg"
                          onClick={(e: React.MouseEvent<HTMLButtonElement>) => {
                            e.stopPropagation()
                            updateQuantity(key, 1)
                          }}
                          disabled={qty >= availableStock}
                        >
                          <Plus className="h-4 w-4" />
                        </Button>
                      </div>

                      {isOverStock && (
                        <div className="text-xs text-destructive flex items-center gap-1 bg-destructive/5 p-2 rounded-lg">
                          <AlertTriangle className="h-3 w-3" />
                          Exceeds available stock
                        </div>
                      )}
                      
                      <div className="text-xs text-muted-foreground">
                        Assigning: <span className="font-bold text-foreground">{qty}</span> units
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" onClick={() => setOpen(false)} disabled={assigning} className="min-w-24">
            Cancel
          </Button>
          <Button
            variant="outline"
            onClick={handleSaveDraft}
            disabled={assigning || selectedCount === 0}
            className="min-w-24"
          >
            Save
          </Button>
          <Button 
            onClick={handleAssign} 
            disabled={selectedCount === 0 || assigning}
            className="min-w-32"
          >
            {assigning ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Creating...
              </>
            ) : (
              <>Create Order {selectedCount > 0 && `(${selectedCount})`}</>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
