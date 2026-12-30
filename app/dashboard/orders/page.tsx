"use client"

import { API_BASE } from "@/lib/api-base"
import { fetchWithBackgroundRefresh, invalidateFreshCache } from "@/lib/api-cache"
import { useBackgroundPoll } from "@/hooks/useBackgroundPoll"
import { loadDraft, saveDraft, deleteDraft } from "@/lib/order-drafts"
import { mergeEditDraft } from "@/lib/order-edit-merge"
import type React from "react"
import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"

import DashboardLayout from "@/components/dashboard-layout"
import ProductAssignmentDialog, { AssignedProduct } from "@/components/product-assignment-dialog"
import { unifiedPrint } from "@/app/utils/printUtils"
import { formatDisplayDate, formatDisplayDateTime } from "@/app/utils/formatDate"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from "@/components/ui/table"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Badge } from "@/components/ui/badge"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import {
  Plus,
  Search,
  Trash2,
  Calendar,
  Building,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Printer,
  PackagePlus,
  ArrowRightLeft,
  ClipboardList,
  Package,
  Clock,
  CheckCircle2,
  AlertCircle,
  Filter,
  MoreVertical,
} from "lucide-react"

const API = API_BASE

// --- Types ---

interface StoreType {
  id: string
  name: string
  address: string
  phone: string
  manager: string
  status: "active" | "inactive"
}

type DateCard = {
  date: string
  count: number
  totalStock: number
  totalValue: number
}

type TransferOrder = {
  id: string
  storeId?: string
  store_id?: string
  status?: string
  createdAt?: string
  created_at?: string
  assignedQtyTotal?: number
  itemCount?: number
  totalValue?: number
  missingItemCount?: number
  missingStockTotal?: number
  productList?: Array<{ name?: string; barcode?: string; batch?: string }>
}

type TransferOrderItem = {
  id: string
  productId?: string
  product_id?: string
  assignedQty?: number
  assigned_qty?: number
  verifiedQty?: number
  verified_qty?: number
  damagedQty?: number
  damaged_qty?: number
  wrongStoreQty?: number
  wrong_store_qty?: number
  products?: {
    name?: string
    barcode?: string
    sellingPrice?: number
    selling_price?: number
    batchNumber?: string
    batch_number?: string
  }
}

type TransferOrderDetails = {
  id: string
  createdAt?: string
  created_at?: string
  status?: string
  items: TransferOrderItem[]
}

/** An order edit in progress, kept so closing the app or a shutdown does not lose it (lib/order-drafts.ts). */
const editDraftKey = (orderId: string) => `edit-order:${orderId}`

type EditOrderItem = {
  id?: string
  productId: string
  name: string
  barcode: string
  batch: string
  assignedQty: number
  verifiedQty: number
  damagedQty: number
  wrongStoreQty: number
  processedQty: number
  isLocked: boolean
}

// --- Helper functions ---

const normalizeStoreId = (id: string | undefined | null): string | undefined | null => {
  if (id === undefined || id === null) return id
  if (id === "store_1") return "STR-1722255700000"
  if (id.startsWith("STR-")) return id
  return id
}

const getDateKey = (value?: string) => {
  if (!value) return ""
  const text = String(value)
  return text.length >= 10 ? text.slice(0, 10) : ""
}

const formatDateTime = (value?: string) => {
  if (!value) return "-"
  return formatDisplayDateTime(value)
}

const getAssignedQty = (item: TransferOrderItem) => Number(item.assignedQty ?? item.assigned_qty ?? 0)
const getVerifiedQty = (item: TransferOrderItem) => Number(item.verifiedQty ?? item.verified_qty ?? 0)
const getDamagedQty = (item: TransferOrderItem) => Number(item.damagedQty ?? item.damaged_qty ?? 0)
const getWrongStoreQty = (item: TransferOrderItem) => Number(item.wrongStoreQty ?? item.wrong_store_qty ?? 0)
const getProcessedQty = (item: TransferOrderItem) => getVerifiedQty(item) + getDamagedQty(item) + getWrongStoreQty(item)
const getProductId = (item: TransferOrderItem) => String(item.productId ?? item.product_id ?? "")
const getItemPrice = (item: TransferOrderItem) =>
  Number(item.products?.sellingPrice ?? item.products?.selling_price ?? 0)
const getItemName = (item: TransferOrderItem) => item.products?.name || "Unknown Product"
const getItemBarcode = (item: TransferOrderItem) => item.products?.barcode || "-"
const getItemBatch = (item: TransferOrderItem) =>
  item.products?.batchNumber || item.products?.batch_number || "-"

const enrichOrdersWithValue = async (orderList: TransferOrder[]): Promise<TransferOrder[]> => {
  return orderList.map((order: any) => ({
    ...order,
    totalValue: Number(order.totalValue ?? order.total_value ?? 0),
    missingItemCount: Number(order.missingItemCount ?? order.missing_item_count ?? 0),
    missingStockTotal: Number(order.missingStockTotal ?? order.missing_stock_total ?? order.missingQtyTotal ?? order.missing_qty_total ?? 0),
  }))
}

const ORDERS_PER_PAGE = 30

const getOrderStatus = (order: TransferOrder) => String(order.status || "pending").toLowerCase()

const isPendingOrder = (order: TransferOrder) => {
  const status = getOrderStatus(order)
  return status === "pending" || status === "in_progress" || status === "in-progress"
}

const isCompletedOrder = (order: TransferOrder) => {
  const status = getOrderStatus(order)
  return status === "completed" || status === "closed_with_issues" || status === "closed-with-issues"
}

const canTransferOrder = (order: TransferOrder) => getOrderStatus(order) === "pending"

const getStatusMeta = (item: TransferOrderItem) => {
  const assigned = getAssignedQty(item)
  const verified = getVerifiedQty(item)
  if (verified <= 0) return { label: "Pending", variant: "secondary" as const, verified, unverified: assigned }
  if (verified >= assigned) return { label: "Verified", variant: "default" as const, verified, unverified: 0 }
  return { label: "Partial", variant: "outline" as const, verified, unverified: Math.max(0, assigned - verified) }
}

const escapeHtml = (value: string | number) =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;")

// --- Mini Calendar ---

function MiniCalendar({
  dates,
  selectedDate,
  onDateSelect,
  dataLabel = "Has data",
}: {
  dates: DateCard[]
  selectedDate: string | null
  onDateSelect: (date: string) => void
  dataLabel?: string
}) {
  const [currentMonth, setCurrentMonth] = useState(new Date())
  const dateDataMap = new Map(dates.map((d) => [d.date, d]))
  const today = new Date()
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`
  const year = currentMonth.getFullYear()
  const month = currentMonth.getMonth()
  const firstDay = new Date(year, month, 1)
  const lastDay = new Date(year, month + 1, 0)
  const daysInMonth = lastDay.getDate()
  const startingDayOfWeek = firstDay.getDay()

  const calendarDays: (null | { day: number; dateStr: string; isToday: boolean; hasData: boolean; data?: DateCard })[] = []
  for (let i = 0; i < startingDayOfWeek; i++) calendarDays.push(null)
  for (let day = 1; day <= daysInMonth; day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`
    const dateData = dateDataMap.get(dateStr)
    calendarDays.push({ day, dateStr, isToday: dateStr === todayStr, hasData: !!dateData, data: dateData })
  }

  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]

  return (
    <div className="bg-white rounded-2xl border p-5">
      <div className="flex items-center justify-between mb-4">
        <Button variant="ghost" size="sm" onClick={() => setCurrentMonth(new Date(year, month - 1))} className="h-8 w-8 p-0">
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <h3 className="text-base font-semibold">{monthNames[month]} {year}</h3>
        <Button variant="ghost" size="sm" onClick={() => setCurrentMonth(new Date(year, month + 1))} className="h-8 w-8 p-0">
          <ChevronRight className="h-4 w-4" />
        </Button>
      </div>
      <div className="grid grid-cols-7 gap-1 mb-2">
        {dayNames.map((d) => (
          <div key={d} className="text-xs font-medium text-gray-500 text-center p-2">{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {calendarDays.map((day, index) => {
          if (!day) return <div key={index} className="h-9" />
          const isSelected = selectedDate === day.dateStr
          return (
            <button
              key={day.dateStr}
              onClick={() => day.hasData && onDateSelect(day.dateStr)}
              disabled={!day.hasData}
              className={`
                h-9 w-9 text-xs rounded-lg relative transition-all duration-200 mx-auto
                ${isSelected && day.hasData
                  ? "bg-blue-600 text-white font-semibold shadow-md"
                  : day.hasData
                    ? "bg-blue-50 text-blue-700 hover:bg-blue-100 font-medium border border-blue-200"
                    : day.isToday
                      ? "bg-gray-100 text-gray-900 font-medium"
                      : "text-gray-400 hover:bg-gray-50"
                }
                ${!day.hasData ? "cursor-default" : "cursor-pointer"}
              `}
            >
              {day.day}
              {day.hasData && (
                <div className={`absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full ${isSelected ? "bg-white" : "bg-blue-500"}`} />
              )}
            </button>
          )
        })}
      </div>
      <div className="flex items-center justify-center gap-4 mt-4 text-xs text-gray-500">
        <div className="flex items-center gap-1">
          <div className="h-2 w-2 bg-blue-500 rounded-full" />
          <span>{dataLabel}</span>
        </div>
        <div className="flex items-center gap-1">
          <div className="h-2 w-2 bg-gray-300 rounded-full" />
          <span>No data</span>
        </div>
      </div>
    </div>
  )
}

// --- Main Orders Page ---

export default function OrdersPage() {
  const router = useRouter()

  // Stores
  const [stores, setStores] = useState<StoreType[]>([])
  const [selectedStoreId, setSelectedStoreId] = useState<string>("all")
  const [storesLoading, setStoresLoading] = useState(true)
  const [isOfflineFallback, setIsOfflineFallback] = useState(false)

  // Transfer orders
  const [orders, setOrders] = useState<TransferOrder[]>([])
  const [dates, setDates] = useState<DateCard[]>([])
  const [selectedDate, setSelectedDate] = useState<string | null>(null)
  const [orderStatusFilter, setOrderStatusFilter] = useState<"all" | "pending" | "completed">("all")
  const [orderSearch, setOrderSearch] = useState("")
  // Only draw this many order cards at a time -- drawing all ~700 at once is what made the list slow.
  const [shownOrderCount, setShownOrderCount] = useState(ORDERS_PER_PAGE)
  const [isLoadingOrders, setIsLoadingOrders] = useState(false)
  const [deletingOrderId, setDeletingOrderId] = useState<string | null>(null)
  const [movingOrderId, setMovingOrderId] = useState<string | null>(null)
  const [moveDialogOpen, setMoveDialogOpen] = useState(false)
  const [moveTargetStoreId, setMoveTargetStoreId] = useState<string>("")
  const [moveOrder, setMoveOrder] = useState<TransferOrder | null>(null)
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null)
  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editOrder, setEditOrder] = useState<TransferOrder | null>(null)
  const [editItems, setEditItems] = useState<EditOrderItem[]>([])
  const [editAvailableProducts, setEditAvailableProducts] = useState<AssignedProduct[]>([])
  const [editProductSearch, setEditProductSearch] = useState("")
  const [editSaving, setEditSaving] = useState(false)
  // the order as loaded from the server (JSON): while the edit matches it there is nothing unsaved to keep
  const editServerJsonRef = useRef<string>("")
  const editDraftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const editBaseIdsRef = useRef<string[]>([])

  // Order details dialog
  const [selectedOrder, setSelectedOrder] = useState<TransferOrder | null>(null)
  const [orderDetails, setOrderDetails] = useState<TransferOrderDetails | null>(null)
  const [isLoadingOrderDetails, setIsLoadingOrderDetails] = useState(false)
  const [isOrderDialogOpen, setIsOrderDialogOpen] = useState(false)

  // Active tab
  const [activeTab, setActiveTab] = useState<"create" | "orders" | "summary">("orders")

  // Create order - store search
  const [createStoreSearch, setCreateStoreSearch] = useState("")

  // Summary tab state
  const [summaryStoreId, setSummaryStoreId] = useState<string>("")
  const todayStr = useMemo(() => {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  }, [])
  const [summaryFrom, setSummaryFrom] = useState<string>(todayStr)
  const [summaryTo, setSummaryTo] = useState<string>(todayStr)
  const [summaryOrders, setSummaryOrders] = useState<(TransferOrder & { totalValue?: number })[]>([])
  const [isLoadingSummary, setIsLoadingSummary] = useState(false)

  // Auth check
  useEffect(() => {
    const isLoggedIn = localStorage.getItem("adminLoggedIn")
    const userData = localStorage.getItem("adminUser")
    if (isLoggedIn !== "true" || !userData) {
      router.push("/")
      return
    }
    const user = JSON.parse(userData)
    if (user.role !== "super_admin" && user.role !== "admin") {
      router.push("/")
      return
    }
    fetchStores()
  }, [router])

  const fetchStores = async (isBackground = false) => {
    if (!isBackground) setStoresLoading(true)
    try {
      await fetchWithBackgroundRefresh<any[]>(
        "/api/stores",
        (r) => {
          const activeStores = (Array.isArray(r.data) ? r.data : []).filter(
            (s: any) => s.status === "active"
          ) as StoreType[]
          setStores(activeStores)
          if (r.source !== "cache") setIsOfflineFallback(false)
        },
        () => setIsOfflineFallback(true)
      )
    } catch (e) {
      console.error("Error loading stores:", e)
    } finally {
      if (!isBackground) setStoresLoading(false)
    }
  }

  // Fetch transfer orders when store selection changes or stores finish loading
  useEffect(() => {
    if (storesLoading) return
    if (selectedStoreId === "all") {
      if (stores.length > 0) fetchAllTransferOrders()
    } else if (selectedStoreId) {
      fetchTransferOrders(selectedStoreId)
    }
  }, [selectedStoreId, storesLoading, stores.length])

  // Re-pulls stores + whichever order view is currently selected, in the
  // background, so the page stays current without the user having to
  // navigate away and back.
  useBackgroundPoll(() => {
    fetchStores(true)
    if (storesLoading) return
    if (selectedStoreId === "all") {
      if (stores.length > 0) fetchAllTransferOrders(true)
    } else if (selectedStoreId) {
      fetchTransferOrders(selectedStoreId, true)
    }
  })

  const fetchAllTransferOrders = async (isBackground = false) => {
    if (!isBackground) {
      setIsLoadingOrders(true)
      setOrders([])
      setDates([])
      setSelectedDate(null)
    }

    try {
      await fetchWithBackgroundRefresh<any[]>(
        ordersListUrl("all"),
        async (r) => {
          const allOrders: TransferOrder[] = (Array.isArray(r.data) ? r.data : []).map((order: any) => ({
            ...order,
            createdAt: order.createdAt || order.created_at,
          }))
          if (r.source !== "cache") setIsOfflineFallback(false)
          const enriched = await enrichOrdersWithValue(allOrders)
          processOrders(enriched)
        },
        () => setIsOfflineFallback(true)
      )
    } catch (e) {
      console.error("Error fetching all transfer orders:", e)
    } finally {
      if (!isBackground) setIsLoadingOrders(false)
    }
  }

  const fetchTransferOrders = async (storeId: string, isBackground = false) => {
    if (!isBackground) {
      setIsLoadingOrders(true)
      setOrders([])
      setDates([])
      setSelectedDate(null)
    }

    try {
      await fetchWithBackgroundRefresh<any[]>(
        ordersListUrl(storeId),
        async (r) => {
          const list = Array.isArray(r.data) ? r.data : []
          const normalized: TransferOrder[] = list.map((order: any) => ({
            ...order,
            storeId,
            createdAt: order.createdAt || order.created_at,
          }))
          if (r.source !== "cache") setIsOfflineFallback(false)
          const enriched = await enrichOrdersWithValue(normalized)
          processOrders(enriched)
        },
        () => setIsOfflineFallback(true)
      )
    } catch (e) {
      console.error("Error fetching transfer orders:", e)
    } finally {
      if (!isBackground) setIsLoadingOrders(false)
    }
  }

  // The list URLs this page reads. Kept in one place so a save can mark them old.
  const ordersListUrl = (storeId: string) =>
    storeId === "all"
      ? "/api/orders?storeId=all&limit=1000"
      : `/api/orders?storeId=${encodeURIComponent(normalizeStoreId(storeId) || storeId)}&limit=1000`

  // After a create / edit / move / delete (or the Refresh button): drop the "fetched in the last 45 s"
  // copy first, otherwise the reload hands back the list from before the change.
  const forgetOrdersList = () => {
    invalidateFreshCache(ordersListUrl("all"))
    if (selectedStoreId && selectedStoreId !== "all") invalidateFreshCache(ordersListUrl(selectedStoreId))
  }

  const reloadOrdersAfterChange = async () => {
    forgetOrdersList()
    if (selectedStoreId === "all") await fetchAllTransferOrders()
    else await fetchTransferOrders(selectedStoreId)
  }

  const processOrders = (orderList: TransferOrder[]) => {
    setOrders(orderList)
    const cutoff = new Date()
    cutoff.setDate(cutoff.getDate() - 120)
    const grouped = new Map<string, number>()
    orderList.forEach((order) => {
      const dateKey = getDateKey(order.createdAt || order.created_at)
      if (!dateKey) return
      const asDate = new Date(`${dateKey}T00:00:00`)
      if (asDate < cutoff) return
      grouped.set(dateKey, (grouped.get(dateKey) || 0) + 1)
    })
    const dateCards: DateCard[] = Array.from(grouped.entries())
      .map(([date, count]) => ({ date, count, totalStock: 0, totalValue: 0 }))
      .sort((a, b) => b.date.localeCompare(a.date))
    setDates(dateCards)
  }

  const filteredOrders = useMemo(() => {
    let list = [...orders]
    if (selectedDate) {
      list = list.filter((order) => getDateKey(order.createdAt || order.created_at) === selectedDate)
    }
    if (orderStatusFilter === "pending") list = list.filter(isPendingOrder)
    else if (orderStatusFilter === "completed") list = list.filter(isCompletedOrder)

    if (orderSearch.trim()) {
      const term = orderSearch.trim().toLowerCase()
      list = list.filter((o) => {
        if (o.id.toLowerCase().includes(term)) return true
        const products = o.productList || []
        return products.some(
          (p) =>
            (p.name || "").toLowerCase().includes(term) ||
            (p.barcode || "").toLowerCase().includes(term) ||
            (p.batch || "").toLowerCase().includes(term),
        )
      })
    }

    list.sort((a, b) => {
      const aTs = new Date(a.createdAt || a.created_at || "").getTime()
      const bTs = new Date(b.createdAt || b.created_at || "").getTime()
      return bTs - aTs
    })
    return list
  }, [orders, selectedDate, orderStatusFilter, orderSearch])

  // New filter or store -> start again from the first page of cards.
  useEffect(() => {
    setShownOrderCount(ORDERS_PER_PAGE)
  }, [selectedDate, orderStatusFilter, orderSearch, selectedStoreId])

  const visibleOrders = useMemo(
    () => filteredOrders.slice(0, shownOrderCount),
    [filteredOrders, shownOrderCount],
  )
  const hiddenOrderCount = Math.max(0, filteredOrders.length - visibleOrders.length)

  // Stats
  const stats = useMemo(() => {
    const total = orders.length
    const pending = orders.filter(isPendingOrder).length
    const completed = orders.filter(isCompletedOrder).length
    const totalQty = orders.reduce((sum, o) => sum + (o.assignedQtyTotal || 0), 0)
    return { total, pending, completed, totalQty }
  }, [orders])

  const orderTotals = useMemo(() => {
    if (!orderDetails?.items?.length) return { totalProducts: 0, totalAmount: 0, totalLines: 0 }
    const totalProducts = orderDetails.items.reduce((sum, item) => sum + getAssignedQty(item), 0)
    const totalAmount = orderDetails.items.reduce((sum, item) => sum + getAssignedQty(item) * getItemPrice(item), 0)
    return { totalProducts, totalAmount, totalLines: orderDetails.items.length }
  }, [orderDetails])

  const openOrderDetails = async (order: TransferOrder) => {
    try {
      setIsLoadingOrderDetails(true)
      setSelectedOrder(order)
      setOrderDetails(null)
      setIsOrderDialogOpen(true)

      let response: Response | null = null
      for (let attempt = 0; attempt < 3; attempt++) {
        response = await fetch(`${API}/api/orders/${order.id}`)
        if (response.ok) break
        if (attempt < 2) await new Promise((r) => setTimeout(r, 350 * (attempt + 1)))
      }

      if (!response || !response.ok) {
        setOrderDetails({ id: order.id, createdAt: order.createdAt || order.created_at, status: order.status || "pending", items: [] })
        return
      }

      const payload = await response.json()
      setOrderDetails({
        id: payload?.id || order.id,
        createdAt: payload?.createdAt || payload?.created_at || order.createdAt || order.created_at,
        status: payload?.status || order.status || "pending",
        items: Array.isArray(payload?.items) ? payload.items : [],
      })
    } catch {
      setOrderDetails({ id: order.id, createdAt: order.createdAt || order.created_at, status: order.status || "pending", items: [] })
    } finally {
      setIsLoadingOrderDetails(false)
    }
  }

  const handleDeleteOrder = async (order: TransferOrder) => {
    if (isCompletedOrder(order)) {
      alert("Completed orders cannot be deleted from Orders page.")
      return
    }
    const confirmed = window.confirm(`Delete order ${order.id}? This action cannot be undone.`)
    if (!confirmed) return

    try {
      setDeletingOrderId(order.id)
      const response = await fetch(`${API}/api/orders/${order.id}`, { method: "DELETE" })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload?.error || "Failed to delete order")
      }

      // So the next background refresh doesn't bring the deleted order back from the 45 s copy.
      forgetOrdersList()
      setOrders((prev) => {
        const next = prev.filter((row) => row.id !== order.id)
        processOrders(next)
        return next
      })

      if (selectedOrder?.id === order.id) {
        setIsOrderDialogOpen(false)
        setSelectedOrder(null)
        setOrderDetails(null)
      }
    } catch (error: any) {
      alert(error?.message || "Unable to delete order right now")
    } finally {
      setDeletingOrderId(null)
    }
  }

  const openMoveOrderDialog = (order: TransferOrder) => {
    if (!canTransferOrder(order)) {
      alert("Only pending orders can be transferred.")
      return
    }
    const currentStoreId = String(order.storeId || order.store_id || "")
    const candidate = stores.find((s) => s.id !== currentStoreId)
    setMoveOrder(order)
    setMoveTargetStoreId(candidate?.id || "")
    setMoveDialogOpen(true)
  }

  const handleMoveOrder = async () => {
    if (!moveOrder) return
    if (!moveTargetStoreId) {
      alert("Select a destination store")
      return
    }
    try {
      setMovingOrderId(moveOrder.id)
      const response = await fetch(`${API}/api/orders/${moveOrder.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storeId: moveTargetStoreId }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload?.error || "Failed to move order")
      }

      setMoveDialogOpen(false)
      setMoveOrder(null)
      setMoveTargetStoreId("")

      await reloadOrdersAfterChange()
    } catch (error: any) {
      alert(error?.message || "Unable to move order right now")
    } finally {
      setMovingOrderId(null)
    }
  }

  const openEditOrderDialog = async (order: TransferOrder) => {
    if (!isPendingOrder(order)) {
      alert("Completed orders cannot be edited.")
      return
    }
    try {
      setEditingOrderId(order.id)
      const detailsRes = await fetch(`${API}/api/orders/${order.id}`)
      if (!detailsRes.ok) {
        const payload = await detailsRes.json().catch(() => ({}))
        throw new Error(payload?.error || "Failed to load order details")
      }
      const details = await detailsRes.json()
      const detailItems: TransferOrderItem[] = Array.isArray(details?.items) ? details.items : []

      const normalized: EditOrderItem[] = detailItems.map((item) => {
        const assignedQty = getAssignedQty(item)
        const verifiedQty = getVerifiedQty(item)
        const damagedQty = getDamagedQty(item)
        const wrongStoreQty = getWrongStoreQty(item)
        const processedQty = verifiedQty + damagedQty + wrongStoreQty
        return {
          id: item.id,
          productId: getProductId(item),
          name: getItemName(item),
          barcode: getItemBarcode(item),
          batch: getItemBatch(item),
          assignedQty,
          verifiedQty,
          damagedQty,
          wrongStoreQty,
          processedQty,
          isLocked: processedQty >= assignedQty && assignedQty > 0,
        }
      })

      const storeId = String(order.storeId || order.store_id || "")
      let availableProducts: AssignedProduct[] = []
      if (storeId) {
        const availableRes = await fetch(`${API}/api/stores/${storeId}/available-products`)
        if (availableRes.ok) {
          const payload = await availableRes.json()
          availableProducts = Array.isArray(payload) ? payload : []
        }
      }

      let items = normalized
      const draft = await loadDraft<{ items?: EditOrderItem[]; baseIds?: string[] }>(editDraftKey(order.id))
      if (Array.isArray(draft?.items) && draft.items.length > 0) {
        items = mergeEditDraft(normalized, draft.items, Array.isArray(draft.baseIds) ? draft.baseIds : undefined)
      }
      editBaseIdsRef.current = normalized.map((r) => r.id).filter((id): id is string => Boolean(id))
      editServerJsonRef.current = JSON.stringify(normalized)
      const restored = JSON.stringify(items) !== editServerJsonRef.current

      setEditOrder(order)
      setEditItems(items)
      setEditAvailableProducts(availableProducts)
      setEditProductSearch("")
      setEditDialogOpen(true)
      if (restored) {
        setTimeout(() => alert("Your unsaved changes to this order were brought back. Press Save to keep them, or Cancel to drop them."), 300)
      }
    } catch (error: any) {
      alert(error?.message || "Unable to open edit dialog")
    } finally {
      setEditingOrderId(null)
    }
  }

  useEffect(() => {
    if (!editDialogOpen || !editOrder) return
    const key = editDraftKey(editOrder.id)
    const json = JSON.stringify(editItems)
    if (editDraftTimerRef.current) clearTimeout(editDraftTimerRef.current)
    editDraftTimerRef.current = setTimeout(() => {
      editDraftTimerRef.current = null
      if (json === editServerJsonRef.current) void deleteDraft(key)
      else void saveDraft(key, { items: editItems, baseIds: editBaseIdsRef.current, savedAt: new Date().toISOString() })
    }, 300)
  }, [editDialogOpen, editOrder, editItems])

  /** Saved or cancelled: the kept copy of this edit is no longer needed. */
  const discardEditDraft = (orderId?: string | null) => {
    if (editDraftTimerRef.current) {
      clearTimeout(editDraftTimerRef.current)
      editDraftTimerRef.current = null
    }
    if (orderId) void deleteDraft(editDraftKey(orderId))
  }

  const updateEditItemQty = (rowKey: string, value: number) => {
    const next = Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0
    setEditItems((prev) =>
      prev.map((row) => {
        const currentKey = row.id || `new:${row.productId}`
        if (currentKey !== rowKey) return row
        if (row.isLocked) return row
        const minQty = row.processedQty > 0 ? row.processedQty : 0
        return { ...row, assignedQty: Math.max(minQty, next) }
      }),
    )
  }

  const removeEditItem = (rowKey: string) => {
    setEditItems((prev) =>
      prev.filter((row) => {
        const currentKey = row.id || `new:${row.productId}`
        if (currentKey !== rowKey) return true
        if (row.isLocked) return true
        if (row.processedQty > 0) return true
        return false
      }),
    )
  }

  const sortedEditItems = useMemo(() => {
    const getRank = (row: EditOrderItem) => {
      if (row.isLocked) return 2
      if (row.processedQty > 0) return 1
      return 0
    }
    return editItems
      .map((row, idx) => ({ row, idx }))
      .sort((a, b) => {
        const ra = getRank(a.row)
        const rb = getRank(b.row)
        if (ra !== rb) return ra - rb
        return a.idx - b.idx
      })
      .map((entry) => entry.row)
  }, [editItems])

  const editableProductCandidates = useMemo(() => {
    const existingIds = new Set(editItems.map((i) => i.productId))
    const term = editProductSearch.trim().toLowerCase()
    return editAvailableProducts
      .filter((p) => p.id && !existingIds.has(p.id))
      .filter((p) => {
        if (!term) return true
        const name = String(p.name || "").toLowerCase()
        const barcode = String(p.barcode || "").toLowerCase()
        const batch = String(p.batchNumber || p.batch_number || p.batch || "").toLowerCase()
        return name.includes(term) || barcode.includes(term) || batch.includes(term)
      })
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
  }, [editAvailableProducts, editItems, editProductSearch])

  const addProductToEdit = (product: AssignedProduct) => {
    if (!product.id) return
    setEditItems((prev) => [
      ...prev,
      {
        productId: product.id,
        name: String(product.name || "Unknown Product"),
        barcode: String(product.barcode || "-"),
        batch: String(product.batchNumber || product.batch_number || product.batch || "-"),
        assignedQty: 1,
        verifiedQty: 0,
        damagedQty: 0,
        wrongStoreQty: 0,
        processedQty: 0,
        isLocked: false,
      },
    ])
  }

  const handleSaveOrderEdit = async () => {
    if (!editOrder) return
    const payloadItems = editItems
      .filter((row) => row.assignedQty > 0)
      .map((row) => ({
        ...(row.id ? { id: row.id } : {}),
        productId: row.productId,
        assignedQty: row.assignedQty,
      }))

    if (payloadItems.length === 0) {
      alert("Order cannot be empty")
      return
    }

    try {
      setEditSaving(true)
      const response = await fetch(`${API}/api/orders/${editOrder.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: payloadItems }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(payload?.error || "Failed to save order")
      }

      discardEditDraft(editOrder.id)
      setEditDialogOpen(false)
      setEditOrder(null)
      setEditItems([])
      setEditAvailableProducts([])
      setEditProductSearch("")

      await reloadOrdersAfterChange()
    } catch (error: any) {
      alert(error?.message || "Unable to save order changes")
    } finally {
      setEditSaving(false)
    }
  }

  // Refresh orders after a product assignment
  const handleProductAssignment = async (_storeId: string, _products: AssignedProduct[]) => {
    await reloadOrdersAfterChange()
  }

  const filteredCreateStores = useMemo(() => {
    if (!createStoreSearch.trim()) return stores
    const term = createStoreSearch.trim().toLowerCase()
    return stores.filter(
      (s) => s.name.toLowerCase().includes(term) || s.address?.toLowerCase().includes(term)
    )
  }, [stores, createStoreSearch])

  const getStoreName = (order: TransferOrder) => {
    const storeId = order.storeId || order.store_id
    if (!storeId) return "Unknown Store"
    const store = stores.find((s) => s.id === storeId || normalizeStoreId(s.id) === normalizeStoreId(storeId))
    return store?.name || storeId
  }

  const handleOrderPrint = async () => {
    if (!orderDetails) return
    const store = stores.find((s) => s.id === (selectedOrder?.storeId || selectedOrder?.store_id))
    const storeName = store?.name || "Store"
    const orderDateLabel = formatDateTime(orderDetails.createdAt || orderDetails.created_at)

    const rows = (orderDetails.items || [])
      .map((item, idx) => {
        const qty = getAssignedQty(item)
        const price = getItemPrice(item)
        const amount = qty * price
        const statusMeta = getStatusMeta(item)
        const progress = `${statusMeta.verified}/${qty} scanned${statusMeta.unverified > 0 ? `, ${statusMeta.unverified} left` : ""}`
        return `<tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(getItemBarcode(item))}</td>
          <td>${escapeHtml(getItemName(item))}</td>
          <td>${escapeHtml(getItemBatch(item))}</td>
          <td style="text-align:right">${qty}</td>
          <td><strong>${escapeHtml(statusMeta.label)}</strong><div style="font-size:9px;color:#555;margin-top:2px">${escapeHtml(progress)}</div></td>
          <td style="text-align:right">${escapeHtml("\u20B9")}${amount.toFixed(2)}</td>
        </tr>`
      })
      .join("")

    const htmlContent = `<!DOCTYPE html>
<html><head><meta charset="utf-8" /><title>Transfer Order ${escapeHtml(orderDetails.id)}</title>
<style>
  @media print { @page { margin: 12mm; } body { font-family: ui-sans-serif, system-ui, Arial, sans-serif; font-size: 10px; line-height: 1.3; color: #111; } h1 { font-size: 14px; margin: 0 0 8px 0; } .meta { font-size: 10px; margin-bottom: 8px; border: 1px solid #ddd; padding: 6px; } .meta-row { margin: 2px 0; } table { width: 100%; border-collapse: collapse; margin-top: 8px; } th, td { border: 1px solid #ddd; padding: 6px; font-size: 10px; text-align: left; } th { background: #f3f4f6; } tr.total-row td { font-weight: bold; background: #f9fafb; } }
  body { font-family: ui-sans-serif, system-ui, Arial, sans-serif; padding: 16px; color: #111; } .meta { font-size: 11px; margin-bottom: 10px; border: 1px solid #ddd; padding: 8px; } .meta-row { margin: 3px 0; } table { width: 100%; border-collapse: collapse; margin-top: 10px; } th, td { border: 1px solid #ddd; padding: 6px; font-size: 11px; text-align: left; } th { background: #f3f4f6; } .right { text-align: right; }
</style></head><body>
  <h1>Transfer Order - ${escapeHtml(storeName)}</h1>
  <div class="meta">
    <div class="meta-row"><strong>Order ID:</strong> ${escapeHtml(orderDetails.id)}</div>
    <div class="meta-row"><strong>Date:</strong> ${escapeHtml(orderDateLabel)}</div>
    <div class="meta-row"><strong>Printed At:</strong> ${escapeHtml(new Date().toLocaleString())}</div>
  </div>
  <table><thead><tr><th>S.No</th><th>Product Barcode</th><th>Product Name</th><th>Batch</th><th class="right">Quantity</th><th>Status</th><th class="right">Amount</th></tr></thead>
  <tbody>${rows}
  <tr class="total-row"><td colspan="4"><strong>Total</strong></td><td class="right">${orderTotals.totalProducts}</td><td></td><td class="right">${escapeHtml("\u20B9")}${orderTotals.totalAmount.toFixed(2)}</td></tr></tbody></table>
</body></html>`

    await unifiedPrint({ htmlContent, isThermalPrinter: false, useBackendPrint: true, storeName })
  }

  // ==================== SUMMARY LOGIC ====================

  // Auto-select first store for summary when stores load
  useEffect(() => {
    if (stores.length > 0 && !summaryStoreId) {
      setSummaryStoreId(stores[0].id)
    }
  }, [stores])

  const fetchSummary = async () => {
    if (!summaryStoreId || !summaryFrom || !summaryTo) return
    setIsLoadingSummary(true)
    setSummaryOrders([])

    try {
      const normalizedId = normalizeStoreId(summaryStoreId) || summaryStoreId
      const fromIso = `${summaryFrom}T00:00:00`
      const toIso = `${summaryTo}T23:59:59`
      const params = new URLSearchParams({
        storeId: normalizedId,
        from: fromIso,
        to: toIso,
        limit: "1000",
      })
      const res = await fetch(`${API}/api/orders?${params.toString()}`)
      if (!res.ok) { setIsLoadingSummary(false); return }

      const payload = await res.json()
      const list: TransferOrder[] = (Array.isArray(payload) ? payload : []).map((o: any) => ({
        ...o,
        storeId: summaryStoreId,
        createdAt: o.createdAt || o.created_at,
        totalValue: Number(o.totalValue ?? o.total_value ?? 0),
      }))

      // Filter by selected date
      const dayOrders = list.filter((o) => {
        const dk = getDateKey(o.createdAt || o.created_at)
        return dk >= summaryFrom && dk <= summaryTo
      })
      const enriched = dayOrders.map((order) => ({
        ...order,
        totalValue: Number((order as any).totalValue ?? (order as any).total_value ?? 0),
      }))

      enriched.sort((a, b) => {
        const aTs = new Date(a.createdAt || a.created_at || "").getTime()
        const bTs = new Date(b.createdAt || b.created_at || "").getTime()
        return aTs - bTs
      })

      setSummaryOrders(enriched)
    } catch (e) {
      console.error("Error fetching summary:", e)
    } finally {
      setIsLoadingSummary(false)
    }
  }

  useEffect(() => {
    if (activeTab === "summary" && summaryStoreId && summaryFrom && summaryTo) {
      fetchSummary()
    }
  }, [activeTab, summaryStoreId, summaryFrom, summaryTo])

  const summaryTotals = useMemo(() => {
    const totalOrders = summaryOrders.length
    const totalStock = summaryOrders.reduce((sum, o) => sum + (o.assignedQtyTotal || 0), 0)
    const totalItems = summaryOrders.reduce((sum, o) => sum + (o.itemCount || 0), 0)
    const totalValue = summaryOrders.reduce((sum, o) => sum + (o.totalValue || 0), 0)
    return { totalOrders, totalStock, totalItems, totalValue }
  }, [summaryOrders])

  const summaryStoreName = stores.find((s) => s.id === summaryStoreId)?.name || "Store"

  const handleSummaryPrint = async () => {
    if (summaryOrders.length === 0) return

    const rows = summaryOrders
      .map((order, idx) => {
        return `<tr>
          <td>${idx + 1}</td>
          <td>${escapeHtml(getDateKey(order.createdAt || order.created_at || ""))}</td>
          <td style="font-family:monospace;font-size:10px">${escapeHtml(order.id)}</td>
          <td style="text-align:right">${order.itemCount || 0}</td>
          <td style="text-align:right">${order.assignedQtyTotal || 0}</td>
          <td style="text-align:right">${escapeHtml("\u20B9")}${(order.totalValue || 0).toFixed(2)}</td>
        </tr>`
      })
      .join("")

    const htmlContent = `<!DOCTYPE html>
<html><head><meta charset="utf-8" /><title>Daily Orders Summary - ${escapeHtml(summaryStoreName)}</title>
<style>
  @media print { @page { margin: 12mm; } }
  body { font-family: ui-sans-serif, system-ui, Arial, sans-serif; padding: 16px; color: #111; }
  h1 { font-size: 16px; margin: 0 0 4px 0; }
  .subtitle { font-size: 12px; color: #555; margin-bottom: 12px; }
  .meta { font-size: 11px; margin-bottom: 10px; border: 1px solid #ddd; padding: 8px; display: flex; gap: 24px; }
  .meta-item { display: flex; flex-direction: column; }
  .meta-label { font-size: 9px; color: #888; text-transform: uppercase; }
  .meta-value { font-size: 13px; font-weight: 600; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #ddd; padding: 6px 8px; font-size: 11px; text-align: left; }
  th { background: #f3f4f6; font-weight: 600; }
  .right { text-align: right; }
  tr.total-row td { font-weight: 700; background: #f9fafb; }
</style></head><body>
  <h1>Daily Orders Summary</h1>
  <div class="subtitle">${escapeHtml(summaryStoreName)} &mdash; ${escapeHtml(summaryFrom)}${summaryFrom !== summaryTo ? ` to ${escapeHtml(summaryTo)}` : ""}</div>
  <div class="meta">
    <div class="meta-item"><span class="meta-label">Orders</span><span class="meta-value">${summaryTotals.totalOrders}</span></div>
    <div class="meta-item"><span class="meta-label">Total Items</span><span class="meta-value">${summaryTotals.totalItems}</span></div>
    <div class="meta-item"><span class="meta-label">Total Stock</span><span class="meta-value">${summaryTotals.totalStock}</span></div>
    <div class="meta-item"><span class="meta-label">Total Value</span><span class="meta-value">${escapeHtml("\u20B9")}${summaryTotals.totalValue.toFixed(2)}</span></div>
    <div class="meta-item"><span class="meta-label">Printed At</span><span class="meta-value">${escapeHtml(new Date().toLocaleString())}</span></div>
  </div>
  <table>
    <thead><tr><th>S.No</th><th>Date</th><th>Order ID</th><th class="right">Items</th><th class="right">Total Stock</th><th class="right">Total Value</th></tr></thead>
    <tbody>${rows}
    <tr class="total-row"><td colspan="3"><strong>Grand Total</strong></td><td class="right">${summaryTotals.totalItems}</td><td class="right">${summaryTotals.totalStock}</td><td class="right">${escapeHtml("\u20B9")}${summaryTotals.totalValue.toFixed(2)}</td></tr></tbody>
  </table>
</body></html>`

    await unifiedPrint({ htmlContent, isThermalPrinter: false, useBackendPrint: true, storeName: summaryStoreName })
  }

  const selectedStoreName = selectedStoreId === "all"
    ? "All Stores"
    : stores.find((s) => s.id === selectedStoreId)?.name || "Store"

  return (
    <DashboardLayout>
      <div className="space-y-6">
        {isOfflineFallback && (
          <div className="rounded border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800" aria-live="polite">
            Showing orders/stores data from the last sync — no connection right now. Creating/editing orders requires a connection.
          </div>
        )}
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Orders</h1>
            <p className="text-muted-foreground mt-1">Create, track, and manage store transfer orders</p>
          </div>
          <div className="flex items-center gap-3">
            <Select value={selectedStoreId} onValueChange={setSelectedStoreId}>
              <SelectTrigger className="w-[220px]">
                <Building className="h-4 w-4 mr-2 text-muted-foreground" />
                <SelectValue placeholder="Select store" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Stores</SelectItem>
                {stores.map((store) => (
                  <SelectItem key={store.id} value={store.id}>{store.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {/* Stats Cards */}
        <div className="grid gap-4 grid-cols-2 lg:grid-cols-4">
          <Card className="border-l-4 border-l-blue-500">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Total Orders</p>
                  <p className="text-2xl font-bold mt-1">{stats.total}</p>
                </div>
                <div className="h-10 w-10 rounded-xl bg-blue-50 flex items-center justify-center">
                  <ClipboardList className="h-5 w-5 text-blue-600" />
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-amber-500">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Pending</p>
                  <p className="text-2xl font-bold mt-1">{stats.pending}</p>
                </div>
                <div className="h-10 w-10 rounded-xl bg-amber-50 flex items-center justify-center">
                  <Clock className="h-5 w-5 text-amber-600" />
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-emerald-500">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Completed</p>
                  <p className="text-2xl font-bold mt-1">{stats.completed}</p>
                </div>
                <div className="h-10 w-10 rounded-xl bg-emerald-50 flex items-center justify-center">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                </div>
              </div>
            </CardContent>
          </Card>
          <Card className="border-l-4 border-l-purple-500">
            <CardContent className="pt-5 pb-4">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-muted-foreground">Total Qty</p>
                  <p className="text-2xl font-bold mt-1">{stats.totalQty}</p>
                </div>
                <div className="h-10 w-10 rounded-xl bg-purple-50 flex items-center justify-center">
                  <Package className="h-5 w-5 text-purple-600" />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Main Content Tabs */}
        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as "create" | "orders" | "summary")} className="space-y-6">
          <TabsList className="bg-muted/50 p-1 rounded-xl">
            <TabsTrigger value="orders" className="rounded-lg gap-2 px-4 data-[state=active]:shadow-sm">
              <ArrowRightLeft className="h-4 w-4" />
              Transfer Orders
            </TabsTrigger>
            <TabsTrigger value="create" className="rounded-lg gap-2 px-4 data-[state=active]:shadow-sm">
              <PackagePlus className="h-4 w-4" />
              Create Order
            </TabsTrigger>
            <TabsTrigger value="summary" className="rounded-lg gap-2 px-4 data-[state=active]:shadow-sm">
              <Printer className="h-4 w-4" />
              Daily Summary
            </TabsTrigger>
          </TabsList>

          {/* ==================== TRANSFER ORDERS TAB ==================== */}
          <TabsContent value="orders" className="space-y-6">
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              {/* Left: Calendar */}
              <div className="xl:col-span-1 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold flex items-center gap-2">
                    <Calendar className="h-5 w-5 text-blue-600" /> Calendar
                  </h3>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => reloadOrdersAfterChange()}
                    disabled={isLoadingOrders}
                    className="gap-1"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${isLoadingOrders ? "animate-spin" : ""}`} />
                    Refresh
                  </Button>
                </div>
                {isLoadingOrders ? (
                  <div className="h-80 flex items-center justify-center border rounded-2xl bg-gray-50">
                    <div className="text-center space-y-2">
                      <RefreshCw className="h-6 w-6 animate-spin mx-auto text-muted-foreground" />
                      <p className="text-sm text-muted-foreground">Loading orders...</p>
                    </div>
                  </div>
                ) : (
                  <MiniCalendar
                    dates={dates}
                    selectedDate={selectedDate}
                    onDateSelect={setSelectedDate}
                    dataLabel="Has transfer orders"
                  />
                )}

                {/* Quick summary under calendar */}
                {selectedDate && (
                  <Card className="bg-blue-50/50 border-blue-200">
                    <CardContent className="pt-4 pb-3">
                      <p className="text-sm font-medium text-blue-900">
                        {selectedDate}
                      </p>
                      <p className="text-xs text-blue-700 mt-1">
                        {filteredOrders.length} order(s) on this date
                      </p>
                      <Button variant="ghost" size="sm" onClick={() => setSelectedDate(null)} className="mt-2 h-7 text-xs text-blue-700 hover:text-blue-900 hover:bg-blue-100 px-2">
                        Clear date filter
                      </Button>
                    </CardContent>
                  </Card>
                )}
              </div>

              {/* Right: Orders List */}
              <div className="xl:col-span-2 space-y-4">
                {/* Search and filters */}
                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-3">
                  <div className="relative flex-1 w-full">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search by order ID, product name, barcode, or batch..."
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      className="pl-9"
                    />
                  </div>
                  <div className="flex gap-2">
                    {(["all", "pending", "completed"] as const).map((f) => (
                      <Button
                        key={f}
                        variant={orderStatusFilter === f ? "default" : "outline"}
                        size="sm"
                        onClick={() => setOrderStatusFilter(f)}
                        className="capitalize"
                      >
                        {f === "all" && <Filter className="h-3.5 w-3.5 mr-1" />}
                        {f === "pending" && <Clock className="h-3.5 w-3.5 mr-1" />}
                        {f === "completed" && <CheckCircle2 className="h-3.5 w-3.5 mr-1" />}
                        {f}
                      </Button>
                    ))}
                  </div>
                </div>

                {/* Orders header */}
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold">
                    {selectedDate ? `Orders on ${selectedDate}` : `All Orders`}
                    <span className="text-sm font-normal text-muted-foreground ml-2">
                      ({hiddenOrderCount > 0
                        ? `showing ${visibleOrders.length} of ${filteredOrders.length}`
                        : filteredOrders.length})
                    </span>
                  </h3>
                </div>

                {/* Orders list */}
                <div className="space-y-3 max-h-[max(20rem,calc(100vh-420px))] overflow-y-auto pr-1">
                  {filteredOrders.length > 0 ? (
                    <>
                    {visibleOrders.map((order) => {
                      const statusStr = getOrderStatus(order)
                      const isPending = isPendingOrder(order)
                      const isInProgress = statusStr === "in_progress" || statusStr === "in-progress"
                      return (
                        <div
                          key={order.id}
                          className="border rounded-xl p-5 hover:border-blue-200 hover:shadow-md transition-all group bg-white"
                        >
                          <div className="flex justify-between items-start gap-4">
                            <button
                              onClick={() => openOrderDetails(order)}
                              className="text-left flex-1 min-w-0"
                            >
                              <div className="flex items-center gap-2">
                                <p className="font-semibold text-base group-hover:text-blue-600 transition-colors truncate">
                                  {order.id}
                                </p>
                              </div>
                              <div className="flex items-center gap-3 mt-2">
                                <span className="text-sm text-muted-foreground">
                                  {formatDateTime(order.createdAt || order.created_at)}
                                </span>
                                {selectedStoreId === "all" && (
                                  <Badge variant="outline" className="text-xs font-normal">
                                    <Building className="h-3 w-3 mr-1" />
                                    {getStoreName(order)}
                                  </Badge>
                                )}
                              </div>
                            </button>

                            <div className="flex items-center gap-3 shrink-0">
                              <div className="text-right">
                                <Badge
                                  variant={isPending ? "secondary" : "default"}
                                  className={
                                    isPending
                                      ? "bg-amber-100 text-amber-800 hover:bg-amber-100"
                                      : "bg-emerald-100 text-emerald-800 hover:bg-emerald-100"
                                  }
                                >
                                  {statusStr.replace(/_/g, " ")}
                                </Badge>
                                <p className="text-xs text-muted-foreground mt-2">
                                  {order.itemCount || 0} items &middot; {order.assignedQtyTotal || 0} qty
                                </p>
                                {isInProgress && (
                                  <p className="text-xs text-amber-700 mt-1 font-medium">
                                    missing: {order.missingItemCount || 0} item + {order.missingStockTotal || 0}  stock
                                  </p>
                                )}
                                <p className="text-sm font-semibold mt-1">
                                  {"\u20B9"}{(order.totalValue || 0).toFixed(2)}
                                </p>
                              </div>
                              {!isCompletedOrder(order) && (
                                <DropdownMenu>
                                  <DropdownMenuTrigger asChild>
                                    <Button
                                      variant="ghost"
                                      size="icon"
                                      className="text-muted-foreground hover:text-foreground"
                                      aria-label="Order actions"
                                    >
                                      <MoreVertical className="h-4 w-4" />
                                    </Button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent align="end" className="w-44">
                                    <DropdownMenuItem
                                      disabled={!canTransferOrder(order) || movingOrderId === order.id}
                                      onSelect={() => openMoveOrderDialog(order)}
                                    >
                                      <ArrowRightLeft className="h-4 w-4" />
                                      Transfer Order
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      disabled={!isPending || editingOrderId === order.id}
                                      onSelect={() => openEditOrderDialog(order)}
                                    >
                                      <Package className="h-4 w-4" />
                                      Edit Order
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      className="text-red-600 focus:text-red-700"
                                      disabled={deletingOrderId === order.id}
                                      onSelect={() => handleDeleteOrder(order)}
                                    >
                                      <Trash2 className="h-4 w-4" />
                                      Delete Order
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                    {hiddenOrderCount > 0 && (
                      <div className="flex flex-wrap items-center justify-center gap-2 py-3">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setShownOrderCount((n) => n + ORDERS_PER_PAGE)}
                        >
                          Show {Math.min(ORDERS_PER_PAGE, hiddenOrderCount)} more
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setShownOrderCount(filteredOrders.length)}
                        >
                          Show all {filteredOrders.length}
                        </Button>
                      </div>
                    )}
                    </>
                  ) : (
                    <div className="h-64 flex flex-col items-center justify-center text-center border rounded-2xl bg-gray-50/50">
                      <ClipboardList className="h-12 w-12 text-gray-300 mb-3" />
                      <p className="font-medium text-gray-500">No orders found</p>
                      <p className="text-sm text-muted-foreground mt-1">
                        {orderSearch || selectedDate || orderStatusFilter !== "all"
                          ? "Try adjusting your filters"
                          : "Create your first order using the Create Order tab"}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </TabsContent>

          {/* ==================== CREATE ORDER TAB ==================== */}
          <TabsContent value="create" className="space-y-6">
            <div>
              <h3 className="text-lg font-semibold mb-1">Select a Store</h3>
              <p className="text-sm text-muted-foreground mb-4">Choose which store you want to send stock to, then the assignment dialog will open.</p>
              <div className="relative mb-6 max-w-md">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search stores..."
                  value={createStoreSearch}
                  onChange={(e) => setCreateStoreSearch(e.target.value)}
                  className="pl-9"
                />
              </div>
            </div>

            {filteredCreateStores.length === 0 ? (
              <div className="text-center py-16">
                <Building className="h-14 w-14 text-gray-300 mx-auto mb-4" />
                <p className="text-muted-foreground">
                  {createStoreSearch ? "No stores match your search" : "No active stores found"}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {filteredCreateStores.map((store) => (
                  <ProductAssignmentDialog
                    key={store.id}
                    storeId={store.id}
                    storeName={store.name}
                    trigger={
                      <Card className="cursor-pointer hover:border-blue-300 hover:shadow-md transition-all group">
                        <CardContent className="pt-5 pb-5">
                          <div className="flex items-start gap-4">
                            <div className="h-11 w-11 rounded-xl bg-blue-50 group-hover:bg-blue-100 flex items-center justify-center shrink-0 transition-colors">
                              <Building className="h-5 w-5 text-blue-600" />
                            </div>
                            <div className="flex-1 min-w-0">
                              <h4 className="font-semibold text-base group-hover:text-blue-600 transition-colors truncate">
                                {store.name}
                              </h4>
                              {store.address && (
                                <p className="text-sm text-muted-foreground mt-0.5 truncate">{store.address}</p>
                              )}
                              {store.phone && (
                                <p className="text-xs text-muted-foreground mt-1">{store.phone}</p>
                              )}
                            </div>
                            <div className="shrink-0">
                              <div className="h-9 w-9 rounded-lg bg-green-50 group-hover:bg-green-100 flex items-center justify-center transition-colors">
                                <Plus className="h-5 w-5 text-green-600" />
                              </div>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    }
                    onAssign={handleProductAssignment}
                  />
                ))}
              </div>
            )}
          </TabsContent>

          {/* ==================== DAILY SUMMARY TAB ==================== */}
          <TabsContent value="summary" className="space-y-6">
            {/* Controls */}
            <Card>
              <CardContent className="pt-5 pb-5">
                <div className="flex flex-col sm:flex-row items-start sm:items-end gap-4">
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">Store</label>
                    <Select value={summaryStoreId} onValueChange={setSummaryStoreId}>
                      <SelectTrigger className="w-[240px]">
                        <Building className="h-4 w-4 mr-2 text-muted-foreground" />
                        <SelectValue placeholder="Select store" />
                      </SelectTrigger>
                      <SelectContent>
                        {stores.map((store) => (
                          <SelectItem key={store.id} value={store.id}>{store.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">From</label>
                    <Input
                      type="date"
                      value={summaryFrom}
                      onChange={(e) => setSummaryFrom(e.target.value)}
                      className="w-[170px]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-sm font-medium">To</label>
                    <Input
                      type="date"
                      value={summaryTo}
                      onChange={(e) => setSummaryTo(e.target.value)}
                      className="w-[170px]"
                    />
                  </div>
                  <Button
                    variant="outline"
                    onClick={fetchSummary}
                    disabled={isLoadingSummary || !summaryStoreId}
                    className="gap-2"
                  >
                    <RefreshCw className={`h-4 w-4 ${isLoadingSummary ? "animate-spin" : ""}`} />
                    Load
                  </Button>
                  <Button
                    onClick={handleSummaryPrint}
                    disabled={summaryOrders.length === 0}
                    className="gap-2"
                  >
                    <Printer className="h-4 w-4" />
                    Print Summary
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Summary stat cards */}
            {summaryOrders.length > 0 && (
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <Card className="bg-blue-50/40 border-blue-200">
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-muted-foreground font-medium">Orders</p>
                    <p className="text-2xl font-bold mt-1">{summaryTotals.totalOrders}</p>
                  </CardContent>
                </Card>
                <Card className="bg-amber-50/40 border-amber-200">
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-muted-foreground font-medium">Total Items</p>
                    <p className="text-2xl font-bold mt-1">{summaryTotals.totalItems}</p>
                  </CardContent>
                </Card>
                <Card className="bg-emerald-50/40 border-emerald-200">
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-muted-foreground font-medium">Total Stock</p>
                    <p className="text-2xl font-bold mt-1">{summaryTotals.totalStock}</p>
                  </CardContent>
                </Card>
                <Card className="bg-purple-50/40 border-purple-200">
                  <CardContent className="pt-4 pb-3">
                    <p className="text-xs text-muted-foreground font-medium">Total Value</p>
                    <p className="text-2xl font-bold mt-1">{"\u20B9"}{summaryTotals.totalValue.toFixed(2)}</p>
                  </CardContent>
                </Card>
              </div>
            )}

            {/* Summary table */}
            <Card>
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-base">
                      Orders for {summaryStoreName} {summaryFrom === summaryTo ? `on ${summaryFrom}` : `from ${summaryFrom} to ${summaryTo}`}
                    </CardTitle>
                    <CardDescription>
                      {summaryOrders.length} order(s)
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {isLoadingSummary ? (
                  <div className="flex items-center justify-center py-16">
                    <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
                    <span className="ml-2 text-muted-foreground">Loading...</span>
                  </div>
                ) : summaryOrders.length === 0 ? (
                  <div className="text-center py-16 text-muted-foreground">
                    <ClipboardList className="h-12 w-12 mx-auto text-gray-300 mb-3" />
                    <p className="font-medium">No orders found</p>
                    <p className="text-sm mt-1">Select a store and date, then click Load</p>
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-gray-50">
                        <TableHead className="w-14">S.No</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead>Order ID</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Items</TableHead>
                        <TableHead className="text-right">Total Stock</TableHead>
                        <TableHead className="text-right">Total Value</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {summaryOrders.map((order, idx) => (
                        <TableRow
                          key={order.id}
                          className="cursor-pointer hover:bg-blue-50/50"
                          onClick={() => openOrderDetails(order)}
                        >
                          <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                          <TableCell>{getDateKey(order.createdAt || order.created_at || "")}</TableCell>
                          <TableCell className="font-mono text-sm font-medium">{order.id}</TableCell>
                          <TableCell>
                            <Badge
                              variant={isPendingOrder(order) ? "secondary" : "default"}
                              className={
                                isPendingOrder(order)
                                  ? "bg-amber-100 text-amber-800"
                                  : "bg-emerald-100 text-emerald-800"
                              }
                            >
                              {String(order.status || "pending").replace(/_/g, " ")}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">{order.itemCount || 0}</TableCell>
                          <TableCell className="text-right font-semibold">{order.assignedQtyTotal || 0}</TableCell>
                          <TableCell className="text-right font-semibold">{"\u20B9"}{(order.totalValue || 0).toFixed(2)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell colSpan={4} className="font-semibold">Grand Total</TableCell>
                        <TableCell className="text-right font-semibold">{summaryTotals.totalItems}</TableCell>
                        <TableCell className="text-right font-semibold">{summaryTotals.totalStock}</TableCell>
                        <TableCell className="text-right font-semibold text-lg">{"\u20B9"}{summaryTotals.totalValue.toFixed(2)}</TableCell>
                      </TableRow>
                    </TableFooter>
                  </Table>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <Dialog
          open={editDialogOpen}
          onOpenChange={(open) => {
            setEditDialogOpen(open)
            if (!open) {
              discardEditDraft(editOrder?.id)
              setEditOrder(null)
              setEditItems([])
              setEditAvailableProducts([])
              setEditProductSearch("")
            }
          }}
        >
          <DialogContent className="max-w-5xl h-[90vh] flex flex-col p-0">
            <DialogHeader className="px-8 py-6 border-b bg-gradient-to-r from-slate-50 to-white">
              <DialogTitle className="text-2xl flex items-center gap-2">
                <ClipboardList className="h-5 w-5 text-muted-foreground" />
                Edit Transfer Order
              </DialogTitle>
              {editOrder ? (
                <DialogDescription asChild>
                  <div className="text-base text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 mt-1">
                    <span>Order ID: <span className="font-mono font-medium text-foreground">{editOrder.id}</span></span>
                    <span className="flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" />
                      {formatDateTime(editOrder.createdAt || editOrder.created_at)}
                    </span>
                    <Badge variant="outline">
                      <Building className="h-3 w-3 mr-1" />
                      {getStoreName(editOrder)}
                    </Badge>
                    <Badge variant="secondary">
                      {String(editOrder.status || "pending").replace(/_/g, " ")}
                    </Badge>
                  </div>
                </DialogDescription>
              ) : (
                <DialogDescription>Update items in this order.</DialogDescription>
              )}
            </DialogHeader>

            {(() => {
              const editStats = {
                lines: editItems.length,
                totalQty: editItems.reduce((s, i) => s + (Number(i.assignedQty) || 0), 0),
                processed: editItems.reduce((s, i) => s + (Number(i.processedQty) || 0), 0),
                locked: editItems.filter((i) => i.isLocked).length,
              }
              return (
                <div className="flex-1 overflow-auto px-8 py-6 space-y-6 bg-slate-50/40">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Lines</p>
                        <p className="font-semibold text-lg mt-1">{editStats.lines}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Total Qty</p>
                        <p className="font-semibold text-lg mt-1">{editStats.totalQty}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Processed</p>
                        <p className="font-semibold text-lg mt-1 text-emerald-600">{editStats.processed}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Locked</p>
                        <p className="font-semibold text-lg mt-1">{editStats.locked}</p>
                      </CardContent>
                    </Card>
                  </div>

                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex items-center justify-between">
                        <div>
                          <CardTitle className="text-base flex items-center gap-2">
                            <Package className="h-4 w-4 text-muted-foreground" />
                            Order Items
                          </CardTitle>
                          <CardDescription className="mt-1">
                            Completed items are locked. Partial items cannot go below processed quantity.
                          </CardDescription>
                        </div>
                        <Badge variant="outline">{editItems.length} items</Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-gray-50">
                            <TableHead className="w-14">S.No</TableHead>
                            <TableHead>Product</TableHead>
                            <TableHead>Barcode</TableHead>
                            <TableHead>Batch</TableHead>
                            <TableHead className="text-right">Processed</TableHead>
                            <TableHead className="text-center w-44">Assigned Qty</TableHead>
                            <TableHead className="w-20 text-right">Action</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {sortedEditItems.map((row, idx) => {
                            const rowKey = row.id || `new:${row.productId}`
                            const minQty = row.processedQty > 0 ? row.processedQty : 0
                            const remaining = Math.max(0, Number(row.assignedQty || 0) - Number(row.processedQty || 0))
                            const statusLabel = row.isLocked
                              ? "Completed"
                              : row.processedQty > 0
                              ? "Partial"
                              : "Pending"
                            const statusVariant: "default" | "secondary" | "outline" = row.isLocked
                              ? "outline"
                              : row.processedQty > 0
                              ? "outline"
                              : "secondary"
                            return (
                              <TableRow key={rowKey} className={row.isLocked ? "bg-gray-50/50" : ""}>
                                <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                                <TableCell>
                                  <div className="flex flex-col gap-1">
                                    <span className="font-medium">{row.name}</span>
                                    <Badge variant={statusVariant} className="w-fit">{statusLabel}</Badge>
                                  </div>
                                </TableCell>
                                <TableCell className="font-mono text-sm">{row.barcode}</TableCell>
                                <TableCell className="font-mono text-sm">{row.batch}</TableCell>
                                <TableCell className="text-right">
                                  <div className="flex flex-col items-end">
                                    <span className="font-semibold">{row.processedQty}</span>
                                    {!row.isLocked && row.processedQty > 0 && (
                                      <span className="text-xs text-muted-foreground">{remaining} left</span>
                                    )}
                                  </div>
                                </TableCell>
                                <TableCell>
                                  <div className="flex items-center justify-center gap-1">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon"
                                      className="h-8 w-8"
                                      disabled={row.isLocked || Number(row.assignedQty) <= minQty}
                                      onClick={() => updateEditItemQty(rowKey, Number(row.assignedQty) - 1)}
                                    >
                                      -
                                    </Button>
                                    <Input
                                      type="number"
                                      min={minQty}
                                      value={row.assignedQty}
                                      onChange={(e) => updateEditItemQty(rowKey, Number(e.target.value))}
                                      disabled={row.isLocked}
                                      className="w-20 text-center"
                                    />
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="icon"
                                      className="h-8 w-8"
                                      disabled={row.isLocked}
                                      onClick={() => updateEditItemQty(rowKey, Number(row.assignedQty) + 1)}
                                    >
                                      +
                                    </Button>
                                  </div>
                                </TableCell>
                                <TableCell className="text-right">
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    className="h-8 w-8 text-red-600 hover:text-red-700 hover:bg-red-50"
                                    disabled={row.isLocked || row.processedQty > 0}
                                    onClick={() => removeEditItem(rowKey)}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </Button>
                                </TableCell>
                              </TableRow>
                            )
                          })}
                          {editItems.length === 0 && (
                            <TableRow>
                              <TableCell colSpan={7} className="text-center text-muted-foreground py-12">
                                <Package className="h-8 w-8 mx-auto mb-2 text-gray-300" />
                                No editable items
                              </TableCell>
                            </TableRow>
                          )}
                        </TableBody>
                      </Table>
                    </CardContent>
                  </Card>

                  <Card>
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base flex items-center gap-2">
                        <PackagePlus className="h-4 w-4 text-muted-foreground" />
                        Add New Items
                      </CardTitle>
                      <CardDescription>
                        Only products with available stock are shown.
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                        <Input
                          placeholder="Search by name, barcode, or batch"
                          value={editProductSearch}
                          onChange={(e) => setEditProductSearch(e.target.value)}
                          className="pl-9"
                        />
                      </div>
                      <div className="max-h-56 overflow-auto border rounded-md bg-white">
                        {editableProductCandidates.length > 0 ? (
                          editableProductCandidates.slice(0, 100).map((product) => (
                            <div
                              key={product.id}
                              className="flex items-center justify-between px-3 py-2.5 border-b last:border-b-0 hover:bg-slate-50"
                            >
                              <div className="min-w-0 pr-3">
                                <p className="text-sm font-medium truncate">{product.name}</p>
                                <p className="text-xs text-muted-foreground truncate font-mono">
                                  {product.barcode || "-"}
                                  <span className="ml-2 text-muted-foreground/70">
                                    Available: <span className="font-semibold text-foreground/80">{Number(product.availableStock || 0)}</span>
                                  </span>
                                </p>
                              </div>
                              <Button size="sm" variant="outline" onClick={() => addProductToEdit(product)} className="gap-1 shrink-0">
                                <Plus className="h-3.5 w-3.5" />
                                Add
                              </Button>
                            </div>
                          ))
                        ) : (
                          <div className="text-center text-sm text-muted-foreground p-6">
                            <PackagePlus className="h-7 w-7 mx-auto mb-2 text-gray-300" />
                            No products available to add.
                          </div>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </div>
              )
            })()}

            <DialogFooter className="px-8 py-5 border-t bg-gray-50/50 flex sm:justify-between items-center gap-2">
              <p className="text-xs text-muted-foreground">
                {editItems.length} items · {editItems.reduce((s, i) => s + (Number(i.assignedQty) || 0), 0)} total qty
              </p>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    discardEditDraft(editOrder?.id)
                    setEditDialogOpen(false)
                    setEditOrder(null)
                    setEditItems([])
                    setEditAvailableProducts([])
                    setEditProductSearch("")
                  }}
                >
                  Cancel
                </Button>
                <Button onClick={handleSaveOrderEdit} disabled={editSaving} className="gap-2">
                  <CheckCircle2 className="h-4 w-4" />
                  {editSaving ? "Saving..." : "Save Changes"}
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={moveDialogOpen} onOpenChange={setMoveDialogOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Transfer Order To Another Store</DialogTitle>
              <DialogDescription>
                {moveOrder ? `Move ${moveOrder.id} to another store.` : "Select destination store."}
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">Destination store</p>
              <Select value={moveTargetStoreId} onValueChange={setMoveTargetStoreId}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a store" />
                </SelectTrigger>
                <SelectContent>
                  {stores
                    .filter((store) => store.id !== String(moveOrder?.storeId || moveOrder?.store_id || ""))
                    .map((store) => (
                      <SelectItem key={store.id} value={store.id}>
                        {store.name}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setMoveDialogOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleMoveOrder} disabled={!moveTargetStoreId || !!movingOrderId}>
                {movingOrderId ? "Moving..." : "Move Order"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* ==================== ORDER DETAILS DIALOG ==================== */}
        <Dialog open={isOrderDialogOpen} onOpenChange={setIsOrderDialogOpen}>
          <DialogContent className="max-w-5xl h-[90vh] flex flex-col p-0">
            <DialogHeader className="px-8 py-6 border-b bg-gradient-to-r from-slate-50 to-white">
              <DialogTitle className="text-2xl">Transfer Order Details</DialogTitle>
              {selectedOrder && (
                <DialogDescription asChild>
                  <div className="text-base text-muted-foreground">
                    Order ID: <span className="font-mono font-medium">{selectedOrder.id}</span>
                    {selectedStoreId === "all" && (
                      <span className="ml-3">
                        <Badge variant="outline">
                          <Building className="h-3 w-3 mr-1" />
                          {getStoreName(selectedOrder)}
                        </Badge>
                      </span>
                    )}
                  </div>
                </DialogDescription>
              )}
            </DialogHeader>

            <div className="flex-1 overflow-auto p-8">
              {isLoadingOrderDetails ? (
                <div className="flex items-center justify-center h-64">
                  <div className="text-center space-y-3">
                    <RefreshCw className="h-6 w-6 animate-spin mx-auto text-muted-foreground" />
                    <p className="text-muted-foreground">Loading order details...</p>
                  </div>
                </div>
              ) : orderDetails ? (
                <div className="space-y-8">
                  {/* Summary cards */}
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Order ID</p>
                        <p className="font-mono text-sm font-semibold mt-1 truncate">{orderDetails.id}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Date</p>
                        <p className="font-semibold text-sm mt-1">{formatDateTime(orderDetails.createdAt || orderDetails.created_at)}</p>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Status</p>
                        <div className="mt-1">
                          <Badge variant={isPendingOrder(orderDetails as any) ? "secondary" : "default"}>
                            {String(orderDetails.status || "pending").replace(/_/g, " ")}
                          </Badge>
                        </div>
                      </CardContent>
                    </Card>
                    <Card>
                      <CardContent className="pt-5 pb-4">
                        <p className="text-xs text-muted-foreground">Total Value</p>
                        <p className="font-semibold text-lg mt-1 text-emerald-600">{"\u20B9"}{orderTotals.totalAmount.toFixed(2)}</p>
                      </CardContent>
                    </Card>
                  </div>

                  {/* Items table */}
                  <Card>
                    <CardHeader className="pb-3">
                      <div className="flex justify-between items-center">
                        <CardTitle className="text-base">Order Items</CardTitle>
                        <Badge variant="outline">{orderTotals.totalLines} items</Badge>
                      </div>
                    </CardHeader>
                    <CardContent className="p-0">
                      <Table>
                        <TableHeader>
                          <TableRow className="bg-gray-50">
                            <TableHead className="w-14">S.No</TableHead>
                            <TableHead>Barcode</TableHead>
                            <TableHead>Product Name</TableHead>
                            <TableHead>Batch</TableHead>
                            <TableHead className="text-right">Qty</TableHead>
                            <TableHead>Status</TableHead>
                            <TableHead className="text-right">Amount</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {orderDetails.items.map((item, idx) => {
                            const qty = getAssignedQty(item)
                            const amount = qty * getItemPrice(item)
                            const statusMeta = getStatusMeta(item)
                            return (
                              <TableRow key={idx}>
                                <TableCell className="text-muted-foreground">{idx + 1}</TableCell>
                                <TableCell className="font-mono text-sm">{getItemBarcode(item)}</TableCell>
                                <TableCell className="font-medium">{getItemName(item)}</TableCell>
                                <TableCell className="font-mono text-sm">{getItemBatch(item)}</TableCell>
                                <TableCell className="text-right font-semibold">{qty}</TableCell>
                                <TableCell>
                                  <div className="flex flex-col gap-1">
                                    <Badge variant={statusMeta.variant} className="w-fit">{statusMeta.label}</Badge>
                                    <span className="text-xs text-muted-foreground">
                                      {statusMeta.verified}/{qty} scanned{statusMeta.unverified > 0 ? `, ${statusMeta.unverified} left` : ""}
                                    </span>
                                  </div>
                                </TableCell>
                                <TableCell className="text-right font-medium">{"\u20B9"}{amount.toFixed(2)}</TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                        <TableFooter>
                          <TableRow>
                            <TableCell colSpan={4} className="font-semibold">Total</TableCell>
                            <TableCell className="text-right font-semibold">{orderTotals.totalProducts}</TableCell>
                            <TableCell></TableCell>
                            <TableCell className="text-right font-semibold text-lg">{"\u20B9"}{orderTotals.totalAmount.toFixed(2)}</TableCell>
                          </TableRow>
                        </TableFooter>
                      </Table>
                    </CardContent>
                  </Card>
                </div>
              ) : (
                <div className="text-center py-20 text-muted-foreground">
                  <AlertCircle className="h-10 w-10 mx-auto mb-3 text-gray-300" />
                  Could not load order details.
                </div>
              )}
            </div>

            <DialogFooter className="px-8 py-5 border-t bg-gray-50/50">
              <Button variant="outline" onClick={() => setIsOrderDialogOpen(false)}>Close</Button>
              <Button onClick={handleOrderPrint} disabled={!orderDetails} className="gap-2">
                <Printer className="h-4 w-4" />
                Print Order
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </DashboardLayout>
  )
}
